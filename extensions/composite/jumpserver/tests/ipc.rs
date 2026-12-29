use std::{fs, io::Write, net::Ipv4Addr, path::Path, sync::Arc, time::Duration};

use extension_host::{
    HostApiHandler, HostApiProvider, HostError, HostResult, NegotiationConfig, ProcessRpcSession,
    ProcessRpcSessionConfig, SpawnConfig, UniversalPluginClient,
};
use extension_protocol::{
    error::{ProtocolError, error_codes},
    host,
    resource::{ResourceCloseParams, ResourceInvokeParams, ResourceOpenParams},
    result_ref::ResultRef,
};
use serde_json::{Value, json};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
};

const ASSET_ID: &str = "11111111-1111-4111-8111-111111111111";
const SECRET_REF: &str = "secret://self/42:auth.password";

struct TestHostApi;

#[async_trait::async_trait]
impl HostApiProvider for TestHostApi {
    async fn request_credential(
        &self,
        _params: host::RequestCredentialParams,
    ) -> HostResult<host::RequestCredentialResult> {
        Err(HostError::NotImplemented(
            "interactive credentials are not used".into(),
        ))
    }

    async fn resolve_secret(
        &self,
        params: host::ResolveSecretParams,
    ) -> HostResult<host::ResolveSecretResult> {
        if params.secret_ref.secret_ref != SECRET_REF {
            return Err(HostError::protocol(ProtocolError::new(
                error_codes::PERMISSION_DENIED,
                "secret is outside the current service",
            )));
        }
        Ok(host::ResolveSecretResult {
            value: b"fixture-password".to_vec(),
        })
    }

    async fn notify(&self, _params: host::NotifyParams) -> HostResult<host::NotifyResult> {
        Err(HostError::NotImplemented(
            "notifications are not used".into(),
        ))
    }

    async fn storage_get(
        &self,
        _params: host::StorageGetParams,
    ) -> HostResult<host::StorageGetResult> {
        Err(HostError::NotImplemented("storage is not used".into()))
    }

    async fn storage_set(&self, _params: host::StorageSetParams) -> HostResult<()> {
        Err(HostError::NotImplemented("storage is not used".into()))
    }

    async fn log(&self, _params: host::LogParams) -> HostResult<()> {
        Ok(())
    }
}

struct RecordedRequest {
    target: String,
    authorization: Option<String>,
    cookie: Option<String>,
}

struct Harness {
    client: UniversalPluginClient,
    session: Arc<ProcessRpcSession>,
    _root: tempfile::TempDir,
    port: u16,
    records: Arc<std::sync::Mutex<Vec<RecordedRequest>>>,
}

async fn harness() -> Harness {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
        .await
        .expect("bind fixture");
    let port = listener.local_addr().expect("fixture address").port();
    let records = spawn_http_fixture(listener).await;
    let root = tempfile::tempdir().expect("temp root");
    let bin_dir = root.path().join("bin");
    fs::create_dir_all(&bin_dir).expect("create bin dir");
    let executable = bin_dir.join("jumpserver-provider");
    copy_executable(
        Path::new(env!("CARGO_BIN_EXE_jumpserver-provider")),
        &executable,
    );
    let spawn = SpawnConfig::new(executable)
        .with_program_root(root.path())
        .with_ready_timeout(Duration::from_secs(5));
    let negotiation =
        NegotiationConfig::new("0.61.0", "jumpserver-ipc-test").offer_api("extension", "1.0");
    let config = ProcessRpcSessionConfig::new(spawn, negotiation)
        .with_request_timeout(Duration::from_secs(10))
        .with_host_api(Arc::new(HostApiHandler::new(Arc::new(TestHostApi))));
    let session = Arc::new(
        ProcessRpcSession::start(config)
            .await
            .expect("start provider"),
    );
    let client = UniversalPluginClient::new(Arc::clone(&session));
    Harness {
        client,
        session,
        _root: root,
        port,
        records,
    }
}

fn copy_executable(source: &Path, destination: &Path) {
    let bytes = fs::read(source).expect("read provider");
    let mut file = fs::File::create(destination).expect("create provider copy");
    file.write_all(&bytes).expect("write provider copy");
    file.sync_all().expect("sync provider copy");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mut permissions = fs::metadata(destination)
            .expect("provider metadata")
            .permissions();
        permissions.set_mode(0o755);
        fs::set_permissions(destination, permissions).expect("provider permissions");
    }
}

fn open_params(port: u16, username: &str) -> ResourceOpenParams {
    ResourceOpenParams {
        resource_type: "jumpserver".into(),
        config: json!({
            "url": format!("http://127.0.0.1:{port}"),
            "auth": {"username": username},
            "ssh_host": "koko.example.com",
            "credential_refs": {"auth.password": SECRET_REF}
        }),
        metadata: None,
    }
}

async fn invoke(
    client: &UniversalPluginClient,
    resource_id: &str,
    method: &str,
    params: Value,
) -> Value {
    let result = client
        .invoke_resource(&ResourceInvokeParams {
            resource_id: resource_id.to_string(),
            method: method.to_string(),
            params,
        })
        .await
        .expect("resource invocation");
    let ResultRef::Inline { value } = result.result else {
        panic!("JumpServer RPC must return inline values")
    };
    value
}

#[tokio::test]
async fn mfa_assets_drafts_and_resource_close_work_over_ipc() {
    let harness = harness().await;
    let opened = harness
        .client
        .open_resource(&open_params(harness.port, "alice"))
        .await
        .expect("MFA resource opens");
    assert_eq!(
        opened
            .metadata
            .as_ref()
            .and_then(|value| value.get("authStatus"))
            .and_then(Value::as_str),
        Some("mfa_required")
    );
    let info = invoke(
        &harness.client,
        &opened.resource_id,
        "jumpserver/session/info",
        json!({}),
    )
    .await;
    assert_eq!(info["authStatus"], "mfa_required");

    let wrong = harness
        .client
        .invoke_resource(&ResourceInvokeParams {
            resource_id: opened.resource_id.clone(),
            method: "jumpserver/auth/mfa".into(),
            params: json!({"type":"otp","code":"000000"}),
        })
        .await
        .expect_err("wrong OTP fails");
    assert!(
        matches!(wrong, HostError::Protocol(ref error) if error.message.contains("MFA_FAILED"))
    );
    let ready = invoke(
        &harness.client,
        &opened.resource_id,
        "jumpserver/auth/mfa",
        json!({"type":"otp","code":"016675"}),
    )
    .await;
    assert_eq!(ready["authStatus"], "ready");
    let info = invoke(
        &harness.client,
        &opened.resource_id,
        "jumpserver/session/info",
        json!({}),
    )
    .await;
    assert_eq!(info["organizations"][0]["name"], "Production");

    let listed = invoke(
        &harness.client,
        &opened.resource_id,
        "jumpserver/assets/list",
        json!({"offset":0,"limit":1,"search":"web"}),
    )
    .await;
    assert_eq!(listed["total"], 2);
    assert_eq!(listed["nextOffset"], 1);
    assert_eq!(listed["items"][0]["name"], "web-01");
    let detail = invoke(
        &harness.client,
        &opened.resource_id,
        "jumpserver/assets/detail",
        json!({"assetId":ASSET_ID}),
    )
    .await;
    assert_eq!(detail["sshPorts"], json!([22]));
    assert_eq!(detail["accounts"].as_array().map(Vec::len), Some(3));
    assert!(
        detail["accounts"]
            .as_array()
            .unwrap()
            .iter()
            .all(|account| account["username"] != "expired")
    );

    let draft = invoke(
        &harness.client,
        &opened.resource_id,
        "jumpserver/assets/connection-draft",
        json!({"assetId":ASSET_ID,"accountId":"account-root","workspaceId":7}),
    )
    .await;
    assert_eq!(draft["kind"], "ssh_sftp");
    assert_eq!(draft["workspace_id"], 7);
    assert_eq!(draft["sync_enabled"], false);
    assert_eq!(draft["values"]["host"], "koko.example.com");
    assert_eq!(draft["values"]["port"], 2222);
    assert_eq!(draft["values"]["username"], "alice");
    assert_eq!(draft["values"]["password"]["secretRef"], SECRET_REF);
    assert_eq!(draft["values"]["jump_server"]["host"], "koko.example.com");
    assert_eq!(draft["values"]["jump_server"]["port"], 2222);
    assert_eq!(draft["values"]["jump_server"]["username"], "alice");
    assert_eq!(
        draft["values"]["jump_server"]["password"]["secretRef"],
        SECRET_REF
    );
    assert_eq!(draft["values"]["jump_server"]["mode"], "BastionDirect");
    assert_eq!(
        draft["values"]["jump_server"]["bastion"]["user_format"],
        "JumpServer"
    );
    assert_eq!(draft["values"]["jump_server"]["bastion"]["asset"], ASSET_ID);
    assert!(!draft.to_string().contains("fixture-password"));

    let second = harness
        .client
        .open_resource(&open_params(harness.port, "bob"))
        .await
        .expect("second direct login");
    assert_ne!(opened.resource_id, second.resource_id);
    harness
        .client
        .close_resource(&ResourceCloseParams {
            resource_id: opened.resource_id.clone(),
        })
        .await
        .expect("close first");
    harness
        .client
        .close_resource(&ResourceCloseParams {
            resource_id: opened.resource_id.clone(),
        })
        .await
        .expect("close is idempotent");
    let closed = harness
        .client
        .invoke_resource(&ResourceInvokeParams {
            resource_id: opened.resource_id,
            method: "jumpserver/assets/list".into(),
            params: json!({}),
        })
        .await
        .expect_err("closed resource cannot invoke");
    assert!(
        matches!(closed, HostError::Protocol(ref error) if error.code == error_codes::RESOURCE_CLOSED)
    );
    let second_page = invoke(
        &harness.client,
        &second.resource_id,
        "jumpserver/assets/list",
        json!({"offset":1,"limit":1}),
    )
    .await;
    assert_eq!(second_page["items"][0]["address"], "10.0.0.11");

    {
        let records = harness.records.lock().expect("request records");
        assert!(records.iter().any(|request| {
            request.target == "/api/v1/authentication/mfa/verify/"
                && request
                    .cookie
                    .as_deref()
                    .is_some_and(|value| value.contains("jms_sessionid="))
        }));
        assert!(records.iter().any(
            |request| request.target.contains("/perms/users/self/assets/")
                && request.authorization.as_deref() == Some("Bearer fixture-token-bob")
        ));
        assert!(
            records
                .iter()
                .all(|request| !request.target.contains("token="))
        );
    }
    harness.session.shutdown().await;
}

#[tokio::test]
async fn invalid_login_method_and_params_have_stable_errors() {
    let harness = harness().await;
    let login = harness
        .client
        .open_resource(&open_params(harness.port, "bad"))
        .await
        .expect_err("bad credentials");
    assert!(
        matches!(login, HostError::Protocol(ref error) if error.code == error_codes::AUTH_FAILED && !error.message.contains("fixture-password"))
    );

    let opened = harness
        .client
        .open_resource(&open_params(harness.port, "bob"))
        .await
        .expect("open resource");
    let method = harness
        .client
        .invoke_resource(&ResourceInvokeParams {
            resource_id: opened.resource_id.clone(),
            method: "jumpserver/not-a-method".into(),
            params: json!({}),
        })
        .await
        .expect_err("unknown method");
    assert!(
        matches!(method, HostError::Protocol(ref error) if error.code == error_codes::METHOD_NOT_FOUND)
    );
    let params = harness
        .client
        .invoke_resource(&ResourceInvokeParams {
            resource_id: opened.resource_id,
            method: "jumpserver/assets/list".into(),
            params: json!({"limit":0}),
        })
        .await
        .expect_err("invalid limit");
    assert!(
        matches!(params, HostError::Protocol(ref error) if error.code == error_codes::INVALID_PARAMS)
    );
    harness.session.shutdown().await;
}

async fn spawn_http_fixture(listener: TcpListener) -> Arc<std::sync::Mutex<Vec<RecordedRequest>>> {
    let records = Arc::new(std::sync::Mutex::new(Vec::new()));
    let collector = Arc::clone(&records);
    tokio::spawn(async move {
        while let Ok((mut socket, _)) = listener.accept().await {
            let records = Arc::clone(&collector);
            tokio::spawn(async move {
                let Some((request, headers, body)) = read_request(&mut socket).await else {
                    return;
                };
                let target = request
                    .split_whitespace()
                    .nth(1)
                    .unwrap_or_default()
                    .to_string();
                let method = request
                    .split_whitespace()
                    .next()
                    .unwrap_or_default()
                    .to_string();
                let authorization = header(&headers, "authorization");
                let cookie = header(&headers, "cookie");
                let username = body
                    .get("username")
                    .and_then(Value::as_str)
                    .unwrap_or_default();
                let authorized = authorization
                    .as_deref()
                    .is_some_and(|value| value.starts_with("Bearer fixture-token-"))
                    || cookie
                        .as_deref()
                        .is_some_and(|value| value.contains("jms_sessionid=mfa-cookie"));
                let (status, response, set_cookie) = match (method.as_str(), target.as_str()) {
                    ("POST", "/api/v1/authentication/auth/") if username == "bad" => {
                        (401, json!({"error":"invalid_credentials"}), None)
                    }
                    ("POST", "/api/v1/authentication/auth/") if username == "alice" => (
                        200,
                        serde_json::from_str(include_str!("fixtures/mfa-required.json")).unwrap(),
                        Some("jms_sessionid=mfa-cookie; Path=/; HttpOnly"),
                    ),
                    ("POST", "/api/v1/authentication/auth/") => (
                        200,
                        json!({"token":format!("fixture-token-{username}")}),
                        None,
                    ),
                    ("POST", "/api/v1/authentication/mfa/verify/")
                        if cookie
                            .as_deref()
                            .is_none_or(|value| !value.contains("jms_sessionid=mfa-cookie")) =>
                    {
                        (
                            401,
                            json!({"detail":"Authentication credentials were not provided."}),
                            None,
                        )
                    }
                    ("POST", "/api/v1/authentication/mfa/verify/")
                        if body.get("code").and_then(Value::as_str) != Some("016675") =>
                    {
                        (401, json!({"error":"mfa_failed"}), None)
                    }
                    ("POST", "/api/v1/authentication/mfa/verify/") => {
                        (200, json!({"msg":"ok"}), None)
                    }
                    _ if !authorized => (401, json!({"detail":"not authenticated"}), None),
                    ("GET", "/api/v1/users/profile/") => (
                        200,
                        json!({"username":username_or_default(username, &authorization),"name":"Fixture User","current_org":{"id":"org-1","name":"Production"}}),
                        None,
                    ),
                    ("GET", "/api/v1/orgs/orgs/?limit=100&offset=0") => (
                        200,
                        json!({"count":1,"results":[{"id":"org-1","name":"Production"}]}),
                        None,
                    ),
                    ("GET", path) if path.starts_with("/api/v1/perms/users/self/assets/?") => {
                        let page = if path.contains("offset=1") {
                            include_str!("fixtures/assets-page-2.json").to_string()
                        } else {
                            include_str!("fixtures/assets-page-1.json").to_string()
                        };
                        (200, serde_json::from_str(&page).unwrap(), None)
                    }
                    ("GET", path)
                        if path == format!("/api/v1/perms/users/self/assets/{ASSET_ID}/") =>
                    {
                        (
                            200,
                            serde_json::from_str(include_str!("fixtures/asset-detail.json"))
                                .unwrap(),
                            None,
                        )
                    }
                    _ => (404, json!({"detail":"not found"}), None),
                };
                let body = response.to_string();
                let mut response = format!(
                    "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n",
                    body.len()
                );
                if let Some(cookie) = set_cookie {
                    response.push_str(&format!("Set-Cookie: {cookie}\r\n"));
                }
                response.push_str(&format!("X-JMS-Version: 4.10.22\r\n\r\n{body}"));
                socket
                    .write_all(response.as_bytes())
                    .await
                    .expect("write fixture response");
                let _ = socket.shutdown().await;
                records.lock().expect("record lock").push(RecordedRequest {
                    target,
                    authorization,
                    cookie,
                });
            });
        }
    });
    records
}

fn username_or_default(_username: &str, authorization: &Option<String>) -> String {
    authorization
        .as_deref()
        .and_then(|value| value.strip_prefix("Bearer fixture-token-"))
        .unwrap_or("alice")
        .to_string()
}

fn header(headers: &str, name: &str) -> Option<String> {
    headers.lines().find_map(|line| {
        let (key, value) = line.split_once(':')?;
        key.eq_ignore_ascii_case(name)
            .then(|| value.trim().to_string())
    })
}

async fn read_request(socket: &mut tokio::net::TcpStream) -> Option<(String, String, Value)> {
    let mut buffer = Vec::new();
    let mut chunk = [0u8; 4096];
    let header_end = loop {
        let read = socket.read(&mut chunk).await.ok()?;
        if read == 0 {
            return None;
        }
        buffer.extend_from_slice(&chunk[..read]);
        if let Some(position) = buffer.windows(4).position(|window| window == b"\r\n\r\n") {
            break position;
        }
    };
    let headers = String::from_utf8_lossy(&buffer[..header_end]).to_string();
    let content_length = header(&headers, "content-length")
        .and_then(|value| value.parse::<usize>().ok())
        .unwrap_or(0);
    let body_start = header_end + 4;
    while buffer.len() < body_start + content_length {
        let read = socket.read(&mut chunk).await.ok()?;
        if read == 0 {
            break;
        }
        buffer.extend_from_slice(&chunk[..read]);
    }
    let body = serde_json::from_slice(
        buffer
            .get(body_start..body_start + content_length)
            .unwrap_or_default(),
    )
    .unwrap_or_else(|_| json!({}));
    let request = headers.lines().next().unwrap_or_default().to_string();
    Some((request, headers, body))
}
