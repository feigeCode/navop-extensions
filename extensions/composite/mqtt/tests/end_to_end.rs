//! 端到端测试:extension-host 拉起 mqtt-provider,经 extension-protocol 完成
//! resource open/invoke/close、标准 §3 方法往返与标准 §5.2 实时消息事件流。
//!
//! 真实 MQTT broker 不在单测范围:这里实现一个**最小 MQTT 3.1.1 假 broker**
//! (仅覆盖 CONNECT/CONNACK、SUBSCRIBE/SUBACK、PUBLISH/PUBACK、PINGREQ/PINGRESP、
//! DISCONNECT),足以验证 rumqttc 建连、自动订阅 `#`、消息流入环形缓冲、
//! 实时事件流、发送消息、secret 反向解析与错误映射。

use std::{
    fs,
    net::Ipv4Addr,
    path::Path,
    sync::{Arc, Mutex},
    time::Duration,
};

use async_tungstenite::{
    tokio::accept_hdr_async,
    tungstenite::{
        Message,
        handshake::server::{Request, Response},
        http::HeaderValue,
    },
};
use extension_host::{
    HostApiHandler, HostApiProvider, HostError, HostResult, NegotiationConfig, ProcessRpcSession,
    ProcessRpcSessionConfig, SpawnConfig, UniversalPluginClient,
};
use extension_protocol::{
    error::{ProtocolError, error_codes},
    event_stream::{EventCloseParams, EventOpenParams, EventReadParams},
    host,
    resource::{ResourceCloseParams, ResourceInvokeParams, ResourceOpenParams, ResourcePingParams},
    result_ref::ResultRef,
};
use futures_util::StreamExt;
use serde_json::{Value, json};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
};

// ---------------------------------------------------------------------------
// 最小 MQTT 3.1.1 假 broker
// ---------------------------------------------------------------------------

/// 一次客户端连接的 CONNECT 信息
#[derive(Debug, Clone)]
struct ConnectInfo {
    client_id: String,
    username: Option<String>,
    password: Option<String>,
    #[allow(dead_code)]
    keep_alive: u16,
    protocol_level: u8,
    session_expiry: Option<u32>,
}

/// 客户端发布的一条消息
#[derive(Debug, Clone, PartialEq, Eq)]
struct PublishInfo {
    topic: String,
    payload: Vec<u8>,
    qos: u8,
}

/// broker 记录的全局状态(测试侧断言用)
#[derive(Clone, Default)]
struct BrokerState {
    connects: Vec<ConnectInfo>,
    publishes: Vec<PublishInfo>,
    subscriptions: Vec<String>,
}

/// broker 推送给客户端的消息命令
#[derive(Debug, Clone)]
struct PushCommand {
    topic: String,
    payload: Vec<u8>,
}

/// 假 broker 句柄:测试侧用来检查记录与推送消息
struct FakeBroker {
    state: Arc<Mutex<BrokerState>>,
    push_tx: tokio::sync::broadcast::Sender<PushCommand>,
    subscription_count: tokio::sync::watch::Receiver<usize>,
}

impl FakeBroker {
    /// 启动假 broker(监听 127.0.0.1 随机端口;reject_auth=true 时拒绝所有凭据)
    async fn start(reject_auth: bool) -> (Self, u16) {
        Self::start_with_transport(reject_auth, false).await
    }

    async fn start_websocket() -> (Self, u16) {
        Self::start_with_transport(false, true).await
    }

    async fn start_with_transport(reject_auth: bool, websocket: bool) -> (Self, u16) {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
            .await
            .expect("bind fake MQTT broker");
        let port = listener.local_addr().expect("fake broker address").port();
        let state = Arc::new(Mutex::new(BrokerState::default()));
        let (push_tx, _) = tokio::sync::broadcast::channel(64);
        let (sub_tx, sub_rx) = tokio::sync::watch::channel(0usize);
        tokio::spawn(broker_accept_loop(
            listener,
            Arc::clone(&state),
            push_tx.clone(),
            sub_tx,
            reject_auth,
            websocket,
        ));
        (
            Self {
                state,
                push_tx,
                subscription_count: sub_rx,
            },
            port,
        )
    }

    /// 推送一条 QoS 0 消息给所有在线客户端
    fn push(&self, topic: &str, payload: &[u8]) {
        let _ = self.push_tx.send(PushCommand {
            topic: topic.to_string(),
            payload: payload.to_vec(),
        });
    }

    /// 等待至少 `count` 个订阅完成(自动订阅 `#` 到达 broker)
    async fn wait_subscriptions(&self, count: usize) -> bool {
        let mut rx = self.subscription_count.clone();
        let deadline = Duration::from_secs(5);
        if *rx.borrow_and_update() >= count {
            return true;
        }
        tokio::time::timeout(deadline, async {
            loop {
                if rx.changed().await.is_err() {
                    return;
                }
                if *rx.borrow_and_update() >= count {
                    return;
                }
            }
        })
        .await
        .is_ok()
    }

    fn with_state<T>(&self, visitor: impl FnOnce(&BrokerState) -> T) -> T {
        visitor(&self.state.lock().expect("broker state lock"))
    }
}

async fn broker_accept_loop(
    listener: TcpListener,
    state: Arc<Mutex<BrokerState>>,
    push_tx: tokio::sync::broadcast::Sender<PushCommand>,
    subscription_count: tokio::sync::watch::Sender<usize>,
    reject_auth: bool,
    websocket: bool,
) {
    while let Ok((stream, _)) = listener.accept().await {
        let state = Arc::clone(&state);
        let push_rx = push_tx.subscribe();
        let subscription_count = subscription_count.clone();
        tokio::spawn(broker_connection(
            stream,
            state,
            push_rx,
            subscription_count,
            reject_auth,
            websocket,
        ));
    }
}

/// 单个客户端连接:完成 CONNECT 握手后按需响应订阅/发布/心跳
async fn broker_connection(
    stream: TcpStream,
    state: Arc<Mutex<BrokerState>>,
    mut push_rx: tokio::sync::broadcast::Receiver<PushCommand>,
    subscription_count: tokio::sync::watch::Sender<usize>,
    reject_auth: bool,
    websocket: bool,
) {
    let Some(mut stream) = BrokerStream::new(stream, websocket).await else {
        return;
    };

    // 1. CONNECT -> CONNACK
    let Some((first, rest)) = stream.read_packet().await else {
        return;
    };
    if first >> 4 != 1 {
        return; // 不是 CONNECT,直接断开
    }
    let info = parse_connect(&rest).expect("parse CONNECT");
    let protocol_level = info.protocol_level;
    state.lock().expect("broker state lock").connects.push(info);
    let return_code = if reject_auth { 0x04 } else { 0x00 };
    let connack = if protocol_level == 5 {
        let code = if reject_auth { 0x86 } else { 0x00 };
        vec![0x20, 0x03, 0x00, code, 0x00]
    } else {
        vec![0x20, 0x02, 0x00, return_code]
    };
    if stream.write_packet(&connack).await.is_err() {
        return;
    }
    if reject_auth {
        return; // 拒绝连接后客户端不会继续发包
    }

    // 2. 会话循环:读客户端包 / 推送消息
    loop {
        tokio::select! {
            packet = stream.read_packet() => {
                let Some((first, rest)) = packet else { break };
                match first >> 4 {
                    8 => {
                        // SUBSCRIBE -> SUBACK(全部授予请求的 QoS)
                        let pkid = [rest[0], rest[1]];
                        let filters = if protocol_level == 5 {
                            parse_subscribe_filters(&rest, 3)
                        } else {
                            parse_subscribe_filters(&rest, 2)
                        }
                        .unwrap_or_else(|| panic!("parse SUBSCRIBE v{protocol_level}: {rest:02x?}"));
                        let reasons = vec![0x01; filters.len()];
                        let mut suback = vec![0x90];
                        let body_length = 2 + usize::from(protocol_level == 5) + reasons.len();
                        suback.extend_from_slice(&remaining_length(body_length));
                        suback.extend_from_slice(&pkid);
                        if protocol_level == 5 {
                            suback.push(0);
                        }
                        {
                            let mut state = state.lock().expect("broker state lock");
                            state.subscriptions.extend(filters.iter().cloned());
                        }
                        subscription_count.send_modify(|count| *count += filters.len());
                        suback.extend_from_slice(&reasons);
                        if stream.write_packet(&suback).await.is_err() {
                            break;
                        }
                    }
                    3 => {
                        // 客户端 PUBLISH:记录并按需 PUBACK
                        if let Some(publish) = parse_publish(first, &rest, protocol_level) {
                            state
                                .lock()
                                .expect("broker state lock")
                                .publishes
                                .push(PublishInfo {
                                    topic: publish.topic,
                                    payload: publish.payload,
                                    qos: publish.qos,
                                });
                            if publish.qos > 0
                                && let Some(pkid) = publish.pkid
                                && stream
                                    .write_packet(&[0x40, 0x02, pkid[0], pkid[1]])
                                    .await
                                    .is_err()
                            {
                                break;
                            }
                        }
                    }
                    12 => {
                        // PINGREQ -> PINGRESP(写失败时后续读取自然失败,无需特殊处理)
                        let _ = stream.write_packet(&[0xD0, 0x00]).await;
                    }
                    14 => break, // DISCONNECT
                    _ => {}
                }
            }
            command = push_rx.recv() => {
                if let Ok(command) = command {
                    let packet = encode_publish_qos0(&command.topic, &command.payload, protocol_level);
                    if stream.write_packet(&packet).await.is_err() {
                        break;
                    }
                }
            }
        }
    }
}

enum BrokerStream {
    Tcp(TcpStream),
    WebSocket(
        Box<async_tungstenite::WebSocketStream<async_tungstenite::tokio::TokioAdapter<TcpStream>>>,
    ),
}

impl BrokerStream {
    #[allow(clippy::result_large_err)] // async-tungstenite 握手回调固定使用 Response<ErrorResponse>
    async fn new(stream: TcpStream, websocket: bool) -> Option<Self> {
        if !websocket {
            return Some(Self::Tcp(stream));
        }
        let stream = accept_hdr_async(stream, |request: &Request, mut response: Response| {
            assert_eq!(request.uri().path(), "/mqtt");
            assert_eq!(
                request.headers().get("sec-websocket-protocol"),
                Some(&HeaderValue::from_static("mqtt"))
            );
            response
                .headers_mut()
                .insert("sec-websocket-protocol", HeaderValue::from_static("mqtt"));
            Ok(response)
        })
        .await
        .ok()?;
        Some(Self::WebSocket(Box::new(stream)))
    }

    async fn read_packet(&mut self) -> Option<(u8, Vec<u8>)> {
        match self {
            Self::Tcp(stream) => read_tcp_packet(stream).await,
            Self::WebSocket(stream) => loop {
                match stream.next().await?.ok()? {
                    Message::Binary(packet) => return decode_packet(&packet),
                    Message::Close(_) => return None,
                    _ => {}
                }
            },
        }
    }

    async fn write_packet(&mut self, packet: &[u8]) -> Result<(), ()> {
        match self {
            Self::Tcp(stream) => stream.write_all(packet).await.map_err(|_| ()),
            Self::WebSocket(stream) => stream
                .send(Message::binary(packet.to_vec()))
                .await
                .map_err(|_| ()),
        }
    }
}

/// 读取一个 MQTT 包:返回(首字节,剩余长度载荷)
async fn read_tcp_packet(stream: &mut TcpStream) -> Option<(u8, Vec<u8>)> {
    let mut first = [0u8; 1];
    stream.read_exact(&mut first).await.ok()?;
    let mut length = 0usize;
    let mut multiplier = 1usize;
    loop {
        let mut byte = [0u8; 1];
        stream.read_exact(&mut byte).await.ok()?;
        length += usize::from(byte[0] & 0x7F) * multiplier;
        multiplier *= 128;
        if byte[0] & 0x80 == 0 {
            break;
        }
    }
    let mut rest = vec![0u8; length];
    stream.read_exact(&mut rest).await.ok()?;
    Some((first[0], rest))
}

fn decode_packet(packet: &[u8]) -> Option<(u8, Vec<u8>)> {
    let first = *packet.first()?;
    let mut pos = 1usize;
    let length = variable_length(packet, &mut pos)?;
    let rest = packet.get(pos..pos + length)?.to_vec();
    (pos + length == packet.len()).then_some((first, rest))
}

fn variable_length(bytes: &[u8], pos: &mut usize) -> Option<usize> {
    let mut value = 0usize;
    let mut multiplier = 1usize;
    for _ in 0..4 {
        let byte = *bytes.get(*pos)?;
        *pos += 1;
        value += usize::from(byte & 0x7f) * multiplier;
        if byte & 0x80 == 0 {
            return Some(value);
        }
        multiplier *= 128;
    }
    None
}

/// 解析 CONNECT 载荷(MQTT 3.1.1 / 5.0)
fn parse_connect(rest: &[u8]) -> Option<ConnectInfo> {
    let mut pos = 0usize;
    let name = read_mqtt_string(rest, &mut pos)?;
    (name == "MQTT").then_some(())?;
    let protocol_level = *rest.get(pos)?;
    pos += 1;
    let flags = *rest.get(pos)?;
    pos += 1;
    let keep_alive = be_u16(rest, &mut pos)?;
    let mut session_expiry = None;
    if protocol_level == 5 {
        let property_length = variable_length(rest, &mut pos)?;
        let end = pos + property_length;
        while pos < end {
            let property = *rest.get(pos)?;
            pos += 1;
            match property {
                0x11 => {
                    session_expiry =
                        Some(u32::from_be_bytes(rest.get(pos..pos + 4)?.try_into().ok()?));
                    pos += 4;
                }
                _ => return None,
            }
        }
        (pos == end).then_some(())?;
    }
    (flags & 0x04 == 0).then_some(())?;
    let client_id = read_mqtt_string(rest, &mut pos)?;
    let username = if flags & 0x80 != 0 {
        Some(read_mqtt_string(rest, &mut pos)?)
    } else {
        None
    };
    let password = if flags & 0x40 != 0 {
        let len = be_u16(rest, &mut pos)? as usize;
        let bytes = rest.get(pos..pos + len)?.to_vec();
        Some(String::from_utf8_lossy(&bytes).to_string())
    } else {
        None
    };
    Some(ConnectInfo {
        client_id,
        username,
        password,
        keep_alive,
        protocol_level,
        session_expiry,
    })
}

/// 解析 SUBSCRIBE 载荷中的过滤器列表
fn parse_subscribe_filters(rest: &[u8], mut pos: usize) -> Option<Vec<String>> {
    let mut filters = Vec::new();
    while pos < rest.len() {
        filters.push(read_mqtt_string(rest, &mut pos)?);
        pos += 1; // 请求的 QoS / MQTT 5 订阅选项
    }
    Some(filters)
}

/// 解析后的客户端 PUBLISH:(topic, QoS>0 时的报文标识符, payload, qos)
struct ClientPublish {
    topic: String,
    pkid: Option<[u8; 2]>,
    payload: Vec<u8>,
    qos: u8,
}

/// 解析客户端 PUBLISH 载荷
fn parse_publish(first: u8, rest: &[u8], protocol_level: u8) -> Option<ClientPublish> {
    let qos = (first >> 1) & 0x03;
    let mut pos = 0usize;
    let topic = read_mqtt_string(rest, &mut pos)?;
    let pkid = if qos > 0 {
        let id = [*rest.get(pos)?, *rest.get(pos + 1)?];
        pos += 2;
        Some(id)
    } else {
        None
    };
    if protocol_level == 5 {
        let property_length = variable_length(rest, &mut pos)?;
        (property_length == 0).then_some(())?;
    }
    Some(ClientPublish {
        topic,
        pkid,
        payload: rest.get(pos..)?.to_vec(),
        qos,
    })
}

/// 编码 broker -> 客户端的 QoS 0 PUBLISH
fn encode_publish_qos0(topic: &str, payload: &[u8], protocol_level: u8) -> Vec<u8> {
    let mut packet = vec![0x30];
    let properties_length = usize::from(protocol_level == 5);
    let body_len = 2 + topic.len() + properties_length + payload.len();
    packet.extend_from_slice(&remaining_length(body_len));
    packet.extend_from_slice(&(topic.len() as u16).to_be_bytes());
    packet.extend_from_slice(topic.as_bytes());
    if protocol_level == 5 {
        packet.push(0);
    }
    packet.extend_from_slice(payload);
    packet
}

/// 编码剩余长度(varint,最多 4 字节)
fn remaining_length(mut value: usize) -> Vec<u8> {
    let mut out = Vec::new();
    loop {
        let mut byte = (value % 128) as u8;
        value /= 128;
        if value > 0 {
            byte |= 0x80;
        }
        out.push(byte);
        if value == 0 {
            return out;
        }
    }
}

fn be_u16(bytes: &[u8], pos: &mut usize) -> Option<u16> {
    let hi = *bytes.get(*pos)?;
    let lo = *bytes.get(*pos + 1)?;
    *pos += 2;
    Some(u16::from_be_bytes([hi, lo]))
}

fn read_mqtt_string(bytes: &[u8], pos: &mut usize) -> Option<String> {
    let len = be_u16(bytes, pos)? as usize;
    let slice = bytes.get(*pos..*pos + len)?;
    *pos += len;
    Some(String::from_utf8_lossy(slice).to_string())
}

// ---------------------------------------------------------------------------
// 测试宿主(Host API)
// ---------------------------------------------------------------------------

struct TestHostApi {
    secret_allowed: bool,
    /// 宿主 KV(内存实现)。跨 provider 进程复用的同一个 Arc 就是"重启后仍在"。
    kv: Arc<Mutex<std::collections::HashMap<String, Value>>>,
}

#[async_trait::async_trait]
impl HostApiProvider for TestHostApi {
    async fn request_credential(
        &self,
        _params: host::RequestCredentialParams,
    ) -> HostResult<host::RequestCredentialResult> {
        Err(HostError::NotImplemented(
            "interactive credential requests are not used by this test host".into(),
        ))
    }

    async fn resolve_secret(
        &self,
        params: host::ResolveSecretParams,
    ) -> HostResult<host::ResolveSecretResult> {
        if !self.secret_allowed {
            return Err(HostError::protocol(ProtocolError::new(
                error_codes::PERMISSION_DENIED,
                "extension is not permitted to read this secret",
            )));
        }
        if params.secret_ref.secret_ref != "secret://self/7:password" {
            return Err(HostError::protocol(ProtocolError::new(
                error_codes::SECRET_NOT_FOUND,
                "requested secret was not found",
            )));
        }
        Ok(host::ResolveSecretResult {
            value: b"mqtt-pass".to_vec(),
        })
    }

    async fn notify(&self, _params: host::NotifyParams) -> HostResult<host::NotifyResult> {
        Err(HostError::NotImplemented(
            "notifications are not used by this test host".into(),
        ))
    }

    async fn storage_get(
        &self,
        params: host::StorageGetParams,
    ) -> HostResult<host::StorageGetResult> {
        let key = kv_key(&params.namespace, &params.key);
        Ok(host::StorageGetResult {
            value: self.kv.lock().expect("test kv lock").get(&key).cloned(),
        })
    }

    async fn storage_set(&self, params: host::StorageSetParams) -> HostResult<()> {
        let key = kv_key(&params.namespace, &params.key);
        self.kv
            .lock()
            .expect("test kv lock")
            .insert(key, params.value);
        Ok(())
    }

    async fn log(&self, _params: host::LogParams) -> HostResult<()> {
        Err(HostError::NotImplemented(
            "host logging is not used by this test host".into(),
        ))
    }
}

// ---------------------------------------------------------------------------
// 测试脚手架
// ---------------------------------------------------------------------------

struct TestHarness {
    client: UniversalPluginClient,
    session: Arc<ProcessRpcSession>,
    root: tempfile::TempDir,
}

async fn harness(secret_allowed: bool) -> TestHarness {
    harness_with_kv(secret_allowed, Arc::new(Mutex::new(Default::default()))).await
}

/// 用指定的宿主 KV 起一个 provider 进程:两份 harness 共享同一个 KV 即等价于
/// "provider 重启后宿主存储还在"。
async fn harness_with_kv(
    secret_allowed: bool,
    kv: Arc<Mutex<std::collections::HashMap<String, Value>>>,
) -> TestHarness {
    let root = tempfile::tempdir().expect("extension temp root");
    let bin_dir = root.path().join("bin");
    fs::create_dir_all(&bin_dir).expect("create bin directory");
    copy_executable(
        Path::new(env!("CARGO_BIN_EXE_mqtt-provider")),
        &bin_dir.join("mqtt-provider"),
    );
    let spawn = SpawnConfig::new(bin_dir.join("mqtt-provider"))
        .with_program_root(root.path())
        .with_ready_timeout(Duration::from_secs(5));
    let negotiation = NegotiationConfig::new("0.15.2", "mqtt-e2e").offer_api("extension", "1.0");
    let config = ProcessRpcSessionConfig::new(spawn, negotiation)
        .with_request_timeout(Duration::from_secs(10))
        .with_shutdown_grace_ms(2_500)
        .with_label("com.navop.middleware.mqtt::main")
        .with_host_api(Arc::new(HostApiHandler::new(Arc::new(TestHostApi {
            secret_allowed,
            kv,
        }))));
    let session = start_session(config).await;
    let client = UniversalPluginClient::new(Arc::clone(&session));
    TestHarness {
        client,
        session,
        root,
    }
}

/// 宿主 KV 的真实键:namespace 缺省时宿主会补上扩展 id,这里只做等价拼接
fn kv_key(namespace: &Option<String>, key: &str) -> String {
    format!("{}/{}", namespace.as_deref().unwrap_or("default"), key)
}

fn copy_executable(source: &Path, destination: &Path) {
    // 不用 `fs::copy`:它在 Linux 上走 copy_file_range,overlayfs(GitHub runner 的
    // 根文件系统)上目标 inode 的写引用可能还没释放,紧接着 execve 就偶发 ETXTBSY。
    // 显式 read/write + sync_all,在 spawn 之前把写入彻底收尾。
    let bytes = fs::read(source).expect("read provider executable");
    {
        use std::io::Write;
        let mut file = fs::File::create(destination).expect("create provider executable");
        file.write_all(&bytes).expect("write provider executable");
        file.sync_all().expect("flush provider executable");
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mut permissions = fs::metadata(destination)
            .expect("provider executable metadata")
            .permissions();
        permissions.set_mode(0o755);
        fs::set_permissions(destination, permissions).expect("make provider executable");
    }
}

/// Linux 上 execve 返回 ETXTBSY(`Text file busy`)当目标文件仍被写引用:
/// 报错本身是瞬时的,重试即可恢复,不能当成真实失败。
fn is_executable_busy(error: &HostError) -> bool {
    matches!(
        error,
        HostError::Io(io) if io.kind() == std::io::ErrorKind::ExecutableFileBusy
    )
}

/// 起 provider 进程;对 ETXTBSY 做有限重试(见 `is_executable_busy`)。
async fn start_session(config: ProcessRpcSessionConfig) -> Arc<ProcessRpcSession> {
    const MAX_ATTEMPTS: u32 = 6;
    let mut attempt = 0;
    loop {
        match ProcessRpcSession::start(config.clone()).await {
            Ok(session) => return Arc::new(session),
            Err(error) if is_executable_busy(&error) && attempt + 1 < MAX_ATTEMPTS => {
                attempt += 1;
                tokio::time::sleep(Duration::from_millis(50 * u64::from(attempt))).await;
            }
            Err(error) => panic!("start provider: {error:?}"),
        }
    }
}

/// 构造 resource/open 参数:标准 §4 表单字段 + secret 引用
fn open_params(port: u16) -> ResourceOpenParams {
    ResourceOpenParams {
        resource_type: "middleware".into(),
        config: json!({
            "host": "127.0.0.1",
            "port": port,
            "username": "mqtt-user",
            "client_id": "",
            "keep_alive_secs": 60,
            "use_tls": false,
            "credential_refs": {"password": "secret://self/7:password"},
        }),
        metadata: None,
    }
}

async fn invoke(
    client: &UniversalPluginClient,
    resource_id: &str,
    method: &str,
    params: Value,
) -> Result<Value, extension_protocol::result_ref::ResultRef> {
    let result = client
        .invoke_resource(&ResourceInvokeParams {
            resource_id: resource_id.to_owned(),
            method: method.to_owned(),
            params,
        })
        .await
        .expect("invoke resource rpc");
    match result.result {
        ResultRef::Inline { value } => Ok(value),
        ResultRef::Blob { .. } | ResultRef::EventStream { .. } => Err(result.result),
    }
}

/// 断言 invoke 返回内联 JSON
async fn inline(
    client: &UniversalPluginClient,
    resource_id: &str,
    method: &str,
    params: Value,
) -> Value {
    match invoke(client, resource_id, method, params).await {
        Ok(value) => value,
        Err(result_ref) => panic!("expected inline result, got {result_ref:?}"),
    }
}

/// 轮询直到条件满足(或超时返回最后一次结果)
async fn wait_until(timeout: Duration, interval: Duration, mut cond: impl FnMut() -> bool) -> bool {
    let deadline = tokio::time::Instant::now() + timeout;
    loop {
        if cond() {
            return true;
        }
        if tokio::time::Instant::now() >= deadline {
            return false;
        }
        tokio::time::sleep(interval).await;
    }
}

fn assert_resource_closed(error: HostError) {
    assert!(
        matches!(
            error,
            HostError::Protocol(ref protocol) if protocol.code == error_codes::RESOURCE_CLOSED
        ),
        "expected RESOURCE_CLOSED, got {error:?}"
    );
}

// ---------------------------------------------------------------------------
// 测试用例
// ---------------------------------------------------------------------------

/// 标准 §3 全方法往返:能力位、订阅列表、消息流入缓冲、发送、指标、客户端视图
#[tokio::test]
async fn mqtt5_and_websocket_roundtrip_through_real_provider() {
    for (protocol_version, transport) in [("3.1.1", "ws"), ("5.0", "tcp"), ("5.0", "ws")] {
        let (broker, port) = if transport == "ws" {
            FakeBroker::start_websocket().await
        } else {
            FakeBroker::start(false).await
        };
        let harness = harness(true).await;
        let mut params = open_params(port);
        params.config["protocol_version"] = json!(protocol_version);
        params.config["transport"] = json!(transport);
        params.config["websocket_path"] = json!("/mqtt");
        params.config["clean_session"] = json!(false);
        let opened = harness
            .client
            .open_resource(&params)
            .await
            .unwrap_or_else(|error| panic!("open {protocol_version}/{transport}: {error}"));
        let metadata = opened.metadata.expect("open metadata");
        assert_eq!(protocol_version, metadata["mqtt_version"]);
        assert_eq!(transport, metadata["transport"]);
        assert!(
            broker.wait_subscriptions(1).await,
            "{protocol_version}/{transport} 自动订阅失败"
        );

        inline(
            &harness.client,
            &opened.resource_id,
            "middleware/message/send",
            json!({"topic": "matrix/test", "body": [1, 2, 3], "properties": [["qos", "1"]]}),
        )
        .await;
        let query = json!({"ByTimeWindow": {
            "topic": "#", "begin_unix_ms": 0, "end_unix_ms": i64::MAX,
            "page": 1, "page_size": 10,
        }});
        let mut received = false;
        for _ in 0..100 {
            broker.push("matrix/test", b"broker push");
            tokio::time::sleep(Duration::from_millis(20)).await;
            let page = inline(
                &harness.client,
                &opened.resource_id,
                "middleware/message/query",
                query.clone(),
            )
            .await;
            if !page["messages"].as_array().is_none_or(Vec::is_empty) {
                received = true;
                break;
            }
        }
        assert!(
            received,
            "{protocol_version}/{transport} 未收到 broker 推送"
        );
        assert!(
            wait_until(Duration::from_secs(5), Duration::from_millis(25), || {
                broker.with_state(|state| {
                    state.publishes.iter().any(|publish| {
                        publish.topic == "matrix/test" && publish.payload == [1, 2, 3]
                    })
                })
            })
            .await
        );
        let state = (*broker.state.lock().expect("broker state lock")).clone();
        assert_eq!(1, state.connects.len());
        assert_eq!(
            if protocol_version == "5.0" { 5 } else { 4 },
            state.connects[0].protocol_level
        );
        let expected_expiry = (protocol_version == "5.0").then_some(u32::MAX);
        assert_eq!(expected_expiry, state.connects[0].session_expiry);
        assert!(
            state
                .publishes
                .iter()
                .any(|publish| publish.topic == "matrix/test" && publish.payload == [1, 2, 3])
        );
        drop(state);
        harness
            .client
            .close_resource(&ResourceCloseParams {
                resource_id: opened.resource_id,
            })
            .await
            .expect("close resource");
        harness.session.shutdown().await;
    }
}

#[tokio::test]
async fn provider_roundtrips_standard_methods_against_fake_broker() {
    let (broker, port) = FakeBroker::start(false).await;
    let harness = harness(true).await;
    let opened = harness
        .client
        .open_resource(&open_params(port))
        .await
        .expect("open resource");

    // 资源 ID 前缀稳定、每次打开唯一
    assert!(opened.resource_id.starts_with("mqtt-resource-"),);
    // open 响应的能力列表 = 标准 §3 方法表
    let expected_methods = [
        "middleware/capabilities",
        "middleware/metrics",
        "middleware/cluster/overview",
        "middleware/topic/list",
        "middleware/topic/detail",
        "middleware/topic/create",
        "middleware/topic/update",
        "middleware/topic/delete",
        "middleware/group/list",
        "middleware/group/detail",
        "middleware/group/clients",
        "middleware/message/query",
        "middleware/message/send",
        "middleware/message/stream",
    ];
    assert_eq!(
        expected_methods.to_vec(),
        opened.capabilities,
        "open capabilities 应与标准 §3 方法表一致"
    );
    let metadata = opened.metadata.expect("open metadata");
    assert_eq!(1, metadata["standard_version"]);
    assert_eq!("rumqttc", metadata["client"]);
    assert_eq!("#", metadata["auto_subscribe"]);

    // 自动订阅 `#` 到达 broker
    assert!(
        broker.wait_subscriptions(1).await,
        "自动订阅 `#` 应在 open 后到达 broker"
    );

    let resource_id = opened.resource_id.clone();

    // capabilities:能力位如实
    let capabilities = inline(
        &harness.client,
        &resource_id,
        "middleware/capabilities",
        json!({}),
    )
    .await;
    assert_eq!(1, capabilities["standard_version"]);
    let caps = &capabilities["capabilities"];
    assert_eq!(true, caps["topics"]);
    assert_eq!(true, caps["topic_write"]);
    assert_eq!(false, caps["groups"]);
    assert_eq!(true, caps["clients"]);
    assert_eq!(true, caps["message_query"]);
    assert_eq!(true, caps["send_message"]);
    assert_eq!(true, caps["metrics"]);
    assert_eq!(false, caps["cluster_overview"]);
    assert_eq!(true, caps["message_stream"]);

    // topic/list = 订阅列表(queue_count=QoS)。
    // `#` 来自连接配置的 auto_subscribe,必须被标记成 AUTO_SUBSCRIPTION:
    // UI 据此禁止"取消订阅",否则用户一点就把全局收流关了。
    let topics = inline(
        &harness.client,
        &resource_id,
        "middleware/topic/list",
        json!({}),
    )
    .await;
    assert_eq!("#", topics["topics"][0]["name"]);
    assert_eq!("AUTO_SUBSCRIPTION", topics["topics"][0]["topic_type"]);
    assert_eq!(1, topics["topics"][0]["queue_count"]);
    assert!(
        topics["topics"][0]["description"].is_string(),
        "自动订阅应带可读说明: {topics}"
    );
    // 自动订阅不能被取消(它是连接级配置的产物)
    let delete_auto = harness
        .client
        .invoke_resource(&ResourceInvokeParams {
            resource_id: resource_id.clone(),
            method: "middleware/topic/delete".to_owned(),
            params: json!({"topic": "#"}),
        })
        .await
        .expect_err("取消自动订阅应被拒绝");
    let HostError::Protocol(protocol) = delete_auto else {
        panic!("取消自动订阅应返回协议错误");
    };
    assert_eq!(error_codes::INVALID_PARAMS, protocol.code);
    assert!(
        protocol.message.starts_with("配置错误:"),
        "取消自动订阅的错误文本应说明原因: {}",
        protocol.message
    );

    // topic/detail:MQTT 无队列位点,返回空统计
    let detail = inline(
        &harness.client,
        &resource_id,
        "middleware/topic/detail",
        json!({"topic": "#"}),
    )
    .await;
    assert_eq!("#", detail["topic"]);
    assert_eq!(0, detail["stats"].as_array().map(Vec::len).unwrap_or(0));

    // broker 推送消息 -> 环形缓冲 -> message/query
    broker.push("sensors/room-1", b"hello mqtt");
    let query = json!({
        "ByTimeWindow": {
            "topic": "#",
            "begin_unix_ms": 0,
            "end_unix_ms": i64::MAX,
            "page": 1,
            "page_size": 10,
        }
    });
    let mut page = Value::Null;
    for _ in 0..100 {
        page = inline(
            &harness.client,
            &resource_id,
            "middleware/message/query",
            query.clone(),
        )
        .await;
        if page["total"].as_u64().unwrap_or(0) >= 1 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert_eq!(1, page["total"], "推送的消息应进入查询结果: {page}");
    assert_eq!("sensors/room-1", page["messages"][0]["topic"]);
    assert_eq!("hello mqtt", page["messages"][0]["body_text"]);
    // 列表页**不带**原始字节(只带 preview + payload_size):一页最多 200 条,
    // 每条都塞 payload 的响应帧会撑爆宿主帧上限。字节走 ById 详情。
    assert!(
        page["messages"][0]["body"].is_null(),
        "列表页不应内联完整消息体: {page}"
    );
    assert_eq!("payload_size", page["messages"][0]["properties"][4][0]);
    assert_eq!("10", page["messages"][0]["properties"][4][1]);

    // ByKey 尽力匹配(payload 文本包含,大小写不敏感)
    let by_key = inline(
        &harness.client,
        &resource_id,
        "middleware/message/query",
        json!({"ByKey": {"topic": "#", "key": "HELLO"}}),
    )
    .await;
    assert_eq!(1, by_key["total"]);

    // ById 命中合成 ID,并且**带完整字节**(详情路径按需取,单条一帧)
    let message_id = page["messages"][0]["message_id"].as_str().unwrap();
    let by_id = inline(
        &harness.client,
        &resource_id,
        "middleware/message/query",
        json!({"ById": {"topic": "sensors/room-1", "message_id": message_id}}),
    )
    .await;
    assert_eq!(1, by_id["total"]);
    assert_eq!(
        vec![104, 101, 108, 108, 111, 32, 109, 113, 116, 116],
        by_id["messages"][0]["body"]
            .as_array()
            .expect("ById 详情应带字节数组")
            .iter()
            .map(|byte| byte.as_u64().expect("字节值"))
            .collect::<Vec<_>>()
    );

    // message/send = publish(properties 指定 qos=1)
    let send = inline(
        &harness.client,
        &resource_id,
        "middleware/message/send",
        json!({
            "topic": "cmd/lamp",
            "body": [111, 110],
            "properties": [["qos", "1"]],
        }),
    )
    .await;
    assert_eq!("OK", send["status"]);
    assert!(send["message_id"].as_str().unwrap().starts_with("mqtt-"));
    assert!(
        wait_until(Duration::from_secs(5), Duration::from_millis(25), || {
            broker.with_state(|state| {
                state
                    .publishes
                    .iter()
                    .any(|publish| publish.topic == "cmd/lamp" && publish.payload == b"on")
            })
        })
        .await,
        "发送的消息应到达 broker"
    );

    // metrics:topic_count=订阅数,connection_count=1,今日消息 >= 1
    let metrics = inline(
        &harness.client,
        &resource_id,
        "middleware/metrics",
        json!({}),
    )
    .await;
    let metrics = &metrics["metrics"];
    assert_eq!(1, metrics["topic_count"]);
    assert_eq!(1, metrics["connection_count"]);
    assert!(metrics["message_count_today"].as_u64().unwrap_or(0) >= 1);

    // group/clients:本地连接自身
    let clients = inline(
        &harness.client,
        &resource_id,
        "middleware/group/clients",
        json!({"group": "local"}),
    )
    .await;
    let client = &clients["clients"][0];
    assert!(
        client["client_id"]
            .as_str()
            .expect("client_id")
            .starts_with("navop-mqtt-")
    );
    assert_eq!("RUST", client["language"]);
    assert_eq!(json!(["#"]), client["subscriptions"]);

    // CONNECT 携带 username 与解析后的 secret 密码(reverse Host API 生效),
    // client_id 为 provider 生成的 `navop-mqtt-<随机后缀>`
    broker.with_state(|state| {
        let connect = state.connects.first().expect("应有连接记录");
        assert!(connect.client_id.starts_with("navop-mqtt-"));
        assert_eq!("mqtt-user", connect.username.as_deref().unwrap_or_default());
        assert_eq!("mqtt-pass", connect.password.as_deref().unwrap_or_default());
    });

    // 新增订阅(标准 §3 topic/create = MQTT 订阅):broker 应收到 SUBSCRIBE,
    // 本地订阅列表与新 topic/list 都要反映 `sensors/+`
    inline(
        &harness.client,
        &resource_id,
        "middleware/topic/create",
        json!({"topic": "sensors/+", "queue_count": 2}),
    )
    .await;
    assert!(
        wait_until(Duration::from_secs(5), Duration::from_millis(25), || {
            broker.with_state(|state| state.subscriptions.iter().any(|f| f == "sensors/+"))
        })
        .await,
        "broker 应记录新增的订阅"
    );
    let topics_after = inline(
        &harness.client,
        &resource_id,
        "middleware/topic/list",
        json!({}),
    )
    .await;
    assert!(
        topics_after["topics"]
            .as_array()
            .expect("topics array")
            .iter()
            .any(|topic| topic["name"] == "sensors/+"),
        "topic/list 应包含新订阅: {topics_after}"
    );

    // 取消订阅(标准 §3 topic/delete = 取消订阅):本地订阅列表移出过滤器
    inline(
        &harness.client,
        &resource_id,
        "middleware/topic/delete",
        json!({"topic": "sensors/+"}),
    )
    .await;
    let topics_removed = inline(
        &harness.client,
        &resource_id,
        "middleware/topic/list",
        json!({}),
    )
    .await;
    assert!(
        !topics_removed["topics"]
            .as_array()
            .expect("topics array")
            .iter()
            .any(|topic| topic["name"] == "sensors/+"),
        "topic/list 应移除已取消的订阅: {topics_removed}"
    );

    // ping/close 生命周期
    harness
        .client
        .ping_resource(&ResourcePingParams {
            resource_id: resource_id.clone(),
        })
        .await
        .expect("ping");
    harness
        .client
        .close_resource(&ResourceCloseParams {
            resource_id: resource_id.clone(),
        })
        .await
        .expect("close");
    let closed = harness
        .client
        .ping_resource(&ResourcePingParams { resource_id })
        .await
        .expect_err("closed resource");
    assert_resource_closed(closed);
    harness.session.shutdown().await;
    drop(harness.root);
}

/// 能力位为 false 的方法兜底返回 `不支持的操作:` 协议错误
#[tokio::test]
async fn unsupported_capabilities_return_standard_errors() {
    let (_broker, port) = FakeBroker::start(false).await;
    let harness = harness(true).await;
    let opened = harness
        .client
        .open_resource(&open_params(port))
        .await
        .expect("open resource");
    let resource_id = opened.resource_id.clone();

    for (method, params) in [
        ("middleware/cluster/overview", json!({})),
        ("middleware/group/list", json!({})),
        ("middleware/group/detail", json!({"group": "g1"})),
    ] {
        let error = harness
            .client
            .invoke_resource(&ResourceInvokeParams {
                resource_id: resource_id.clone(),
                method: method.to_owned(),
                params,
            })
            .await
            .expect_err("不支持的操作应返回协议错误");
        let HostError::Protocol(protocol) = error else {
            panic!("应返回协议错误: {method}");
        };
        assert_eq!(
            error_codes::METHOD_NOT_FOUND,
            protocol.code,
            "方法 {method} 的错误码"
        );
        assert!(
            protocol.message.starts_with("不支持的操作:"),
            "方法 {method} 的错误文本应带标准前缀: {}",
            protocol.message
        );
    }

    // 未知方法同样返回 METHOD_NOT_FOUND
    let error = harness
        .client
        .invoke_resource(&ResourceInvokeParams {
            resource_id: resource_id.clone(),
            method: "middleware/bogus".into(),
            params: json!({}),
        })
        .await
        .expect_err("未知方法应返回协议错误");
    let HostError::Protocol(protocol) = error else {
        panic!("应返回协议错误");
    };
    assert_eq!(error_codes::METHOD_NOT_FOUND, protocol.code);

    harness
        .client
        .close_resource(&ResourceCloseParams { resource_id })
        .await
        .expect("close");
    harness.session.shutdown().await;
}

/// open 即连接测试:broker 拒绝凭据时立即失败(认证错误)
#[tokio::test]
async fn open_fails_when_broker_rejects_credentials() {
    let (broker, port) = FakeBroker::start(true).await;
    let harness = harness(true).await;
    let error = harness
        .client
        .open_resource(&open_params(port))
        .await
        .expect_err("broker 拒绝凭据时 open 应失败");
    let HostError::Protocol(protocol) = error else {
        panic!("应返回协议错误: {error:?}");
    };
    assert_eq!(error_codes::AUTH_FAILED, protocol.code);
    assert!(
        protocol.message.starts_with("认证错误:"),
        "错误文本应带认证前缀: {}",
        protocol.message
    );
    // broker 侧记录到了这次被拒的 CONNECT
    assert_eq!(1, broker.with_state(|state| state.connects.len()));
    harness.session.shutdown().await;
}

/// secret 权限在 provider 建连之前被宿主拒绝(broker 不应看到任何 CONNECT)
#[tokio::test]
async fn secret_permission_is_enforced_before_broker_connect() {
    let (broker, port) = FakeBroker::start(false).await;
    let harness = harness(false).await;
    let error = harness
        .client
        .open_resource(&open_params(port))
        .await
        .expect_err("secret 被拒时 open 应失败");
    let HostError::Protocol(protocol) = error else {
        panic!("应返回协议错误: {error:?}");
    };
    assert_eq!(error_codes::PERMISSION_DENIED, protocol.code);
    assert!(
        broker.with_state(|state| state.connects.is_empty()),
        "secret 解析失败不应触发 MQTT 连接"
    );
    harness.session.shutdown().await;
}

/// 多资源隔离:关闭一个资源不影响其他资源
#[tokio::test]
async fn multiple_resources_remain_isolated_when_one_closes() {
    let (broker, port) = FakeBroker::start(false).await;
    let harness = harness(true).await;
    let first = harness
        .client
        .open_resource(&open_params(port))
        .await
        .expect("open first");
    let second = harness
        .client
        .open_resource(&open_params(port))
        .await
        .expect("open second");
    assert_ne!(first.resource_id, second.resource_id);

    // 两个连接各自完成自动订阅
    assert!(broker.wait_subscriptions(2).await, "两个连接都应订阅 `#`");

    harness
        .client
        .close_resource(&ResourceCloseParams {
            resource_id: first.resource_id.clone(),
        })
        .await
        .expect("close first");

    let ping = harness
        .client
        .ping_resource(&ResourcePingParams {
            resource_id: first.resource_id.clone(),
        })
        .await
        .expect_err("first closed");
    assert_resource_closed(ping);
    let invoke_error = harness
        .client
        .invoke_resource(&ResourceInvokeParams {
            resource_id: first.resource_id,
            method: "middleware/topic/list".into(),
            params: json!({}),
        })
        .await
        .expect_err("first closed cannot invoke");
    assert_resource_closed(invoke_error);

    // second 仍可正常工作
    let topics = inline(
        &harness.client,
        &second.resource_id,
        "middleware/topic/list",
        json!({}),
    )
    .await;
    assert_eq!("#", topics["topics"][0]["name"]);

    harness
        .client
        .close_resource(&ResourceCloseParams {
            resource_id: second.resource_id,
        })
        .await
        .expect("close second");
    harness.session.shutdown().await;
}

/// 标准 §5.2 实时消息事件流:open → 长轮询 read 拿到推送消息 → close 后读到 closed,
/// 并核对未实现的 kind 报错与「多连接无法定位消息源」的可操作错误。
#[tokio::test]
async fn realtime_message_stream_delivers_pushed_messages() {
    let (broker, port) = FakeBroker::start(false).await;
    let harness = harness(true).await;
    let opened = harness
        .client
        .open_resource(&open_params(port))
        .await
        .expect("open resource");
    let resource_id = opened.resource_id.clone();

    // open 元数据把事件 kind 告知 UI(标准 §5.2:UI 用它调用 navop.event.open)
    assert_eq!(
        "mqtt/message/events",
        opened
            .metadata
            .as_ref()
            .and_then(|metadata| metadata["message_stream_kind"].as_str())
            .expect("metadata.message_stream_kind")
    );

    // 能力位声明实时消息流
    let capabilities = inline(
        &harness.client,
        &resource_id,
        "middleware/capabilities",
        json!({}),
    )
    .await;
    assert_eq!(true, capabilities["capabilities"]["message_stream"]);

    assert!(broker.wait_subscriptions(1).await, "连接应订阅 `#`");

    // 未实现的 kind 报 METHOD_NOT_FOUND(不是静默打开一个空流)
    let unknown = harness
        .client
        .open_event_stream(&EventOpenParams {
            conn_id: None,
            kind: "mqtt/unknown".into(),
            capacity: None,
        })
        .await
        .expect_err("unknown kind");
    assert!(
        matches!(unknown, HostError::Protocol(ref protocol) if protocol.code == error_codes::METHOD_NOT_FOUND),
        "实际: {unknown:?}"
    );

    let stream = harness
        .client
        .open_event_stream(&EventOpenParams {
            conn_id: None,
            kind: "mqtt/message/events".into(),
            capacity: None,
        })
        .await
        .expect("open event stream");
    assert!(stream.stream_id.starts_with("mqtt-stream-"));

    // 尚无消息时:read 立即返回空批且未关闭(长轮询由 UI 反复调用)
    let empty = harness
        .client
        .read_event_stream(&EventReadParams {
            stream_id: stream.stream_id.clone(),
            max_events: None,
            wait_ms: Some(0),
        })
        .await
        .expect("read empty");
    assert!(empty.events.is_empty());
    assert!(!empty.closed);
    assert_eq!(0, empty.dropped_count);

    // broker 推送两条 -> 事件流应收到(带 wait_ms 的长轮询)
    broker.push("sensors/room-1", b"first");
    broker.push("sensors/room-2", b"second");
    let mut events = Vec::new();
    for _ in 0..40 {
        let batch = harness
            .client
            .read_event_stream(&EventReadParams {
                stream_id: stream.stream_id.clone(),
                max_events: Some(8),
                wait_ms: Some(250),
            })
            .await
            .expect("read events");
        assert!(!batch.closed, "流不应被关闭");
        events.extend(batch.events);
        if events.len() >= 2 {
            break;
        }
    }
    assert_eq!(2, events.len(), "应收到两条推送消息: {events:?}");

    let first = &events[0];
    assert_eq!("mqtt-live-0", first["message_id"]);
    assert_eq!("sensors/room-1", first["topic"]);
    assert_eq!("first", first["body_text"]);
    let properties = first["properties"].as_array().expect("properties");
    assert!(properties.contains(&json!(["qos", "QoS 0"])));
    assert!(properties.contains(&json!(["retain", "false"])));
    let second = &events[1];
    assert_eq!("mqtt-live-1", second["message_id"]);
    assert_eq!("sensors/room-2", second["topic"]);

    // 关闭后 read 以 closed 表达(UI 据此停止轮询);close 幂等
    harness
        .client
        .close_event_stream(&EventCloseParams {
            stream_id: stream.stream_id.clone(),
        })
        .await
        .expect("close event stream");
    let after_close = harness
        .client
        .read_event_stream(&EventReadParams {
            stream_id: stream.stream_id.clone(),
            max_events: None,
            wait_ms: Some(0),
        })
        .await
        .expect("read after close");
    assert!(after_close.closed);
    assert!(after_close.events.is_empty());
    harness
        .client
        .close_event_stream(&EventCloseParams {
            stream_id: stream.stream_id,
        })
        .await
        .expect("close is idempotent");

    // 多连接时无法定位消息源:报 RESOURCE_BUSY(可操作),而不是随机绑一个连接
    let second_resource = harness
        .client
        .open_resource(&open_params(port))
        .await
        .expect("open second resource");
    let ambiguous = harness
        .client
        .open_event_stream(&EventOpenParams {
            conn_id: None,
            kind: "mqtt/message/events".into(),
            capacity: None,
        })
        .await
        .expect_err("ambiguous resource");
    assert!(
        matches!(ambiguous, HostError::Protocol(ref protocol) if protocol.code == error_codes::RESOURCE_BUSY),
        "实际: {ambiguous:?}"
    );

    // 关掉多余连接后又能打开(错误是可恢复的)
    harness
        .client
        .close_resource(&ResourceCloseParams {
            resource_id: second_resource.resource_id,
        })
        .await
        .expect("close second resource");
    let reopened = harness
        .client
        .open_event_stream(&EventOpenParams {
            conn_id: None,
            kind: "mqtt/message/events".into(),
            capacity: None,
        })
        .await
        .expect("reopen after ambiguity resolved");
    harness
        .client
        .close_event_stream(&EventCloseParams {
            stream_id: reopened.stream_id,
        })
        .await
        .expect("close reopened stream");

    harness
        .client
        .close_resource(&ResourceCloseParams { resource_id })
        .await
        .expect("close resource");
    harness.session.shutdown().await;
}

/// 标准 §5.2:`middleware/message/stream` 经 `resource/invoke` 返回**事件流引用**,
/// 供原生工作台的 `events` 模板页声明式订阅(页面 load 操作必须返回事件流)。
/// 这里核对:引用类型是 EventStream(而不是内联 JSON/blob)、stream_id 前缀稳定、
/// 读到推送消息、并且与 `event/open` 打开的是同一套流表(close 后不可再读)。
#[tokio::test]
async fn message_stream_invoke_returns_event_stream_ref() {
    let (broker, port) = FakeBroker::start(false).await;
    let harness = harness(true).await;
    let opened = harness
        .client
        .open_resource(&open_params(port))
        .await
        .expect("open resource");
    let resource_id = opened.resource_id.clone();
    assert!(broker.wait_subscriptions(1).await, "连接应订阅 `#`");

    // 能力表里必须声明该方法:工作台的 `requires` 校验按它放行 events 页
    assert!(
        opened
            .capabilities
            .contains(&"middleware/message/stream".to_string()),
        "open 能力应包含 middleware/message/stream: {:?}",
        opened.capabilities
    );

    let result = harness
        .client
        .invoke_resource(&ResourceInvokeParams {
            resource_id: resource_id.clone(),
            method: "middleware/message/stream".to_owned(),
            params: json!({}),
        })
        .await
        .expect("invoke message stream");
    let stream_id = match result.result {
        ResultRef::EventStream { id } => id,
        other => panic!("期望事件流引用,实际 {other:?}"),
    };
    assert!(stream_id.starts_with("mqtt-stream-"), "实际: {stream_id}");

    // 通过 invoke 拿到的流与 event/* 打开的是同一套流:同样能读推送
    broker.push("sensors/invoke", b"payload");
    let mut events = Vec::new();
    for _ in 0..40 {
        let batch = harness
            .client
            .read_event_stream(&EventReadParams {
                stream_id: stream_id.clone(),
                max_events: Some(8),
                wait_ms: Some(250),
            })
            .await
            .expect("read events");
        events.extend(batch.events);
        if !events.is_empty() {
            break;
        }
    }
    assert_eq!(1, events.len(), "应收到一条推送: {events:?}");
    assert_eq!("sensors/invoke", events[0]["topic"]);
    assert_eq!("payload", events[0]["body_text"]);

    // 关闭后读为 closed(页面切走后宿主 close,provider 侧流被回收)
    harness
        .client
        .close_event_stream(&EventCloseParams {
            stream_id: stream_id.clone(),
        })
        .await
        .expect("close event stream");
    let after_close = harness
        .client
        .read_event_stream(&EventReadParams {
            stream_id,
            max_events: None,
            wait_ms: Some(0),
        })
        .await
        .expect("read after close");
    assert!(after_close.closed);

    harness
        .client
        .close_resource(&ResourceCloseParams { resource_id })
        .await
        .expect("close resource");
    harness.session.shutdown().await;
}

/// 订阅在 provider 进程被替换后必须恢复。
///
/// 这是「左边订阅/消息点几下就空了、topic 也没了」那类症状的正面回归:provider
/// 进程被宿主重启后,只要宿主 KV 还在,手工订阅就要自动回来,而不是只剩
/// `auto_subscribe` 的那一条。
#[tokio::test]
async fn subscriptions_survive_provider_restart() {
    let (broker, port) = FakeBroker::start(false).await;
    // 同一个 KV 跨两个 provider 进程 = "宿主存储没变"
    let kv: Arc<Mutex<std::collections::HashMap<String, Value>>> =
        Arc::new(Mutex::new(Default::default()));

    // --- 第一个进程:建立一个手工订阅 ---
    let first = harness_with_kv(true, Arc::clone(&kv)).await;
    let opened = first
        .client
        .open_resource(&open_params(port))
        .await
        .expect("open resource");
    let resource_id = opened.resource_id.clone();
    let metadata = opened.metadata.clone().expect("open metadata");
    assert_eq!(
        "host", metadata["persistence"],
        "宿主实现了 KV 时应报告已启用持久化: {metadata}"
    );
    assert_eq!(0, metadata["restored_subscriptions"]);
    let first_client_id = broker.with_state(|state| {
        state
            .connects
            .last()
            .expect("first connect")
            .client_id
            .clone()
    });

    inline(
        &first.client,
        &resource_id,
        "middleware/topic/create",
        json!({"topic": "sensors/+", "queue_count": 1}),
    )
    .await;
    assert!(
        wait_until(Duration::from_secs(5), Duration::from_millis(25), || {
            broker.with_state(|state| state.subscriptions.iter().any(|f| f == "sensors/+"))
        })
        .await,
        "broker 应记录新增订阅"
    );
    first.session.shutdown().await;

    // --- 第二个进程:同一宿主 KV,订阅应自动回来 ---
    let second = harness_with_kv(true, Arc::clone(&kv)).await;
    let reopened = second
        .client
        .open_resource(&open_params(port))
        .await
        .expect("reopen resource");
    let metadata = reopened.metadata.clone().expect("reopen metadata");
    assert_eq!(
        1, metadata["restored_subscriptions"],
        "重启后应恢复 1 条手工订阅: {metadata}"
    );
    assert_eq!(
        first_client_id, metadata["client_id"],
        "用户没填 client_id 时应沿用上次的身份"
    );

    let topics = inline(
        &second.client,
        &reopened.resource_id,
        "middleware/topic/list",
        json!({}),
    )
    .await;
    let names: Vec<&str> = topics["topics"]
        .as_array()
        .expect("topics 数组")
        .iter()
        .filter_map(|topic| topic["name"].as_str())
        .collect();
    assert!(names.contains(&"sensors/+"), "订阅应恢复: {topics}");
    assert!(names.contains(&"#"), "自动订阅仍在: {topics}");
    // 恢复的订阅必须真的重新 SUBSCRIBE 到 broker(ConnAck 时统一下发)
    assert!(
        wait_until(Duration::from_secs(5), Duration::from_millis(25), || {
            broker.with_state(|state| {
                state
                    .subscriptions
                    .iter()
                    .filter(|f| f.as_str() == "sensors/+")
                    .count()
                    >= 2
            })
        })
        .await,
        "重启后的进程应重新订阅恢复的过滤器"
    );

    // 恢复的订阅是用户订阅,不是自动订阅:可以正常取消
    inline(
        &second.client,
        &reopened.resource_id,
        "middleware/topic/delete",
        json!({"topic": "sensors/+"}),
    )
    .await;
    let after_delete = inline(
        &second.client,
        &reopened.resource_id,
        "middleware/topic/list",
        json!({}),
    )
    .await;
    let names: Vec<&str> = after_delete["topics"]
        .as_array()
        .expect("topics 数组")
        .iter()
        .filter_map(|topic| topic["name"].as_str())
        .collect();
    assert!(
        names.contains(&"#") && !names.contains(&"sensors/+"),
        "取消后只剩自动订阅: {after_delete}"
    );

    second.session.shutdown().await;
}
