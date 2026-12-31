//! End-to-end transport test, with no external host or real credentials.
#![cfg(windows)]

use anyhow::{Context, Result};
use g0dshell_core::{
    ssh::{Events, Pool},
    store::Store,
    *,
};
use russh::{
    Channel, ChannelId, Pty,
    keys::{Algorithm, PrivateKey},
    server::{self, Session},
};
use std::{
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    },
    time::Duration,
};
use tokio::{
    net::TcpListener,
    sync::mpsc::{UnboundedSender, unbounded_channel},
    time::timeout,
};

struct Echo;
impl server::Handler for Echo {
    type Error = russh::Error;

    async fn auth_password(&mut self, user: &str, pass: &str) -> Result<server::Auth, Self::Error> {
        if user == "fixture" && pass == "test-only" {
            Ok(server::Auth::Accept)
        } else {
            Ok(server::Auth::reject())
        }
    }
    async fn channel_open_session(
        &mut self,
        _: Channel<server::Msg>,
        reply: server::ChannelOpenHandle,
        _: &mut Session,
    ) -> Result<(), Self::Error> {
        reply.accept().await;
        Ok(())
    }
    async fn pty_request(
        &mut self,
        id: ChannelId,
        _: &str,
        _: u32,
        _: u32,
        _: u32,
        _: u32,
        _: &[(Pty, u32)],
        s: &mut Session,
    ) -> Result<(), Self::Error> {
        s.channel_success(id)
    }
    async fn shell_request(&mut self, id: ChannelId, s: &mut Session) -> Result<(), Self::Error> {
        s.channel_success(id)
    }
    async fn data(
        &mut self,
        id: ChannelId,
        data: &[u8],
        s: &mut Session,
    ) -> Result<(), Self::Error> {
        s.data(id, data.to_vec())
    }
    async fn exec_request(
        &mut self,
        id: ChannelId,
        cmd: &[u8],
        s: &mut Session,
    ) -> Result<(), Self::Error> {
        assert!(cmd.starts_with(b"sh -c '"));
        s.channel_success(id)?;
        let marker = sbm_parser::script::cmd_marker("cpu");
        s.data(id, format!("{marker}\ncpu 10 0 0 90 0 0 0\n").into_bytes())?;
        s.exit_status_request(id, 0)?;
        s.eof(id)?;
        s.close(id)
    }
}

struct Sink {
    tofu: UnboundedSender<TofuVerifyRequest>,
    metrics: UnboundedSender<HostMetrics>,
}
impl Events for Sink {
    fn connection(&self, _: ConnectionState) {}
    fn metrics(&self, m: HostMetrics) {
        let _ = self.metrics.send(m);
    }
    fn tofu(&self, q: TofuVerifyRequest) {
        let _ = self.tofu.send(q);
    }
}

#[tokio::test]
async fn one_transport_two_ptys_and_telemetry() -> Result<()> {
    timeout(Duration::from_secs(15), scenario()).await?
}

async fn scenario() -> Result<()> {
    let listener = TcpListener::bind(("127.0.0.1", 0)).await?;
    let port = listener.local_addr()?.port();
    let count = Arc::new(AtomicUsize::new(0));
    let accepts = count.clone();
    let server = tokio::spawn(async move {
        while let Ok((stream, _)) = listener.accept().await {
            accepts.fetch_add(1, Ordering::SeqCst);
            // Rotate the key on the second connection to exercise hard rejection.
            let mut config = server::Config::default();
            config
                .keys
                .push(PrivateKey::random(&mut rand::rng(), Algorithm::Ed25519).unwrap());
            tokio::spawn(async move {
                if let Ok(session) = server::run_stream(Arc::new(config), stream, Echo).await {
                    let _ = session.await;
                }
            });
        }
    });
    let db = Arc::new(Store::open(":memory:")?);
    let input = serde_json::from_value(serde_json::json!({
        "name":"fixture","groupName":"","host":"127.0.0.1","port":port,
        "username":"fixture","authType":"password","secret":"test-only"
    }))?;
    let host = db.save(vec![input])?.remove(0);
    let id = host.id.as_str();
    let (tofu, mut requests) = unbounded_channel();
    let (metrics, mut frames) = unbounded_channel();
    let pool = Pool::new(db.clone(), Arc::new(Sink { tofu, metrics }))?;
    let (tx, mut rx) = unbounded_channel();
    let approve = async {
        let q = requests.recv().await.context("Expected first use prompt")?;
        assert!(!q.mismatch);
        pool.respond(&q, true)
    };
    let (approval, first, second) = tokio::join!(
        approve,
        pool.open_terminal(id, 80, 24, move |v| tx.send(v).is_ok()),
        pool.open_terminal(id, 100, 32, |_| true)
    );
    approval?;
    let (first, second) = (first?, second?);
    assert_ne!(first.session_id, second.session_id);
    assert_eq!(frames.recv().await.unwrap().host_id, id);
    assert_eq!(count.load(Ordering::SeqCst), 1);
    pool.scheduler.native_visibility(false);
    pool.terminals.resize(&first.session_id, 100, 40).await?;
    pool.terminals.write(&first.session_id, "aGVsbG8=").await?;
    let chunk = rx.recv().await.unwrap();
    assert_eq!(chunk.data_b64, "aGVsbG8=");
    assert_eq!(chunk.session_id, first.session_id);
    assert!(
        timeout(Duration::from_millis(700), frames.recv())
            .await
            .is_err()
    );
    assert!(db.snapshots()?.is_empty());
    pool.scheduler.native_visibility(true);
    assert!(frames.recv().await.is_some());
    pool.terminals.close(&second.session_id).await?;
    pool.disconnect(id).await?;
    assert_eq!(db.snapshots()?.len(), 1);
    assert_eq!(pool.connect(id).await?.status, ConnStatus::Error);
    let q = requests
        .recv()
        .await
        .context("Missing key change warning")?;
    assert!(q.mismatch);
    assert!(pool.respond(&q, true).is_err());
    assert_eq!(
        q.previous_fingerprint,
        Some(db.known_hosts()?[0].fingerprint.clone())
    );
    server.abort();
    Ok(())
}
