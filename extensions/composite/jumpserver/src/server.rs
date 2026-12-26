use std::time::Duration;

use extension_protocol::{
    envelope::{Request, Response, RpcMessage},
    error::error_codes,
    framing::{recv_msg_async, send_msg_async},
    lifecycle::InitResult,
    method,
    resource::{
        ResourceCloseParams, ResourceInvokeParams, ResourceInvokeResult, ResourceOpenResult,
        ResourcePingParams,
    },
    result_ref::ResultRef,
};
use interprocess::local_socket::{
    GenericNamespaced, ToNsName,
    tokio::{Stream, prelude::*},
};
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

use crate::{
    config::parse_open_params,
    error::{ProviderResult, boxed_error, parse_params, resource_error, serialize},
    host::resolve_password,
    ipc::IpcParts,
    jumpserver::{
        assets::{DetailParams, DraftParams, ListParams},
        auth::MfaParams,
        client::JmsSession,
    },
    state::ProviderState,
};

const SOCKET_ENV_VAR: &str = "ONETCLI_EXT_SOCKET";
const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const METHODS: &[&str] = &[
    "jumpserver/session/info",
    "jumpserver/auth/mfa",
    "jumpserver/auth/retry",
    "jumpserver/assets/list",
    "jumpserver/assets/detail",
    "jumpserver/assets/connection-draft",
];

pub(crate) async fn run() {
    let socket_name = std::env::var(SOCKET_ENV_VAR).unwrap_or_else(|error| {
        eprintln!("missing {SOCKET_ENV_VAR}: {error}");
        std::process::exit(2);
    });
    let name = socket_name
        .to_ns_name::<GenericNamespaced>()
        .expect("valid host-provided local socket name");
    let stream = match tokio::time::timeout(CONNECT_TIMEOUT, Stream::connect(name)).await {
        Ok(Ok(stream)) => stream,
        Ok(Err(error)) => {
            eprintln!("failed to connect extension socket: {error}");
            std::process::exit(3);
        }
        Err(_) => {
            eprintln!("timed out connecting extension socket");
            std::process::exit(4);
        }
    };
    let (reader, writer) = tokio::io::split(stream);
    let (reader, mut writer) = serve(reader, writer).await;
    let _ = writer.shutdown().await;
    let _ = reader;
}

async fn serve<R, W>(reader: R, writer: W) -> (R, W)
where
    R: AsyncReadExt + Unpin,
    W: AsyncWriteExt + Unpin,
{
    let mut state = ProviderState::new();
    let mut ipc = IpcParts::new(reader, writer);
    loop {
        let message = match ipc.take_deferred() {
            Some(message) => message,
            None => match recv_msg_async::<_, RpcMessage>(&mut ipc.reader).await {
                Ok(message) => message,
                Err(_) => break,
            },
        };
        let RpcMessage::Request(request) = message else {
            continue;
        };
        let (response, should_exit) = handle_request(&mut ipc, &mut state, request).await;
        if send_msg_async(&mut ipc.writer, &RpcMessage::Response(response))
            .await
            .is_err()
        {
            break;
        }
        if should_exit {
            break;
        }
    }
    state.clear();
    (ipc.reader, ipc.writer)
}

async fn handle_request<R, W>(
    ipc: &mut IpcParts<R, W>,
    state: &mut ProviderState,
    request: Request,
) -> (Response, bool)
where
    R: AsyncReadExt + Unpin,
    W: AsyncWriteExt + Unpin,
{
    let should_exit = request.method == method::SHUTDOWN;
    let result = dispatch(ipc, state, &request.method, request.params).await;
    let response = match result {
        Ok(result) => Response::ok(request.id, result),
        Err(error) => Response::err(request.id, *error),
    };
    (response, should_exit)
}

async fn dispatch<R, W>(
    ipc: &mut IpcParts<R, W>,
    state: &mut ProviderState,
    method_name: &str,
    params: Value,
) -> ProviderResult
where
    R: AsyncReadExt + Unpin,
    W: AsyncWriteExt + Unpin,
{
    match method_name {
        method::INIT => init(),
        method::RESOURCE_OPEN => open(ipc, state, params).await,
        method::RESOURCE_PING => ping(state, params),
        method::RESOURCE_INVOKE => invoke(state, params).await,
        method::RESOURCE_CLOSE => close(state, params),
        method::SHUTDOWN => {
            state.clear();
            Ok(Value::Null)
        }
        _ => Err(boxed_error(
            error_codes::METHOD_NOT_FOUND,
            format!("unknown method `{method_name}`"),
        )),
    }
}

fn init() -> ProviderResult {
    serialize(
        InitResult::new(env!("CARGO_PKG_VERSION"))
            .with_api("extension", "1.0")
            .with_method(method::RESOURCE_OPEN)
            .with_method(method::RESOURCE_PING)
            .with_method(method::RESOURCE_INVOKE)
            .with_method(method::RESOURCE_CLOSE),
    )
}

async fn open<R, W>(
    ipc: &mut IpcParts<R, W>,
    state: &mut ProviderState,
    params: Value,
) -> ProviderResult
where
    R: AsyncReadExt + Unpin,
    W: AsyncWriteExt + Unpin,
{
    let pending = parse_open_params(params)?;
    let mut config = pending.config;
    resolve_password(ipc, state, &mut config, pending.password).await?;
    let mut session = JmsSession::new(config)?;
    session.login().await?;
    let info = session.info();
    let resource_id = state.insert_resource(session);
    serialize(ResourceOpenResult {
        resource_id,
        capabilities: METHODS.iter().map(|method| (*method).to_string()).collect(),
        metadata: Some(json!({
            "authStatus": info.auth_status,
            "username": info.username,
            "mfaChoices": info.mfa_choices,
            "serverVersion": info.server_version,
        })),
    })
}

fn ping(state: &ProviderState, params: Value) -> ProviderResult {
    let params: ResourcePingParams = parse_params(params)?;
    if state.resource(&params.resource_id).is_none() {
        return Err(resource_error());
    }
    Ok(Value::Null)
}

async fn invoke(state: &mut ProviderState, params: Value) -> ProviderResult {
    let params: ResourceInvokeParams = parse_params(params)?;
    let resource = state
        .resource_mut(&params.resource_id)
        .ok_or_else(resource_error)?;
    let value = match params.method.as_str() {
        "jumpserver/session/info" => serialize(resource.session_info().await)?,
        "jumpserver/auth/mfa" => {
            let request: MfaParams = parse_params(params.params)?;
            serialize(resource.verify_mfa(request).await?)?
        }
        "jumpserver/auth/retry" => {
            resource.login().await?;
            serialize(resource.session_info().await)?
        }
        "jumpserver/assets/list" => {
            let request: ListParams = parse_params(params.params)?;
            serialize(resource.list_assets(request).await?)?
        }
        "jumpserver/assets/detail" => {
            let request: DetailParams = parse_params(params.params)?;
            serialize(resource.asset_detail(request).await?)?
        }
        "jumpserver/assets/connection-draft" => {
            let request: DraftParams = parse_params(params.params)?;
            serialize(resource.connection_draft(request).await?)?
        }
        _ => {
            return Err(boxed_error(
                error_codes::METHOD_NOT_FOUND,
                "unknown JumpServer resource method",
            ));
        }
    };
    serialize(ResourceInvokeResult {
        result: ResultRef::Inline { value },
    })
}

fn close(state: &mut ProviderState, params: Value) -> ProviderResult {
    let params: ResourceCloseParams = parse_params(params)?;
    state.close_resource(&params.resource_id);
    Ok(Value::Null)
}
