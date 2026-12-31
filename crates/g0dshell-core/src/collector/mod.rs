mod sbm_adapter;
pub mod scheduler;
pub mod tcp_probe;

use crate::HostMetrics;
use anyhow::Result;
pub use sbm_adapter::ServerBox;
use std::time::Instant;

/// One collector per connected host. Only in-memory state crosses samples.
pub trait TelemetryCollector: Send {
    fn command(&self) -> String;
    fn parse(&mut self, host_id: &str, output: &str, at: Instant) -> Result<HostMetrics>;
}
