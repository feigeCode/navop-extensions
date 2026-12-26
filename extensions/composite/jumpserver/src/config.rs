use std::collections::BTreeMap;

use extension_protocol::{conn::SecretRef, error::ProtocolError, resource::ResourceOpenParams};
use serde::Deserialize;
use serde_json::Value;
use url::{Host, Url};
use zeroize::Zeroizing;

use crate::error::{auth_failed, invalid_params};

pub(crate) const RESOURCE_TYPE: &str = "jumpserver";
pub(crate) const DEFAULT_KOKO_PORT: u16 = 2222;

pub(crate) struct ServiceConfig {
    pub url: Url,
    pub ssh_host: String,
    pub ssh_port: u16,
    pub org_id: Option<String>,
    pub ca_file: Option<String>,
    pub username: String,
    pub password: Zeroizing<String>,
    pub secret_ref: Option<SecretRef>,
}

pub(crate) enum PendingSecret {
    Direct(Zeroizing<String>),
    Reference(SecretRef),
}

pub(crate) struct PendingOpen {
    pub config: ServiceConfig,
    pub password: PendingSecret,
}

impl std::fmt::Debug for PendingOpen {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("PendingOpen")
            .field("url", &self.config.url)
            .field("username", &self.config.username)
            .finish_non_exhaustive()
    }
}

#[derive(Deserialize)]
struct OpenConfig {
    url: String,
    #[serde(default)]
    auth: Value,
    #[serde(default)]
    username: Option<String>,
    #[serde(default)]
    password: Option<String>,
    #[serde(default)]
    ssh_host: Option<String>,
    #[serde(default)]
    ssh_port: Option<Value>,
    #[serde(default)]
    org_id: Option<String>,
    #[serde(default)]
    ca_file: Option<String>,
    #[serde(default)]
    credential_refs: BTreeMap<String, String>,
}

pub(crate) fn parse_open_params(value: Value) -> Result<PendingOpen, Box<ProtocolError>> {
    let params: ResourceOpenParams =
        serde_json::from_value(value).map_err(|error| invalid_params(error.to_string()))?;
    if params.resource_type != RESOURCE_TYPE {
        return Err(invalid_params(format!(
            "resource type must be `{RESOURCE_TYPE}`"
        )));
    }
    let raw: OpenConfig = serde_json::from_value(params.config)
        .map_err(|error| invalid_params(format!("invalid JumpServer config: {error}")))?;
    let url = parse_api_url(&raw.url)?;
    let auth = raw
        .auth
        .as_object()
        .ok_or_else(|| invalid_params("`auth` must be an object"))?;
    let reference = auth.get("credential_reference").and_then(Value::as_object);
    let username = auth
        .get("username")
        .and_then(Value::as_str)
        .or_else(|| {
            reference
                .and_then(|value| value.get("resolved_username"))
                .and_then(Value::as_str)
        })
        .or(raw.username.as_deref())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| {
            if reference.is_some() {
                auth_failed("CREDENTIAL_REFERENCE_UNAVAILABLE: the host did not provide a resolved username for this password-vault credential")
            } else {
                invalid_params("JumpServer username is required")
            }
        })?
        .to_string();
    let injected_ref = match raw
        .credential_refs
        .get("auth.password")
        .or_else(|| raw.credential_refs.get("password"))
    {
        Some(value) => parse_secret_ref(value)?,
        None => None,
    };
    let secret_ref = match injected_ref {
        Some(reference) => Some(reference),
        None => reference_secret(auth, reference).transpose()?,
    };
    let direct = auth
        .get("password")
        .and_then(Value::as_str)
        .or(raw.password.as_deref());
    let password = match (secret_ref, direct) {
        (Some(reference), _) => PendingSecret::Reference(reference),
        (None, Some(password)) if !password.is_empty() => {
            PendingSecret::Direct(Zeroizing::new(password.to_string()))
        }
        (None, _) if reference.is_some() => {
            return Err(auth_failed(
                "CREDENTIAL_REFERENCE_UNAVAILABLE: the host did not provide an opaque secret reference for this password-vault credential",
            ));
        }
        (None, _) => return Err(invalid_params("JumpServer password is required")),
    };
    let secret_ref = match &password {
        PendingSecret::Reference(reference) => Some(reference.clone()),
        PendingSecret::Direct(_) => None,
    };
    let ssh_host = parse_ssh_host(raw.ssh_host.as_deref(), &url)?;
    let ssh_port = parse_port(raw.ssh_port)?.unwrap_or(DEFAULT_KOKO_PORT);
    Ok(PendingOpen {
        config: ServiceConfig {
            url,
            ssh_host,
            ssh_port,
            org_id: optional_text(raw.org_id),
            ca_file: optional_text(raw.ca_file),
            username,
            password: Zeroizing::new(String::new()),
            secret_ref,
        },
        password,
    })
}

fn parse_api_url(value: &str) -> Result<Url, Box<ProtocolError>> {
    let mut url = Url::parse(value.trim())
        .map_err(|_| invalid_params("a valid HTTP(S) `url` is required"))?;
    if !matches!(url.scheme(), "http" | "https")
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.cannot_be_a_base()
    {
        return Err(invalid_params(
            "`url` must be HTTP(S), without credentials, query, or fragment",
        ));
    }
    if !url.path().ends_with('/') {
        let path = format!("{}/", url.path());
        url.set_path(&path);
    }
    Ok(url)
}

fn parse_ssh_host(value: Option<&str>, url: &Url) -> Result<String, Box<ProtocolError>> {
    let value = value
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
        .or_else(|| url.host_str().map(str::to_string))
        .ok_or_else(|| invalid_params("Koko `ssh_host` is required"))?;
    Host::parse(&value)
        .map(|_| value)
        .map_err(|_| invalid_params("`ssh_host` must be a hostname or IP address"))
}

fn parse_port(value: Option<Value>) -> Result<Option<u16>, Box<ProtocolError>> {
    let Some(value) = value else {
        return Ok(None);
    };
    let parsed = match value {
        Value::Number(number) => number.as_u64().and_then(|value| u16::try_from(value).ok()),
        Value::String(value) => value.trim().parse::<u16>().ok(),
        _ => None,
    };
    parsed
        .filter(|port| *port > 0)
        .map(Some)
        .ok_or_else(|| invalid_params("`ssh_port` must be an integer between 1 and 65535"))
}

fn parse_secret_ref(value: &str) -> Result<Option<SecretRef>, Box<ProtocolError>> {
    let value = value.trim();
    if value.is_empty() {
        return Ok(None);
    }
    let key = value
        .strip_prefix("secret://self/")
        .filter(|key| !key.is_empty() && !key.contains('/'))
        .ok_or_else(|| {
            invalid_params("JumpServer secrets must use the current extension namespace")
        })?;
    if key.contains(['\r', '\n', '\0']) {
        return Err(invalid_params("invalid JumpServer secret reference"));
    }
    Ok(Some(SecretRef::new(value)))
}

fn reference_secret(
    auth: &serde_json::Map<String, Value>,
    reference: Option<&serde_json::Map<String, Value>>,
) -> Option<Result<SecretRef, Box<ProtocolError>>> {
    for source in [Some(auth), reference].into_iter().flatten() {
        for key in ["secret_ref", "password_ref"] {
            if let Some(value) = source.get(key).and_then(Value::as_str) {
                return Some(match parse_secret_ref(value) {
                    Ok(Some(reference)) => Ok(reference),
                    Ok(None) => Err(invalid_params(
                        "JumpServer secret reference must not be empty",
                    )),
                    Err(error) => Err(error),
                });
            }
        }
    }
    None
}

fn optional_text(value: Option<String>) -> Option<String> {
    value
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn parse(config: Value) -> Result<PendingOpen, Box<ProtocolError>> {
        parse_open_params(json!({"resource_type": RESOURCE_TYPE, "config": config}))
    }

    fn valid_config() -> Value {
        json!({
            "url": "https://jms.example.com",
            "auth": {"username": "alice"},
            "credential_refs": {"auth.password": "secret://self/42:auth.password"}
        })
    }

    #[test]
    fn parses_defaults_and_current_service_secret() {
        let opened = parse(valid_config()).expect("valid config");
        assert_eq!(opened.config.ssh_host, "jms.example.com");
        assert_eq!(opened.config.ssh_port, 2222);
        assert_eq!(opened.config.username, "alice");
        assert_eq!(
            opened.config.secret_ref.expect("secret ref").secret_ref,
            "secret://self/42:auth.password"
        );
    }

    #[test]
    fn accepts_base_path_string_port_and_koko_override() {
        let mut config = valid_config();
        config["url"] = json!("https://jms.example.com/pam");
        config["ssh_host"] = json!("koko.example.com");
        config["ssh_port"] = json!("32222");
        config["org_id"] = json!(" org-1 ");
        let opened = parse(config).expect("valid config");
        assert_eq!(opened.config.url.as_str(), "https://jms.example.com/pam/");
        assert_eq!(opened.config.ssh_host, "koko.example.com");
        assert_eq!(opened.config.ssh_port, 32222);
        assert_eq!(opened.config.org_id.as_deref(), Some("org-1"));
    }

    #[test]
    fn rejects_credentials_in_url_and_foreign_secret_namespace() {
        for config in [
            json!({"url":"https://alice:secret@jms.example.com", "auth":{}}),
            json!({"url":"ftp://jms.example.com", "auth":{}}),
        ] {
            let error = parse(config).expect_err("invalid URL");
            assert!(!error.message.contains("secret"));
        }
        let mut config = valid_config();
        config["credential_refs"] = json!({"auth.password":"secret://global/42:auth.password"});
        let error = parse(config).expect_err("foreign secret");
        assert!(error.message.contains("current extension"));
    }

    #[test]
    fn vault_id_alone_is_rejected_without_guessing_a_global_reference() {
        let error = parse(json!({
            "url": "https://jms.example.com",
            "auth": {"credential_reference":{"credential_id":42,"username":true,"password":true}}
        }))
        .expect_err("missing resolved credential");
        assert!(error.message.contains("CREDENTIAL_REFERENCE_UNAVAILABLE"));
    }

    #[test]
    fn empty_opaque_reference_is_an_error_not_a_provider_panic() {
        let error = parse(json!({
            "url": "https://jms.example.com",
            "auth": {"username": "alice", "secret_ref": "   "}
        }))
        .expect_err("empty reference");
        assert!(error.message.contains("must not be empty"));
    }

    #[test]
    fn invalid_koko_port_and_host_are_rejected() {
        for (field, value) in [("ssh_port", json!(0)), ("ssh_port", json!(65536))] {
            let mut config = valid_config();
            config[field] = value;
            assert!(parse(config).is_err());
        }
        let mut config = valid_config();
        config["ssh_host"] = json!("https://koko.example.com");
        assert!(parse(config).is_err());
    }
}
