use std::{
    collections::VecDeque,
    sync::atomic::{AtomicI64, Ordering},
};

use extension_protocol::{
    conn::SecretRef,
    envelope::{Request, RequestId, RpcMessage},
    error::{ProtocolError, error_codes},
    framing::{recv_msg_async, send_msg_async},
    host::{ResolveSecretParams, ResolveSecretResult},
    method,
};
use serde_json::Value;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

use crate::error::{boxed_error, invalid_params};

const MAX_DEFERRED_FRAMES: usize = 64;

pub(crate) struct IpcParts<R, W>
where
    R: AsyncReadExt + Unpin,
    W: AsyncWriteExt + Unpin,
{
    pub(crate) reader: R,
    pub(crate) writer: W,
    deferred: VecDeque<RpcMessage>,
}

impl<R, W> IpcParts<R, W>
where
    R: AsyncReadExt + Unpin,
    W: AsyncWriteExt + Unpin,
{
    pub(crate) fn new(reader: R, writer: W) -> Self {
        Self {
            reader,
            writer,
            deferred: VecDeque::new(),
        }
    }

    pub(crate) fn take_deferred(&mut self) -> Option<RpcMessage> {
        self.deferred.pop_front()
    }

    async fn request_host(
        &mut self,
        method_name: &str,
        params: Value,
        next_id: &AtomicI64,
    ) -> Result<Value, Box<ProtocolError>> {
        let id = RequestId::Number(next_id.fetch_add(1, Ordering::SeqCst));
        let request = Request::new(id.clone(), method_name, params);
        send_msg_async(&mut self.writer, &RpcMessage::Request(request))
            .await
            .map_err(|_| {
                boxed_error(
                    error_codes::INTERNAL_ERROR,
                    "failed to request host secret resolution",
                )
            })?;
        loop {
            let message = recv_msg_async::<_, RpcMessage>(&mut self.reader)
                .await
                .map_err(|_| {
                    boxed_error(
                        error_codes::INTERNAL_ERROR,
                        "failed to receive host secret resolution",
                    )
                })?;
            match message {
                RpcMessage::Response(response) if response.id == id => {
                    if let Some(error) = response.error() {
                        return Err(Box::new(error.clone()));
                    }
                    return response.result().cloned().ok_or_else(|| {
                        boxed_error(
                            error_codes::INTERNAL_ERROR,
                            "host secret resolution returned no result",
                        )
                    });
                }
                other => {
                    if self.deferred.len() >= MAX_DEFERRED_FRAMES {
                        return Err(boxed_error(
                            error_codes::INTERNAL_ERROR,
                            "too many IPC frames deferred during secret resolution",
                        ));
                    }
                    self.deferred.push_back(other);
                }
            }
        }
    }
}

pub(crate) async fn resolve_secret<R, W>(
    ipc: &mut IpcParts<R, W>,
    secret_ref: &SecretRef,
    next_id: &AtomicI64,
) -> Result<Vec<u8>, Box<ProtocolError>>
where
    R: AsyncReadExt + Unpin,
    W: AsyncWriteExt + Unpin,
{
    let params = serde_json::to_value(ResolveSecretParams {
        secret_ref: secret_ref.clone(),
    })
    .map_err(|_| invalid_params("failed to encode secret reference"))?;
    let result = ipc
        .request_host(method::HOST_RESOLVE_SECRET, params, next_id)
        .await?;
    let result: ResolveSecretResult = serde_json::from_value(result)
        .map_err(|_| invalid_params("host secret resolution returned an invalid result"))?;
    Ok(result.value)
}
