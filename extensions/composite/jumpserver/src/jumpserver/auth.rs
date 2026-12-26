use extension_protocol::error::ProtocolError;
use serde::Deserialize;
use serde_json::Value;
use zeroize::Zeroizing;

use crate::{
    error::{auth_failed, invalid_params},
    jumpserver::{
        client::{ClientError, JmsSession, LoginOutcome},
        model::{AuthStatus, Organization, SessionInfo},
    },
};

#[derive(Deserialize)]
pub(crate) struct MfaParams {
    pub code: String,
    #[serde(rename = "type", default)]
    pub kind: Option<String>,
}

impl JmsSession {
    pub async fn login(&mut self) -> Result<(), Box<ProtocolError>> {
        self.auth_status = AuthStatus::Authenticating;
        self.token = None;
        self.profile_loaded = false;
        let outcome = self
            .client
            .login(
                &self.config.username,
                &self.config.password,
                self.config.org_id.as_deref(),
            )
            .await;
        match outcome {
            Ok(LoginOutcome::Ready { token, version }) => {
                self.token = token;
                self.server_version = version.or_else(|| self.server_version.clone());
                self.auth_status = AuthStatus::Ready;
                self.mfa_choices.clear();
                Ok(())
            }
            Ok(LoginOutcome::MfaRequired { choices, version }) => {
                self.server_version = version.or_else(|| self.server_version.clone());
                self.mfa_choices = choices;
                self.auth_status = AuthStatus::MfaRequired;
                Ok(())
            }
            Err(error) => {
                self.auth_status = AuthStatus::Failed;
                Err(match error {
                    ClientError::Unauthorized => {
                        auth_failed("AUTH_FAILED: JumpServer rejected the username or password")
                    }
                    ClientError::Other(error) => error,
                })
            }
        }
    }

    pub async fn verify_mfa(
        &mut self,
        params: MfaParams,
    ) -> Result<SessionInfo, Box<ProtocolError>> {
        if self.auth_status != AuthStatus::MfaRequired {
            return Err(invalid_params(
                "MFA verification is not pending for this resource",
            ));
        }
        let code = params.code.trim();
        if code.is_empty() || code.len() > 64 || code.chars().any(char::is_control) {
            return Err(invalid_params("a valid OTP code is required"));
        }
        let kind = params
            .kind
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .or_else(|| self.mfa_choices.first().map(String::as_str))
            .unwrap_or("otp");
        if !self.mfa_choices.is_empty() && !self.mfa_choices.iter().any(|choice| choice == kind) {
            return Err(invalid_params(
                "the selected MFA method is not offered by JumpServer",
            ));
        }
        let result = self.client.verify_mfa(code, kind).await;
        match result {
            Ok((token, version)) => {
                self.token = token;
                self.server_version = version.or_else(|| self.server_version.clone());
                self.auth_status = AuthStatus::Ready;
                self.mfa_choices.clear();
                self.profile_loaded = false;
                Ok(self.info())
            }
            Err(ClientError::Unauthorized) => {
                self.auth_status = AuthStatus::MfaRequired;
                Err(auth_failed("MFA_FAILED: OTP rejected; retry"))
            }
            Err(ClientError::Other(error)) => Err(error),
        }
    }

    pub async fn session_info(&mut self) -> SessionInfo {
        if self.auth_status == AuthStatus::Ready && !self.profile_loaded {
            self.load_profile().await;
        }
        self.info()
    }

    async fn load_profile(&mut self) {
        let token = self
            .token
            .as_ref()
            .map(|value| Zeroizing::new(value.to_string()));
        let org = self.organization.as_ref().map(|value| value.id.clone());
        let profile = self
            .client
            .profile(token.as_ref().map(|value| value.as_str()), org.as_deref())
            .await;
        match profile {
            Ok(profile) => {
                self.apply_profile(&profile);
                self.profile_loaded = true;
            }
            Err(ClientError::Unauthorized) => {
                self.auth_status = AuthStatus::LoginRequired;
                self.token = None;
                return;
            }
            Err(ClientError::Other(_)) => return,
        }
        let organizations = self
            .client
            .organizations(token.as_ref().map(|value| value.as_str()), org.as_deref())
            .await;
        match organizations {
            Ok(value) => self.organizations = parse_organizations(&value),
            Err(ClientError::Unauthorized) => {
                self.auth_status = AuthStatus::LoginRequired;
                self.token = None;
            }
            Err(ClientError::Other(_)) => {}
        }
        if let Some(current) = self.organization.as_mut()
            && let Some(matched) = self.organizations.iter().find(|item| item.id == current.id)
        {
            current.name = matched.name.clone();
        }
    }

    fn apply_profile(&mut self, profile: &Value) {
        self.display_name = profile
            .get("name")
            .and_then(Value::as_str)
            .or_else(|| profile.get("display_name").and_then(Value::as_str))
            .map(str::to_string);
        if self.organization.is_none() {
            self.organization = profile.get("current_org").and_then(parse_organization);
        }
        if self.server_version.is_none() {
            self.server_version = profile
                .get("version")
                .and_then(Value::as_str)
                .map(str::to_string);
        }
    }
}

fn parse_organization(value: &Value) -> Option<Organization> {
    let id = value.get("id")?.as_str()?.trim();
    if id.is_empty() {
        return None;
    }
    Some(Organization {
        id: id.to_string(),
        name: value
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or(id)
            .to_string(),
    })
}

fn parse_organizations(value: &Value) -> Vec<Organization> {
    let rows = value
        .get("results")
        .or_else(|| value.get("orgs"))
        .unwrap_or(value)
        .as_array();
    let mut organizations: Vec<Organization> = rows
        .into_iter()
        .flatten()
        .filter_map(parse_organization)
        .collect();
    organizations.sort_by(|left, right| left.name.cmp(&right.name).then(left.id.cmp(&right.id)));
    organizations.dedup_by(|left, right| left.id == right.id);
    organizations
}
