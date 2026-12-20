use ironrdp::cliprdr::backend::ClipboardMessage;
use ironrdp::cliprdr::pdu::{FileContentsResponse, FileDescriptor, LockDataId};

use crate::protocol::HelperEvent;

use super::backend::TextClipboardBackend;
use super::controller::lock_state;
use super::remote::{RemoteClipboardTransfer, RemoteTransferAction, RemoteTransferSettings};
use super::remote_layout::RemoteClipboardLayout;

impl TextClipboardBackend {
    pub(super) fn receive_remote_files(&self, files: &[FileDescriptor], clip_data_id: Option<u32>) {
        let transfer_id = lock_state(&self.shared).pending_remote;
        let Some(transfer_id) = transfer_id else {
            self.release_remote_lock(clip_data_id);
            return;
        };
        let result = RemoteClipboardLayout::validate(files).and_then(|layout| {
            RemoteClipboardTransfer::create(
                layout,
                RemoteTransferSettings {
                    transfer_id,
                    staging_root: &self.staging_root,
                    clip_data_id,
                },
            )
        });
        self.install_remote_transfer(transfer_id, clip_data_id, result);
    }

    pub(super) fn install_remote_transfer(
        &self,
        transfer_id: u64,
        clip_data_id: Option<u32>,
        result: anyhow::Result<RemoteClipboardTransfer>,
    ) {
        let mut state = lock_state(&self.shared);
        if state.pending_remote != Some(transfer_id) {
            drop(state);
            self.release_remote_lock(clip_data_id);
            return;
        }
        state.pending_remote = None;
        let action = result.and_then(|mut transfer| {
            let action = transfer.start(state.allocate_stream_id())?;
            if matches!(action, RemoteTransferAction::Request(_)) {
                state.remote_transfer = Some(transfer);
            }
            Ok(action)
        });
        drop(state);
        self.dispatch_remote_result(transfer_id, clip_data_id, action);
    }

    pub(super) fn advance_remote_transfer(&self, response: FileContentsResponse<'_>) {
        let mut state = lock_state(&self.shared);
        let Some(mut transfer) = state.remote_transfer.take() else {
            return;
        };
        let transfer_id = transfer.transfer_id();
        let clip_data_id = transfer.clip_data_id();
        let action = transfer.advance(response, state.allocate_stream_id());
        if matches!(
            action,
            Ok(RemoteTransferAction::Request(_) | RemoteTransferAction::Ignore)
        ) {
            state.remote_transfer = Some(transfer);
        }
        if matches!(action, Ok(RemoteTransferAction::Ready(_))) {
            // rdpclip may re-announce the copied file's text format shortly
            // after this point; record when the files landed so
            // begin_remote_text can suppress that same-generation text.
            state.last_remote_file_ready_at = Some(std::time::Instant::now());
        }
        drop(state);
        self.dispatch_remote_result(transfer_id, clip_data_id, action);
    }

    pub(super) fn dispatch_remote_result(
        &self,
        transfer_id: u64,
        clip_data_id: Option<u32>,
        result: anyhow::Result<RemoteTransferAction>,
    ) {
        match result {
            Ok(RemoteTransferAction::Request(request)) => {
                if let Err(error) =
                    self.send_clipboard(ClipboardMessage::SendFileContentsRequest(request))
                {
                    let mut state = lock_state(&self.shared);
                    if state
                        .remote_transfer
                        .as_ref()
                        .is_some_and(|transfer| transfer.transfer_id() == transfer_id)
                    {
                        state.remote_transfer = None;
                    }
                    drop(state);
                    tracing::warn!(
                        ?error,
                        transfer_id,
                        "failed to request remote RDP clipboard file contents"
                    );
                    self.release_remote_lock(clip_data_id);
                    let _ = self.output_tx.send(HelperEvent::ClipboardTransferFailed {
                        transfer_id,
                        message: "RDP clipboard channel closed during the file transfer"
                            .to_string(),
                    });
                }
            }
            Ok(RemoteTransferAction::Ready(paths)) => {
                self.release_remote_lock(clip_data_id);
                tracing::info!(
                    transfer_id,
                    files = paths.len(),
                    "remote clipboard files fully staged"
                );
                if self
                    .output_tx
                    .send(HelperEvent::ClipboardFilesReady { transfer_id, paths })
                    .is_err()
                {
                    tracing::warn!(
                        transfer_id,
                        "RDP clipboard files completed after the helper output channel closed"
                    );
                }
            }
            Ok(RemoteTransferAction::Ignore) => {}
            Err(error) => {
                tracing::warn!(?error, transfer_id, "RDP clipboard transfer failed");
                self.release_remote_lock(clip_data_id);
                let _ = self.output_tx.send(HelperEvent::ClipboardTransferFailed {
                    transfer_id,
                    message: error.to_string(),
                });
            }
        }
    }

    fn release_remote_lock(&self, clip_data_id: Option<u32>) {
        let Some(clip_data_id) = clip_data_id else {
            return;
        };
        if let Err(error) =
            self.send_clipboard(ClipboardMessage::SendUnlockClipboard { clip_data_id })
        {
            tracing::warn!(
                ?error,
                clip_data_id,
                "failed to release the remote RDP clipboard lock"
            );
        }
    }

    pub(super) fn cancel_remote_locks(&self, clip_data_ids: &[LockDataId]) {
        let mut state = lock_state(&self.shared);
        let matches = state.remote_transfer.as_ref().is_some_and(|transfer| {
            transfer
                .clip_data_id()
                .is_some_and(|id| clip_data_ids.iter().any(|lock| lock.0 == id))
        });
        let transfer = if matches {
            state.remote_transfer.take()
        } else {
            None
        };
        drop(state);
        if let Some(transfer) = transfer {
            let transfer_id = transfer.transfer_id();
            self.release_remote_lock(transfer.clip_data_id());
            let _ = self.output_tx.send(HelperEvent::ClipboardTransferFailed {
                transfer_id,
                message: "remote clipboard snapshot expired".to_string(),
            });
        }
    }
}
