use crate::{HostRecord, TcpProbeResult, now};
use anyhow::Result;
use tokio::{
    net::TcpStream,
    task::JoinSet,
    time::{Duration, Instant, timeout},
};

async fn probe(h: HostRecord) -> TcpProbeResult {
    let skipped = h.jump_host_id.is_some();
    let start = Instant::now();
    let reachable = !skipped
        && matches!(
            timeout(
                Duration::from_secs(3),
                TcpStream::connect((h.host.as_str(), h.port))
            )
            .await,
            Ok(Ok(_))
        );
    TcpProbeResult {
        host_id: h.id,
        reachable,
        latency_ms: reachable.then(|| start.elapsed().as_millis() as u64),
        skipped_via_jump_host: skipped,
        checked_at: now(),
    }
}

pub async fn probe_hosts(hosts: Vec<HostRecord>) -> Result<Vec<TcpProbeResult>> {
    let mut tasks = JoinSet::new();
    let mut out = Vec::new();
    for (i, h) in hosts.into_iter().enumerate() {
        tasks.spawn(async move { (i, probe(h).await) });
        if tasks.len() == 32 {
            out.push(tasks.join_next().await.unwrap()?);
        }
    }
    while let Some(r) = tasks.join_next().await {
        out.push(r?);
    }
    out.sort_by_key(|(i, _)| *i);
    Ok(out.into_iter().map(|(_, v)| v).collect())
}
