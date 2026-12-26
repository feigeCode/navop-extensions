use extension_protocol::error::ProtocolError;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use zeroize::Zeroizing;

use crate::{
    config::{PendingSecret, ServiceConfig},
    error::invalid_params,
    ipc::{IpcParts, resolve_secret},
    state::ProviderState,
};

pub(crate) async fn resolve_password<R, W>(
    ipc: &mut IpcParts<R, W>,
    state: &ProviderState,
    config: &mut ServiceConfig,
    pending: PendingSecret,
) -> Result<(), Box<ProtocolError>>
where
    R: AsyncReadExt + Unpin,
    W: AsyncWriteExt + Unpin,
{
    config.password = match pending {
        PendingSecret::Direct(password) => password,
        PendingSecret::Reference(reference) => {
            let bytes =
                Zeroizing::new(resolve_secret(ipc, &reference, state.reverse_request_id()).await?);
            let password = String::from_utf8(bytes.to_vec())
                .map_err(|_| invalid_params("JumpServer password is not valid UTF-8"))?;
            if password.is_empty() {
                return Err(invalid_params("JumpServer password is required"));
            }
            Zeroizing::new(password)
        }
    };
    Ok(())
}
