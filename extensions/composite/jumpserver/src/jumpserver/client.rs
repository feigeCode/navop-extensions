use std::time::Duration;

use reqwest::{
    Client, Method, StatusCode,
    header::{AUTHORIZATION, HeaderMap, HeaderValue},
};
use serde_json::{Value, json};
use url::Url;
use zeroize::Zeroizing;

use crate::{
    config::ServiceConfig,
    error::{auth_failed, boxed_error, invalid_params, login_required, upstream},
    jumpserver::model::{AuthStatus, Organization, SessionInfo},
};
use extension_protocol::error::{ProtocolError, error_codes};

const REQUEST_TIMEOUT: Duration = Duration::from_secs(20);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const USER_AGENT: &str = concat!("navop-jumpserver/", env!("CARGO_PKG_VERSION"));

pub(crate) type ClientResult<T> = Result<T, ClientError>;

#[derive(Debug)]
pub(crate) enum ClientError {
    Unauthorized,
    Other(Box<ProtocolError>),
}

impl From<Box<ProtocolError>> for ClientError {
    fn from(value: Box<ProtocolError>) -> Self {
        Self::Other(value)
    }
}

pub(crate) enum LoginOutcome {
    Ready {
        token: Option<Zeroizing<String>>,
        version: Option<String>,
    },
    MfaRequired {
        choices: Vec<String>,
        version: Option<String>,
    },
}

pub(crate) struct JmsClient {
    http: Client,
    base_url: Url,
}

pub(crate) struct JmsSession {
    pub config: ServiceConfig,
    pub client: JmsClient,
    pub token: Option<Zeroizing<String>>,
    pub auth_status: AuthStatus,
    pub mfa_choices: Vec<String>,
    pub display_name: Option<String>,
    pub organization: Option<Organization>,
    pub organizations: Vec<Organization>,
    pub server_version: Option<String>,
    pub profile_loaded: bool,
}

impl JmsSession {
    pub fn new(config: ServiceConfig) -> Result<Self, Box<ProtocolError>> {
        let organization = config.org_id.as_ref().map(|id| Organization {
            id: id.clone(),
            name: id.clone(),
        });
        let client = JmsClient::new(&config)?;
        Ok(Self {
            config,
            client,
            token: None,
            auth_status: AuthStatus::Authenticating,
            mfa_choices: Vec::new(),
            display_name: None,
            organization,
            organizations: Vec::new(),
            server_version: None,
            profile_loaded: false,
        })
    }

    pub fn info(&self) -> SessionInfo {
        SessionInfo {
            auth_status: self.auth_status.clone(),
            username: self.config.username.clone(),
            display_name: self.display_name.clone(),
            organization: self.organization.clone(),
            organizations: self.organizations.clone(),
            server_version: self.server_version.clone(),
            mfa_choices: self.mfa_choices.clone(),
        }
    }

    pub fn require_ready(&self) -> Result<(), Box<ProtocolError>> {
        match self.auth_status {
            AuthStatus::Ready => Ok(()),
            AuthStatus::MfaRequired => {
                Err(auth_failed("MFA_REQUIRED: complete OTP verification first"))
            }
            AuthStatus::LoginRequired | AuthStatus::Failed | AuthStatus::Closed => {
                Err(login_required())
            }
            AuthStatus::Authenticating => Err(auth_failed(
                "AUTHENTICATING: JumpServer login is still in progress",
            )),
        }
    }

    pub fn map_unauthorized<T>(
        &mut self,
        result: ClientResult<T>,
    ) -> Result<T, Box<ProtocolError>> {
        match result {
            Ok(value) => Ok(value),
            Err(ClientError::Unauthorized) => {
                self.token = None;
                self.auth_status = AuthStatus::LoginRequired;
                Err(login_required())
            }
            Err(ClientError::Other(error)) => Err(error),
        }
    }
}

impl Drop for JmsSession {
    fn drop(&mut self) {
        self.auth_status = AuthStatus::Closed;
        self.token = None;
    }
}

impl JmsClient {
    fn new(config: &ServiceConfig) -> Result<Self, Box<ProtocolError>> {
        let mut builder = Client::builder()
            .cookie_store(true)
            .timeout(REQUEST_TIMEOUT)
            .connect_timeout(CONNECT_TIMEOUT)
            .user_agent(USER_AGENT);
        if let Some(path) = &config.ca_file {
            let pem = std::fs::read(path)
                .map_err(|_| invalid_params("unable to read the configured `ca_file`"))?;
            let certificate = reqwest::Certificate::from_pem(&pem).map_err(|_| {
                invalid_params("`ca_file` must contain a PEM encoded CA certificate")
            })?;
            builder = builder.add_root_certificate(certificate);
        }
        let http = builder.build().map_err(|_| {
            boxed_error(
                error_codes::INTERNAL_ERROR,
                "failed to create JumpServer HTTP client",
            )
        })?;
        Ok(Self {
            http,
            base_url: config.url.clone(),
        })
    }

    fn endpoint(&self, path: &str) -> Result<Url, Box<ProtocolError>> {
        self.base_url
            .join(path)
            .map_err(|_| invalid_params("invalid JumpServer API path"))
    }

    pub(crate) async fn login(
        &self,
        username: &str,
        password: &str,
        org_id: Option<&str>,
    ) -> ClientResult<LoginOutcome> {
        let url = self.endpoint("api/v1/authentication/auth/")?;
        let mut request = self
            .http
            .request(Method::POST, url)
            .json(&json!({"username": username, "password": password}));
        if let Some(org) = org_id {
            request = request.header("X-JMS-ORG", org);
        }
        let (status, version, body) = self.send_for_auth(request).await?;
        if is_mfa_required(&body) {
            let choices = mfa_choices(&body);
            if choices.is_empty() {
                return Err(ClientError::Other(auth_failed(
                    "UNSUPPORTED_AUTH: JumpServer requires a non-OTP MFA method",
                )));
            }
            return Ok(LoginOutcome::MfaRequired { choices, version });
        }
        if status == StatusCode::UNAUTHORIZED || status == StatusCode::FORBIDDEN {
            return Err(ClientError::Other(auth_failed(
                "AUTH_FAILED: JumpServer rejected the username or password",
            )));
        }
        if !status.is_success() {
            return Err(ClientError::Other(upstream(format!(
                "JumpServer login returned HTTP {status}"
            ))));
        }
        if let Some(error) = body.get("error").and_then(Value::as_str) {
            return Err(ClientError::Other(auth_failed(format!(
                "UNSUPPORTED_AUTH: JumpServer requires an unsupported login flow ({error})"
            ))));
        }
        let token = find_token(&body).map(Zeroizing::new);
        if token.is_none() && body.get("msg").and_then(Value::as_str) != Some("ok") {
            return Err(ClientError::Other(auth_failed(
                "UNSUPPORTED_AUTH: JumpServer login did not return a bearer token or authenticated session",
            )));
        }
        Ok(LoginOutcome::Ready { token, version })
    }

    pub(crate) async fn verify_mfa(
        &self,
        code: &str,
        kind: &str,
    ) -> ClientResult<(Option<Zeroizing<String>>, Option<String>)> {
        let url = self.endpoint("api/v1/authentication/mfa/verify/")?;
        let request = self
            .http
            .post(url)
            .json(&json!({"type": kind, "code": code}));
        let (status, version, body) = self.send_for_auth(request).await?;
        if status == StatusCode::UNAUTHORIZED {
            return Err(ClientError::Other(auth_failed(
                "MFA_FAILED: invalid or expired OTP; the login session was kept for retry",
            )));
        }
        if !status.is_success() {
            return Err(ClientError::Other(upstream(format!(
                "JumpServer MFA verification returned HTTP {status}"
            ))));
        }
        if body.get("error").and_then(Value::as_str).is_some() {
            return Err(ClientError::Other(auth_failed(
                "MFA_FAILED: JumpServer rejected the OTP; retry with a new code",
            )));
        }
        Ok((find_token(&body).map(Zeroizing::new), version))
    }

    async fn get(
        &self,
        path: &str,
        query: &[(&str, String)],
        token: Option<&str>,
        org: Option<&str>,
    ) -> ClientResult<Value> {
        let url = self.endpoint(path)?;
        let mut request = self.http.get(url).query(query);
        if let Some(token) = token {
            request = request.header(AUTHORIZATION, bearer_header(token)?);
        }
        if let Some(org) = org {
            request = request.header("X-JMS-ORG", org);
        }
        self.send_api(request).await
    }

    pub(crate) async fn profile(
        &self,
        token: Option<&str>,
        org: Option<&str>,
    ) -> ClientResult<Value> {
        self.get("api/v1/users/profile/", &[], token, org).await
    }

    pub(crate) async fn organizations(
        &self,
        token: Option<&str>,
        org: Option<&str>,
    ) -> ClientResult<Value> {
        self.get(
            "api/v1/orgs/orgs/",
            &[("limit", "100".into()), ("offset", "0".into())],
            token,
            org,
        )
        .await
    }

    pub(crate) async fn asset_page(
        &self,
        offset: usize,
        limit: usize,
        search: &str,
        token: Option<&str>,
        org: Option<&str>,
    ) -> ClientResult<Value> {
        let mut query = vec![("offset", offset.to_string()), ("limit", limit.to_string())];
        if !search.is_empty() {
            query.push(("search", search.to_string()));
        }
        self.get("api/v1/perms/users/self/assets/", &query, token, org)
            .await
    }

    pub(crate) async fn asset_detail(
        &self,
        asset_id: &str,
        token: Option<&str>,
        org: Option<&str>,
    ) -> ClientResult<Value> {
        self.get(
            &format!("api/v1/perms/users/self/assets/{asset_id}/"),
            &[],
            token,
            org,
        )
        .await
    }

    async fn send_for_auth(
        &self,
        request: reqwest::RequestBuilder,
    ) -> ClientResult<(StatusCode, Option<String>, Value)> {
        let response = request.send().await.map_err(network_error)?;
        let status = response.status();
        let version = response_version(response.headers());
        let body = response.json::<Value>().await.unwrap_or_else(|_| json!({}));
        Ok((status, version, body))
    }

    async fn send_api(&self, request: reqwest::RequestBuilder) -> ClientResult<Value> {
        let response = request.send().await.map_err(network_error)?;
        let status = response.status();
        if status == StatusCode::UNAUTHORIZED {
            return Err(ClientError::Unauthorized);
        }
        if !status.is_success() {
            return Err(ClientError::Other(upstream(format!(
                "JumpServer API returned HTTP {status}"
            ))));
        }
        response.json::<Value>().await.map_err(|_| {
            ClientError::Other(upstream("JumpServer API returned an invalid JSON response"))
        })
    }
}

fn network_error(error: reqwest::Error) -> ClientError {
    let message = if error.is_timeout() {
        "JumpServer request timed out"
    } else if error.is_connect() {
        "unable to connect to JumpServer"
    } else {
        "JumpServer HTTP request failed"
    };
    ClientError::Other(upstream(message))
}

fn bearer_header(token: &str) -> ClientResult<HeaderValue> {
    HeaderValue::from_str(&format!("Bearer {token}"))
        .map_err(|_| ClientError::Other(auth_failed("LOGIN_REQUIRED: invalid bearer token")))
}

fn response_version(headers: &HeaderMap) -> Option<String> {
    ["x-jms-version", "x-jumpserver-version"]
        .into_iter()
        .find_map(|name| headers.get(name))
        .and_then(|value| value.to_str().ok())
        .map(str::to_string)
}

fn find_token(body: &Value) -> Option<String> {
    ["token", "access_token"]
        .into_iter()
        .find_map(|key| body.get(key).and_then(Value::as_str))
        .or_else(|| body.get("data")?.get("token")?.as_str())
        .filter(|value| !value.is_empty())
        .map(str::to_string)
}

fn is_mfa_required(body: &Value) -> bool {
    body.get("error").and_then(Value::as_str) == Some("mfa_required")
        || body.get("code").and_then(Value::as_str) == Some("mfa_required")
}

fn mfa_choices(body: &Value) -> Vec<String> {
    let raw_choices = body
        .get("data")
        .and_then(|data| data.get("choices"))
        .or_else(|| body.get("choices"))
        .and_then(Value::as_array);
    let mut choices: Vec<String> = raw_choices
        .into_iter()
        .flatten()
        .filter_map(|choice| choice.as_str().or_else(|| choice.get("type")?.as_str()))
        .map(str::to_string)
        .filter(|choice| matches!(choice.as_str(), "otp" | "totp"))
        .collect();
    if choices.is_empty() && raw_choices.is_none() {
        choices.push("otp".into());
    }
    choices.sort();
    choices.dedup();
    choices
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_v4_mfa_required_fixture() {
        let body: Value =
            serde_json::from_str(include_str!("../../tests/fixtures/mfa-required.json")).unwrap();
        assert!(is_mfa_required(&body));
        assert_eq!(mfa_choices(&body), vec!["otp"]);
    }

    #[test]
    fn rejects_non_otp_mfa_choices() {
        let body = json!({"error":"mfa_required","data":{"choices":["sms","email"]}});
        assert!(mfa_choices(&body).is_empty());
        let body = json!({"error":"mfa_required","data":{"choices":["otp","sms"]}});
        assert_eq!(mfa_choices(&body), vec!["otp"]);
    }

    #[test]
    fn parses_v4_token_fixture() {
        let body: Value =
            serde_json::from_str(include_str!("../../tests/fixtures/auth.json")).unwrap();
        assert_eq!(find_token(&body).as_deref(), Some("fixture-token"));
        assert!(!is_mfa_required(&body));
    }
}
