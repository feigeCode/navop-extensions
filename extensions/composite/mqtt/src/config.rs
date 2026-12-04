//! resource/open 配置解析:标准 §4 的 MQTT 连接表单字段 + 宿主注入的 secret 引用。
//!
//! 表单字段:host(必填,默认 127.0.0.1)、port(必填,默认 1883)、username、
//! password(secret,经 `credential_refs["password"]` 以 `secret://self/...` 注入)、
//! client_id(默认 `navop-mqtt-<随机后缀>` 由 provider 生成)、keep_alive_secs(默认 60)。
//! SSH 隧道字段由宿主连接窗口统一提供,provider 侧不感知(标准 §4)。

use std::collections::BTreeMap;

use extension_protocol::{conn::SecretRef, error::ProtocolError, resource::ResourceOpenParams};
use serde::Deserialize;
use serde_json::{Value, from_value};

use crate::contract::MiddlewareError;
use crate::error::middleware_error;
use crate::types::{LastWill, MqttConnectionConfig, MqttProtocolVersion, MqttQos, MqttTransport};

/// 解析结果类型(别名:OpenPlan 与协议错误)
pub(crate) type OpenPlanResult = Result<OpenPlan, Box<ProtocolError>>;

/// 标准 §1:实现扩展的 IPC runtime 暴露的资源类型(全局统一)
pub(crate) const RESOURCE_TYPE: &str = "middleware";

/// 表单默认端口(非 TLS)
const DEFAULT_PORT: u16 = 1883;

/// 标准 §4:keep_alive_secs 表单默认值
const DEFAULT_KEEP_ALIVE_SECS: u64 = 60;

#[derive(Debug, Deserialize)]
struct OpenConfig {
    host: String,
    #[serde(default)]
    port: Option<u16>,
    #[serde(default)]
    username: Option<String>,
    /// 明文密码(仅开发调试直连场景;表单正常路径走 credential_refs)
    #[serde(default)]
    password: Option<String>,
    #[serde(default)]
    client_id: Option<String>,
    #[serde(default)]
    keep_alive_secs: Option<u64>,
    #[serde(default)]
    protocol_version: Option<String>,
    #[serde(default)]
    transport: Option<String>,
    #[serde(default)]
    websocket_path: Option<String>,
    #[serde(default)]
    use_tls: Option<bool>,
    /// 自定义 CA(PEM 文本)
    #[serde(default)]
    tls_ca_pem: Option<String>,
    /// 自定义 CA 文件路径(PEM)
    #[serde(default)]
    tls_ca_path: Option<String>,
    /// mTLS 客户端证书/私钥路径(PEM)
    #[serde(default)]
    tls_client_cert_path: Option<String>,
    #[serde(default)]
    tls_client_key_path: Option<String>,
    /// 跳过服务端证书校验(自签/调试)
    #[serde(default)]
    tls_skip_verify: Option<bool>,
    #[serde(default)]
    clean_session: Option<bool>,
    /// 自动订阅过滤器;缺省 `#`,显式空串表示不自动订阅
    #[serde(default)]
    auto_subscribe: Option<String>,
    #[serde(default)]
    will_topic: Option<String>,
    #[serde(default)]
    will_payload: Option<String>,
    #[serde(default)]
    will_qos: Option<Value>,
    #[serde(default)]
    will_retain: Option<bool>,
    #[serde(default)]
    credential_refs: BTreeMap<String, String>,
}

/// 表单文本字段统一去空白(未填/全空白 → 空串,便于 `is_empty()` 判断"未配置")
fn trimmed(value: Option<&str>) -> String {
    value.map(str::trim).unwrap_or_default().to_string()
}

fn protocol_version(value: Option<&str>) -> Result<MqttProtocolVersion, Box<ProtocolError>> {
    match value.map(str::trim).filter(|value| !value.is_empty()) {
        None | Some("3.1.1") => Ok(MqttProtocolVersion::V3_1_1),
        Some("5.0") => Ok(MqttProtocolVersion::V5),
        Some(value) => Err(middleware_error(MiddlewareError::Config(format!(
            "不支持的 MQTT 协议版本 `{value}`；请选择 3.1.1 或 5.0（当前依赖不支持 MQTT 3.1）"
        )))),
    }
}

fn transport(
    value: Option<&str>,
    legacy_tls: Option<bool>,
) -> Result<MqttTransport, Box<ProtocolError>> {
    let transport = match value.map(str::trim).filter(|value| !value.is_empty()) {
        None => {
            if legacy_tls.unwrap_or(false) {
                MqttTransport::Tls
            } else {
                MqttTransport::Tcp
            }
        }
        Some("tcp") => MqttTransport::Tcp,
        Some("tls") => MqttTransport::Tls,
        Some("ws") => MqttTransport::Ws,
        Some("wss") => MqttTransport::Wss,
        Some(value) => {
            return Err(middleware_error(MiddlewareError::Config(format!(
                "不支持的 MQTT transport `{value}`；可选 tcp/tls/ws/wss"
            ))));
        }
    };
    // `transport` 存在时以它为准；`use_tls` 仅供未迁移的旧连接推导传输。
    Ok(transport)
}

fn websocket_path(value: Option<&str>) -> String {
    value
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or("/mqtt")
        .to_string()
}

/// 表单 Select 提交字符串、直传 JSON 可能是数字:两者都接受
fn qos_from_value(value: Option<&Value>) -> Option<MqttQos> {
    let raw = match value? {
        Value::Number(number) => number.as_u64()? as u8,
        Value::String(text) => text.trim().parse::<u8>().ok()?,
        _ => return None,
    };
    MqttQos::from_u8(raw)
}

/// 待解析的密码:secret 引用(经宿主 reverse Host API)或明文
#[derive(Debug)]
pub(crate) enum PendingPassword {
    None,
    Direct(String),
    Reference(SecretRef),
}

/// resource/open 解析结果:连接配置 + 待解析密码
#[derive(Debug)]
pub(crate) struct OpenPlan {
    pub config: MqttConnectionConfig,
    pub password: PendingPassword,
}

/// 解析 resource/open 参数(字段错误统一以 `配置错误:` 前缀返回)
pub(crate) fn parse_open_params(params: Value) -> OpenPlanResult {
    let params: ResourceOpenParams = from_value(params)
        .map_err(|error| middleware_error(MiddlewareError::Config(error.to_string())))?;
    if params.resource_type != RESOURCE_TYPE {
        return Err(middleware_error(MiddlewareError::Config(format!(
            "resource type 必须为 `{RESOURCE_TYPE}`"
        ))));
    }
    let config: OpenConfig = from_value(params.config).map_err(|error| {
        middleware_error(MiddlewareError::Config(format!(
            "无效的 MQTT 配置: {error}"
        )))
    })?;

    let host = config.host.trim().to_string();
    if host.is_empty() {
        return Err(middleware_error(MiddlewareError::Config(
            "`host` 不能为空".to_string(),
        )));
    }

    let password = match config
        .credential_refs
        .get("password")
        .filter(|value| !value.trim().is_empty())
    {
        Some(reference) => PendingPassword::Reference(SecretRef::new(reference.clone())),
        None => match config.password.as_deref().map(str::trim) {
            Some(password) if !password.is_empty() => PendingPassword::Direct(password.to_string()),
            _ => PendingPassword::None,
        },
    };

    let protocol_version = protocol_version(config.protocol_version.as_deref())?;
    let keep_alive_secs = config
        .keep_alive_secs
        .unwrap_or(DEFAULT_KEEP_ALIVE_SECS)
        .max(1);
    // rumqttc 的 MQTT 5 EventLoop 对小于 5 秒的心跳会 assert，配置边界必须先拒绝。
    if protocol_version == MqttProtocolVersion::V5 && keep_alive_secs < 5 {
        return Err(middleware_error(MiddlewareError::Config(
            "MQTT 5.0 的 keep_alive_secs 不能小于 5 秒".to_string(),
        )));
    }
    let transport = transport(config.transport.as_deref(), config.use_tls)?;
    let config = MqttConnectionConfig {
        host,
        port: config.port.unwrap_or(DEFAULT_PORT),
        client_id: config
            .client_id
            .as_deref()
            .map(str::trim)
            .unwrap_or_default()
            .to_string(),
        username: config
            .username
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_string),
        // 明文密码在此只是占位,Reference 场景由调用方回填
        password: None,
        protocol_version,
        transport,
        websocket_path: websocket_path(config.websocket_path.as_deref()),
        use_tls: transport.use_tls(),
        tls_ca_pem: trimmed(config.tls_ca_pem.as_deref()),
        tls_ca_path: trimmed(config.tls_ca_path.as_deref()),
        tls_client_cert_path: trimmed(config.tls_client_cert_path.as_deref()),
        tls_client_key_path: trimmed(config.tls_client_key_path.as_deref()),
        tls_skip_verify: config.tls_skip_verify.unwrap_or(false),
        timeout: MqttConnectionConfig::default().timeout,
        keep_alive_secs,
        clean_session: config.clean_session.unwrap_or(true),
        auto_subscribe: config
            .auto_subscribe
            .as_deref()
            .map(str::trim)
            .unwrap_or("#")
            .to_string(),
        last_will: config
            .will_topic
            .as_deref()
            .map(str::trim)
            .filter(|topic| !topic.is_empty())
            .map(|topic| LastWill {
                topic: topic.to_string(),
                payload: config.will_payload.clone().unwrap_or_default().into_bytes(),
                qos: qos_from_value(config.will_qos.as_ref()).unwrap_or_default(),
                retain: config.will_retain.unwrap_or(false),
            }),
    };

    Ok(OpenPlan { config, password })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn open_params(config: Value) -> OpenPlanResult {
        parse_open_params(json!({
            "resource_type": RESOURCE_TYPE,
            "config": config,
        }))
    }

    #[test]
    fn parses_standard_form_fields_with_defaults() {
        let plan = open_params(json!({"host": "broker.local"})).expect("最小配置应成功");
        assert_eq!(plan.config.host, "broker.local");
        assert_eq!(plan.config.port, 1883);
        assert_eq!(plan.config.keep_alive_secs, 60);
        assert!(plan.config.client_id.is_empty());
        assert!(plan.config.username.is_none());
        assert!(!plan.config.use_tls);
        assert_eq!(plan.config.protocol_version, MqttProtocolVersion::V3_1_1);
        assert_eq!(plan.config.transport, MqttTransport::Tcp);
        assert_eq!(plan.config.websocket_path, "/mqtt");
        assert!(plan.config.clean_session);
        assert_eq!(plan.config.auto_subscribe, "#");
        assert!(plan.config.last_will.is_none());
        assert!(matches!(plan.password, PendingPassword::None));
    }

    #[test]
    fn parses_session_and_last_will_fields() {
        let plan = open_params(json!({
            "host": "broker.local",
            "clean_session": false,
            "auto_subscribe": "",
            "will_topic": " status/navop ",
            "will_payload": "offline",
            "will_qos": "2",
            "will_retain": true,
        }))
        .expect("配置应成功");
        assert!(!plan.config.clean_session);
        assert_eq!(plan.config.auto_subscribe, "");
        let will = plan.config.last_will.expect("应解析遗嘱");
        assert_eq!(will.topic, "status/navop");
        assert_eq!(will.payload, b"offline");
        assert_eq!(will.qos, MqttQos::ExactlyOnce);
        assert!(will.retain);

        // 数字形式 QoS 同样接受;空 will_topic 视为无遗嘱
        let plan = open_params(json!({"host": "h", "will_topic": "t", "will_qos": 1})).unwrap();
        assert_eq!(plan.config.last_will.unwrap().qos, MqttQos::AtLeastOnce);
        let plan =
            open_params(json!({"host": "h", "will_topic": "  ", "will_payload": "x"})).unwrap();
        assert!(plan.config.last_will.is_none());
    }

    #[test]
    fn keeps_explicit_fields_and_trims() {
        let plan = open_params(json!({
            "host": " broker.local ",
            "port": 8883,
            "username": " alice ",
            "client_id": " my-client ",
            "keep_alive_secs": 30,
            "use_tls": true,
        }))
        .expect("完整配置应成功");
        assert_eq!(plan.config.host, "broker.local");
        assert_eq!(plan.config.port, 8883);
        assert_eq!(plan.config.username.as_deref(), Some("alice"));
        assert_eq!(plan.config.client_id, "my-client");
        assert_eq!(plan.config.keep_alive_secs, 30);
        assert!(plan.config.use_tls);
        assert_eq!(plan.config.transport, MqttTransport::Tls);
    }

    #[test]
    fn parses_protocol_and_websocket_transport() {
        let plan = open_params(json!({
            "host": "broker.local",
            "protocol_version": "5.0",
            "transport": "wss",
            "use_tls": true,
            "websocket_path": " /custom/mqtt ",
        }))
        .expect("MQTT 5 WSS 配置应成功");
        assert_eq!(plan.config.protocol_version, MqttProtocolVersion::V5);
        assert_eq!(plan.config.transport, MqttTransport::Wss);
        assert_eq!(plan.config.websocket_path, "/custom/mqtt");
    }

    #[test]
    fn rejects_unsupported_protocol_and_transport() {
        for config in [
            json!({"host": "h", "protocol_version": "3.1"}),
            json!({"host": "h", "protocol_version": "4.0"}),
            json!({"host": "h", "transport": "http"}),
        ] {
            let error = open_params(config).expect_err("非法协议或冲突配置应失败");
            assert!(error.message.starts_with("配置错误:"), "{}", error.message);
        }
    }

    #[test]
    fn rejects_mqtt5_keep_alive_below_rumqttc_minimum() {
        let error = open_params(json!({
            "host": "h",
            "protocol_version": "5.0",
            "keep_alive_secs": 4,
        }))
        .expect_err("MQTT 5 心跳下界必须在进入 rumqttc 前拒绝");
        assert!(
            error
                .message
                .contains("MQTT 5.0 的 keep_alive_secs 不能小于 5 秒"),
            "{}",
            error.message
        );

        let v4 = open_params(json!({"host": "h", "keep_alive_secs": 1})).unwrap();
        assert_eq!(v4.config.keep_alive_secs, 1);
        let v5 = open_params(json!({
            "host": "h",
            "protocol_version": "5.0",
            "keep_alive_secs": 5,
        }))
        .unwrap();
        assert_eq!(v5.config.keep_alive_secs, 5);
    }

    #[test]
    fn password_ref_wins_over_plaintext() {
        let plan = open_params(json!({
            "host": "broker.local",
            "password": "plain",
            "credential_refs": {"password": "secret://self/7:password"},
        }))
        .expect("配置应成功");
        let PendingPassword::Reference(reference) = plan.password else {
            panic!("应优先使用 secret 引用");
        };
        assert_eq!(reference.secret_ref, "secret://self/7:password");
    }

    #[test]
    fn plaintext_password_is_tolerated() {
        let plan = open_params(json!({
            "host": "broker.local",
            "password": "plain",
        }))
        .expect("配置应成功");
        assert!(matches!(plan.password, PendingPassword::Direct(secret) if secret == "plain"));
    }

    #[test]
    fn empty_host_is_rejected_with_config_prefix() {
        let error = open_params(json!({"host": "  "})).expect_err("空 host 应失败");
        assert!(error.message.contains("配置错误:"));
    }

    #[test]
    fn wrong_resource_type_is_rejected() {
        let error = parse_open_params(json!({
            "resource_type": "something-else",
            "config": {"host": "broker.local"},
        }))
        .expect_err("资源类型不匹配应失败");
        assert!(error.message.contains("配置错误:"));
    }

    #[test]
    fn invalid_field_types_are_rejected() {
        let error = open_params(json!({"host": "broker.local", "port": "not-a-number"}))
            .expect_err("非法端口应失败");
        assert!(error.message.contains("配置错误:"));
    }
}
