use chrono::{DateTime, Utc};
use extension_protocol::error::{ProtocolError, error_codes};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;
use zeroize::Zeroizing;

use crate::{
    config::ServiceConfig,
    error::{auth_failed, boxed_error, invalid_params},
    jumpserver::{
        client::JmsSession,
        model::{Asset, AssetDetail, AssetPage, Organization, PermedAccount, SelectedAccount},
    },
};

const DEFAULT_PAGE_SIZE: usize = 20;
const MAX_PAGE_SIZE: usize = 100;

#[derive(Deserialize)]
pub(crate) struct ListParams {
    #[serde(default)]
    pub offset: usize,
    #[serde(default = "default_limit")]
    pub limit: usize,
    #[serde(default)]
    pub search: String,
    #[serde(rename = "orgId", default)]
    pub org_id: Option<String>,
}

#[derive(Deserialize)]
pub(crate) struct DetailParams {
    #[serde(rename = "assetId")]
    pub asset_id: String,
}

#[derive(Deserialize)]
pub(crate) struct DraftParams {
    #[serde(rename = "assetId")]
    pub asset_id: String,
    #[serde(rename = "accountId", default)]
    pub account_id: Option<String>,
    #[serde(rename = "accountUsername", default)]
    pub account_username: Option<String>,
    #[serde(rename = "workspaceId", default)]
    pub workspace_id: Option<i64>,
}

fn default_limit() -> usize {
    DEFAULT_PAGE_SIZE
}

impl JmsSession {
    pub async fn list_assets(
        &mut self,
        params: ListParams,
    ) -> Result<AssetPage, Box<ProtocolError>> {
        self.require_ready()?;
        if params.limit == 0 || params.limit > MAX_PAGE_SIZE {
            return Err(invalid_params(
                "asset list `limit` must be between 1 and 100",
            ));
        }
        if params.offset > 10_000_000 || params.search.len() > 200 {
            return Err(invalid_params("invalid asset list offset or search"));
        }
        self.select_organization(params.org_id)?;
        let (token, org) = self.request_context();
        let search = params.search.trim().to_string();
        let result = self
            .client
            .asset_page(
                params.offset,
                params.limit,
                &search,
                token.as_ref().map(|value| value.as_str()),
                org.as_deref(),
            )
            .await;
        let value = self.map_unauthorized(result)?;
        parse_asset_page(&value, params.offset, params.limit)
    }

    pub async fn asset_detail(
        &mut self,
        params: DetailParams,
    ) -> Result<AssetDetail, Box<ProtocolError>> {
        self.require_ready()?;
        self.load_asset_detail(&params.asset_id).await
    }

    pub async fn connection_draft(
        &mut self,
        params: DraftParams,
    ) -> Result<Value, Box<ProtocolError>> {
        self.require_ready()?;
        let detail = self.load_asset_detail(&params.asset_id).await?;
        let account = select_account(&detail, &params)?;
        connection_draft_value(&self.config, &detail, &account, params.workspace_id)
    }

    async fn load_asset_detail(
        &mut self,
        asset_id: &str,
    ) -> Result<AssetDetail, Box<ProtocolError>> {
        let asset_id = Uuid::parse_str(asset_id)
            .map_err(|_| invalid_params("`assetId` must be a JumpServer asset UUID"))?
            .to_string();
        let (token, org) = self.request_context();
        let result = self
            .client
            .asset_detail(
                &asset_id,
                token.as_ref().map(|value| value.as_str()),
                org.as_deref(),
            )
            .await;
        let value = self.map_unauthorized(result)?;
        parse_asset_detail(&value)
    }

    fn request_context(&self) -> (Option<Zeroizing<String>>, Option<String>) {
        (
            self.token
                .as_ref()
                .map(|value| Zeroizing::new(value.to_string())),
            self.organization.as_ref().map(|value| value.id.clone()),
        )
    }

    fn select_organization(&mut self, org_id: Option<String>) -> Result<(), Box<ProtocolError>> {
        let Some(org_id) = org_id else {
            return Ok(());
        };
        let org_id = org_id.trim();
        if org_id.is_empty() {
            return Err(invalid_params("`orgId` must not be empty"));
        }
        if !self.organizations.is_empty() {
            let organization = self
                .organizations
                .iter()
                .find(|organization| organization.id == org_id)
                .cloned()
                .ok_or_else(|| {
                    boxed_error(
                        error_codes::PERMISSION_DENIED,
                        "organization is not available to the current JumpServer user",
                    )
                })?;
            self.organization = Some(organization);
        } else {
            self.organization = Some(Organization {
                id: org_id.to_string(),
                name: org_id.to_string(),
            });
        }
        Ok(())
    }
}

fn parse_asset_page(
    value: &Value,
    offset: usize,
    limit: usize,
) -> Result<AssetPage, Box<ProtocolError>> {
    let rows = value
        .get("results")
        .unwrap_or(value)
        .as_array()
        .ok_or_else(|| invalid_params("JumpServer returned an invalid asset page"))?;
    let total = value
        .get("count")
        .and_then(Value::as_u64)
        .and_then(|value| usize::try_from(value).ok())
        .unwrap_or(offset + rows.len());
    let mut seen = std::collections::HashSet::new();
    let items: Vec<Asset> = rows
        .iter()
        .filter_map(parse_asset)
        .filter(|asset| seen.insert(asset.id.clone()))
        .collect();
    let consumed = offset + rows.len();
    let next_offset = match value.get("next") {
        Some(Value::Null) => None,
        Some(_) => Some(consumed),
        None => (consumed < total && !rows.is_empty()).then_some(consumed),
    };
    Ok(AssetPage {
        items,
        total,
        offset,
        limit,
        next_offset,
    })
}

fn parse_asset_detail(value: &Value) -> Result<AssetDetail, Box<ProtocolError>> {
    let asset = parse_asset(value)
        .ok_or_else(|| invalid_params("JumpServer returned an invalid authorized asset"))?;
    let active = value
        .get("is_active")
        .and_then(Value::as_bool)
        .unwrap_or(true);
    let mut ssh_ports: Vec<u16> = value
        .get("permed_protocols")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|protocol| {
            protocol
                .get("name")
                .and_then(Value::as_str)
                .is_some_and(|name| name.eq_ignore_ascii_case("ssh"))
        })
        .filter_map(|protocol| protocol.get("port").and_then(Value::as_u64))
        .filter_map(|port| u16::try_from(port).ok())
        .filter(|port| *port > 0)
        .collect();
    ssh_ports.sort_unstable();
    ssh_ports.dedup();
    let accounts = if active {
        value
            .get("permed_accounts")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(parse_account)
            .collect()
    } else {
        Vec::new()
    };
    Ok(AssetDetail {
        asset,
        accounts,
        ssh_ports: if active { ssh_ports } else { Vec::new() },
    })
}

fn parse_asset(value: &Value) -> Option<Asset> {
    Some(Asset {
        id: value.get("id")?.as_str()?.to_string(),
        name: value.get("name")?.as_str()?.to_string(),
        address: value.get("address")?.as_str()?.to_string(),
        platform: value.get("platform").and_then(display_value),
        category: value.get("category").and_then(display_value),
        organization: value
            .get("org_name")
            .and_then(display_value)
            .or_else(|| value.get("organization").and_then(display_value)),
        connectivity: value.get("connectivity").and_then(display_value),
    })
}

fn display_value(value: &Value) -> Option<String> {
    if let Some(value) = value.as_str() {
        return Some(value.to_string());
    }
    if let Some(value) = value.as_bool() {
        return Some(if value { "ok" } else { "unknown" }.into());
    }
    ["label", "name", "value"]
        .into_iter()
        .find_map(|key| value.get(key).and_then(Value::as_str))
        .map(str::to_string)
}

fn parse_account(value: &Value) -> Option<PermedAccount> {
    let actions: Vec<String> = value
        .get("actions")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|action| {
            action.as_str().map(str::to_string).or_else(|| {
                ["value", "name", "label"]
                    .into_iter()
                    .find_map(|key| action.get(key)?.as_str())
                    .map(str::to_string)
            })
        })
        .collect();
    if !actions
        .iter()
        .any(|action| action.eq_ignore_ascii_case("connect"))
    {
        return None;
    }
    if expired(value.get("date_expired").and_then(Value::as_str)) {
        return None;
    }
    let username = value
        .get("username")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let virtual_ = value
        .get("virtual")
        .and_then(Value::as_bool)
        .unwrap_or(false)
        || value.get("has_username").and_then(Value::as_bool) == Some(false)
        || username.is_empty()
        || username == "@INPUT";
    Some(PermedAccount {
        id: value.get("id").and_then(Value::as_str).map(str::to_string),
        name: value
            .get("name")
            .and_then(Value::as_str)
            .or_else(|| value.get("alias").and_then(Value::as_str))
            .map(str::to_string),
        username,
        virtual_: Some(virtual_),
        actions,
    })
}

fn expired(value: Option<&str>) -> bool {
    let Some(value) = value else {
        return false;
    };
    let expires = DateTime::parse_from_rfc3339(value)
        .or_else(|_| DateTime::parse_from_str(value, "%Y/%m/%d %H:%M:%S %z"));
    expires.is_ok_and(|value| value.with_timezone(&Utc) <= Utc::now())
}

fn select_account(
    detail: &AssetDetail,
    params: &DraftParams,
) -> Result<SelectedAccount, Box<ProtocolError>> {
    if detail.ssh_ports.is_empty() {
        return Err(boxed_error(
            error_codes::PERMISSION_DENIED,
            "SSH is not authorized for this asset",
        ));
    }
    let requested_id = params
        .account_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let account = match requested_id {
        Some("manual") => detail
            .accounts
            .iter()
            .find(|account| account.virtual_ == Some(true)),
        Some(id) if id.starts_with("username:") => {
            let username = &id["username:".len()..];
            detail.accounts.iter().find(|account| {
                account.id.is_none()
                    && account.virtual_ != Some(true)
                    && account.username == username
            })
        }
        Some(id) => detail
            .accounts
            .iter()
            .find(|account| account.id.as_deref() == Some(id)),
        None if detail.accounts.len() == 1 => detail.accounts.first(),
        None => return Err(invalid_params("an authorized account must be selected")),
    }
    .ok_or_else(|| {
        boxed_error(
            error_codes::PERMISSION_DENIED,
            "the selected account is no longer authorized; refresh the asset",
        )
    })?;
    let username = if account.virtual_ == Some(true) {
        params
            .account_username
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .ok_or_else(|| invalid_params("a username is required for the manual account"))?
            .to_string()
    } else {
        if let Some(supplied) = params
            .account_username
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            && supplied != account.username
        {
            return Err(boxed_error(
                error_codes::PERMISSION_DENIED,
                "the authorized account username cannot be overridden",
            ));
        }
        account.username.clone()
    };
    validate_account_username(&username)?;
    Ok(SelectedAccount { username })
}

fn validate_account_username(value: &str) -> Result<(), Box<ProtocolError>> {
    if value.is_empty()
        || value.len() > 128
        || value.contains(['@', '#', '\r', '\n', '\0'])
        || value.chars().any(char::is_control)
    {
        return Err(invalid_params(
            "the asset account username contains unsupported characters",
        ));
    }
    Ok(())
}

fn connection_draft_value(
    config: &ServiceConfig,
    detail: &AssetDetail,
    account: &SelectedAccount,
    workspace_id: Option<i64>,
) -> Result<Value, Box<ProtocolError>> {
    let secret_ref = config.secret_ref.as_ref().ok_or_else(|| {
        auth_failed("SECRET_REFERENCE_REQUIRED: the JumpServer service must use a host-managed password reference")
    })?;
    if detail.ssh_ports.is_empty() {
        return Err(boxed_error(
            error_codes::PERMISSION_DENIED,
            "SSH is not authorized for this asset",
        ));
    }
    let mut draft = json!({
        "kind": "ssh_sftp",
        "sync_enabled": false,
        "values": {
            "name": format!("{} ({})", detail.asset.name, account.username),
            // BastionDirect 的基础信息是 Koko/堡垒机登录信息；资产与授权账号只放在
            // bastion target 中。基础密码同时让原生表单选择 Password，而不是缺省公钥。
            "host": config.ssh_host,
            "port": config.ssh_port,
            "username": config.username,
            "password": {"secretRef": secret_ref.secret_ref},
            "jump_server": {
                "host": config.ssh_host,
                "port": config.ssh_port,
                "username": config.username,
                "password": {"secretRef": secret_ref.secret_ref},
                "mode": "BastionDirect",
                "bastion": {
                    "asset": detail.asset.id,
                    "account": account.username,
                    "user_format": "JumpServer"
                }
            }
        }
    });
    if let Some(workspace_id) = workspace_id {
        draft["workspace_id"] = json!(workspace_id);
    }
    Ok(draft)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_server_pagination_and_deduplicates_assets() {
        let first: Value =
            serde_json::from_str(include_str!("../../tests/fixtures/assets-page-1.json")).unwrap();
        let page = parse_asset_page(&first, 0, 1).unwrap();
        assert_eq!(page.total, 2);
        assert_eq!(page.next_offset, Some(1));
        assert_eq!(page.items[0].name, "web-01");
        let second: Value =
            serde_json::from_str(include_str!("../../tests/fixtures/assets-page-2.json")).unwrap();
        assert_eq!(parse_asset_page(&second, 1, 1).unwrap().next_offset, None);
    }

    #[test]
    fn filters_protocols_accounts_and_expired_permissions() {
        let value: Value =
            serde_json::from_str(include_str!("../../tests/fixtures/asset-detail.json")).unwrap();
        let detail = parse_asset_detail(&value).unwrap();
        assert_eq!(detail.ssh_ports, vec![22]);
        assert_eq!(detail.accounts.len(), 3);
        assert!(
            detail
                .accounts
                .iter()
                .any(|account| account.username == "root")
        );
        assert!(
            detail
                .accounts
                .iter()
                .any(|account| account.virtual_ == Some(true))
        );
        assert!(
            !detail
                .accounts
                .iter()
                .any(|account| account.username == "expired")
        );
    }

    #[test]
    fn empty_page_is_not_an_error() {
        let page = parse_asset_page(&json!({"count":0,"next":null,"results":[]}), 0, 20).unwrap();
        assert_eq!(page.total, 0);
        assert!(page.items.is_empty());
        assert_eq!(page.next_offset, None);
    }

    #[test]
    fn draft_rechecks_account_and_uses_only_secret_reference() {
        let value: Value =
            serde_json::from_str(include_str!("../../tests/fixtures/asset-detail.json")).unwrap();
        let detail = parse_asset_detail(&value).unwrap();
        let account = select_account(
            &detail,
            &DraftParams {
                asset_id: detail.asset.id.clone(),
                account_id: Some("account-root".into()),
                account_username: Some("attacker".into()),
                workspace_id: None,
            },
        );
        assert!(account.is_err());
        let account = select_account(
            &detail,
            &DraftParams {
                asset_id: detail.asset.id.clone(),
                account_id: Some("account-root".into()),
                account_username: None,
                workspace_id: Some(7),
            },
        )
        .unwrap();
        assert_eq!(account.username, "root");
    }
}
