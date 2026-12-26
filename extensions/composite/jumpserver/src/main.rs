//! JumpServer v4 authorized-asset resource provider.
//!
//! The provider owns API authentication and permission-filtered asset reads.
//! Native SSH transport remains host-owned; pages receive only opaque secret
//! references inside connection drafts.

mod config;
mod error;
mod host;
mod ipc;
mod jumpserver;
mod server;
mod state;

#[tokio::main]
async fn main() {
    server::run().await;
}
