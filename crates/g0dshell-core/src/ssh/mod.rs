mod auth;
pub mod config_import;
mod forward;
mod known_hosts;
pub(crate) mod pool;
mod sftp;
mod terminal;

pub use pool::Pool;
pub use terminal::Terminals;

pub trait Events: Send + Sync {
    fn forward_state(&self, _state: crate::PortForwardState) {}
    fn metrics(&self, frame: crate::HostMetrics);
    fn connection(&self, state: crate::ConnectionState);
    fn tofu(&self, request: crate::TofuVerifyRequest);
}
