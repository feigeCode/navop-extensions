use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub(crate) enum AuthStatus {
    Authenticating,
    Ready,
    MfaRequired,
    LoginRequired,
    Failed,
    Closed,
}

#[derive(Debug, Clone, Serialize)]
pub(crate) struct Organization {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize)]
pub(crate) struct SessionInfo {
    #[serde(rename = "authStatus")]
    pub auth_status: AuthStatus,
    pub username: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub display_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub organization: Option<Organization>,
    pub organizations: Vec<Organization>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub server_version: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub mfa_choices: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub(crate) struct Asset {
    pub id: String,
    pub name: String,
    pub address: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub platform: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub category: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub organization: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub connectivity: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub(crate) struct AssetPage {
    pub items: Vec<Asset>,
    pub total: usize,
    pub offset: usize,
    pub limit: usize,
    #[serde(rename = "nextOffset", skip_serializing_if = "Option::is_none")]
    pub next_offset: Option<usize>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub(crate) struct PermedAccount {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub username: String,
    #[serde(rename = "virtual", skip_serializing_if = "Option::is_none")]
    pub virtual_: Option<bool>,
    pub actions: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub(crate) struct AssetDetail {
    pub asset: Asset,
    pub accounts: Vec<PermedAccount>,
    #[serde(rename = "sshPorts")]
    pub ssh_ports: Vec<u16>,
}

#[derive(Debug, Clone)]
pub(crate) struct SelectedAccount {
    pub username: String,
}
