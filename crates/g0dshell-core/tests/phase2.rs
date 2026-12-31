//! The target has no TCP listener. It can only be reached inside the jump transport.
#![cfg(windows)]
use anyhow::{Context, Result};
use g0dshell_core::{
    ssh::{Events, Pool},
    store::Store,
    *,
};
use parking_lot::Mutex;
use russh::{
    Channel, ChannelId,
    keys::{Algorithm, PrivateKey},
    server::{self, ChannelOpenHandle, Msg, Session},
};
use russh_sftp::protocol::{
    Attrs, Data, FileAttributes, Handle, OpenFlags, SftpHandle, Status, StatusCode,
};
use std::{collections::HashMap, sync::Arc, time::Duration};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    sync::mpsc::{UnboundedSender, unbounded_channel},
    time::timeout,
};

#[derive(Clone, Default)]
struct Files(Arc<Mutex<HashMap<String, (Vec<u8>, u32)>>>);

fn name(handle: SftpHandle) -> String {
    String::from_utf8(handle.into_bytes()).unwrap()
}
impl russh_sftp::server::Handler for Files {
    type Error = StatusCode;
    fn unimplemented(&self) -> StatusCode {
        StatusCode::OpUnsupported
    }
    async fn open(
        &mut self,
        id: u32,
        path: String,
        flags: OpenFlags,
        attrs: FileAttributes,
    ) -> Result<Handle, StatusCode> {
        let mut files = self.0.lock();
        if flags.contains(OpenFlags::CREATE) {
            if path.starts_with("/restricted/") {
                return Err(StatusCode::PermissionDenied);
            }
            assert!(flags.contains(OpenFlags::EXCLUDE));
            assert!(!files.contains_key(&path));
            files.insert(path.clone(), (vec![], attrs.permissions.unwrap()));
        }
        if !files.contains_key(&path) {
            return Err(StatusCode::NoSuchFile);
        }
        Ok(Handle {
            id,
            handle: path.into(),
        })
    }
    async fn close(&mut self, _: u32, _: SftpHandle) -> Result<Status, StatusCode> {
        Err(StatusCode::Ok)
    }
    async fn read(
        &mut self,
        id: u32,
        h: SftpHandle,
        offset: u64,
        len: u32,
    ) -> Result<Data, StatusCode> {
        let files = self.0.lock();
        let bytes = &files[&name(h)].0;
        let i = offset as usize;
        if i >= bytes.len() {
            return Err(StatusCode::Eof);
        }
        Ok(Data {
            id,
            data: bytes[i..bytes.len().min(i + len as usize)].to_vec(),
        })
    }
    async fn write(
        &mut self,
        _: u32,
        h: SftpHandle,
        offset: u64,
        bytes: Vec<u8>,
    ) -> Result<Status, StatusCode> {
        let mut files = self.0.lock();
        let data = &mut files.get_mut(&name(h)).unwrap().0;
        let start = offset as usize;
        let end = start + bytes.len();
        if end > data.len() {
            data.resize(end, 0);
        }
        data[start..end].copy_from_slice(&bytes);
        Err(StatusCode::Ok)
    }
    async fn lstat(&mut self, id: u32, path: String) -> Result<Attrs, StatusCode> {
        let files = self.0.lock();
        let (data, mode) = files.get(&path).ok_or(StatusCode::NoSuchFile)?;
        Ok(Attrs {
            id,
            attrs: FileAttributes {
                size: Some(data.len() as u64),
                permissions: Some(*mode | 0o100000),
                ..FileAttributes::empty()
            },
        })
    }
    async fn fstat(&mut self, id: u32, h: SftpHandle) -> Result<Attrs, StatusCode> {
        self.lstat(id, name(h)).await
    }
    async fn fsetstat(
        &mut self,
        _: u32,
        h: SftpHandle,
        m: FileAttributes,
    ) -> Result<Status, StatusCode> {
        let mut files = self.0.lock();
        let (data, mode) = files.get_mut(&name(h)).unwrap();
        if let Some(size) = m.size {
            data.resize(size as usize, 0);
        }
        if let Some(permissions) = m.permissions {
            *mode = permissions;
        }
        Err(StatusCode::Ok)
    }
    async fn rename(&mut self, _: u32, old: String, new: String) -> Result<Status, StatusCode> {
        let mut files = self.0.lock();
        if new == "/recover" && files[&old].0 == b"fault" {
            return Err(StatusCode::Failure);
        }
        if files.contains_key(&new) {
            return Err(StatusCode::Failure);
        }
        let entry = files.remove(&old).ok_or(StatusCode::NoSuchFile)?;
        files.insert(new, entry);
        Err(StatusCode::Ok)
    }
    async fn remove(&mut self, _: u32, path: String) -> Result<Status, StatusCode> {
        self.0.lock().remove(&path);
        Err(StatusCode::Ok)
    }
}

fn config() -> Arc<server::Config> {
    let mut c = server::Config::default();
    c.keys
        .push(PrivateKey::random(&mut rand::rng(), Algorithm::Ed25519).unwrap());
    Arc::new(c)
}
struct Target {
    files: Files,
    channels: HashMap<ChannelId, Channel<Msg>>,
    log: Option<ChannelId>,
    closed: UnboundedSender<()>,
}
impl server::Handler for Target {
    type Error = russh::Error;
    async fn auth_password(&mut self, _: &str, _: &str) -> Result<server::Auth, Self::Error> {
        Ok(server::Auth::Accept)
    }
    async fn channel_open_session(
        &mut self,
        c: Channel<Msg>,
        reply: ChannelOpenHandle,
        _: &mut Session,
    ) -> Result<(), Self::Error> {
        self.channels.insert(c.id(), c);
        reply.accept().await;
        Ok(())
    }
    async fn subsystem_request(
        &mut self,
        id: ChannelId,
        subsystem: &str,
        s: &mut Session,
    ) -> Result<(), Self::Error> {
        assert_eq!(subsystem, "sftp");
        s.channel_success(id)?;
        russh_sftp::server::run(
            self.channels.remove(&id).unwrap().into_stream(),
            self.files.clone(),
        )
        .await;
        Ok(())
    }
    async fn exec_request(
        &mut self,
        id: ChannelId,
        cmd: &[u8],
        s: &mut Session,
    ) -> Result<(), Self::Error> {
        let cmd = String::from_utf8_lossy(cmd);
        assert!(cmd.starts_with("sh -c '"));
        assert!(cmd.contains("journalctl") || cmd.contains("logs --tail"));
        self.log = Some(id);
        s.channel_success(id)?;
        s.data(id, b"first\nsecond\n".to_vec())
    }
    async fn channel_close(&mut self, id: ChannelId, _: &mut Session) -> Result<(), Self::Error> {
        if self.log == Some(id) {
            let _ = self.closed.send(());
        }
        Ok(())
    }
    async fn channel_open_direct_tcpip(
        &mut self,
        c: Channel<Msg>,
        host: &str,
        port: u32,
        _: &str,
        _: u32,
        reply: ChannelOpenHandle,
        _: &mut Session,
    ) -> Result<(), Self::Error> {
        assert_eq!((host, port), ("internal", 8080));
        reply.accept().await;
        tokio::spawn(async move {
            let mut stream = c.into_stream();
            let mut buf = [0; 4];
            stream.read_exact(&mut buf).await.unwrap();
            stream.write_all(&buf).await.unwrap();
        });
        Ok(())
    }
}
struct Jump(Option<Target>);
impl server::Handler for Jump {
    type Error = russh::Error;
    async fn auth_password(&mut self, _: &str, _: &str) -> Result<server::Auth, Self::Error> {
        Ok(server::Auth::Accept)
    }
    async fn channel_open_direct_tcpip(
        &mut self,
        c: Channel<Msg>,
        host: &str,
        port: u32,
        _: &str,
        _: u32,
        reply: ChannelOpenHandle,
        _: &mut Session,
    ) -> Result<(), Self::Error> {
        assert_eq!((host, port), ("target.invalid", 22));
        reply.accept().await;
        let target = self.0.take().unwrap();
        tokio::spawn(async move {
            let session = server::run_stream(config(), c.into_stream(), target)
                .await
                .unwrap();
            let _ = session.await;
        });
        Ok(())
    }
}

struct Sink(
    UnboundedSender<TofuVerifyRequest>,
    UnboundedSender<PortForwardState>,
);
impl Events for Sink {
    fn tofu(&self, q: TofuVerifyRequest) {
        let _ = self.0.send(q);
    }
    fn connection(&self, _: ConnectionState) {}
    fn metrics(&self, _: HostMetrics) {}
    fn forward_state(&self, s: PortForwardState) {
        let _ = self.1.send(s);
    }
}

#[tokio::test]
async fn jump_sftp_logs_and_forward() -> Result<()> {
    timeout(Duration::from_secs(25), scenario()).await?
}
async fn scenario() -> Result<()> {
    let listener = TcpListener::bind(("127.0.0.1", 0)).await?;
    let port = listener.local_addr()?.port();
    let files = Files::default();
    files
        .0
        .lock()
        .insert("/config".into(), (b"hello\r\n".to_vec(), 0o640));
    let (closed, mut stopped) = unbounded_channel();
    let target = Target {
        files: files.clone(),
        channels: Default::default(),
        log: None,
        closed,
    };
    let ssh = tokio::spawn(async move {
        let (socket, _) = listener.accept().await.unwrap();
        drop(listener);
        let session = server::run_stream(config(), socket, Jump(Some(target)))
            .await
            .unwrap();
        let _ = session.await;
    });
    let db = Arc::new(Store::open(":memory:")?);
    for (id, host, port, jump) in [
        ("jump", "127.0.0.1", port, None),
        ("box", "target.invalid", 22, Some("jump")),
    ] {
        db.save(vec![serde_json::from_value(serde_json::json!({"id":id,"name":id,"groupName":"","host":host,"port":port,"username":"fixture","authType":"password","secret":"fixture","jumpHostId":jump}))?])?;
    }
    let (tofu, mut prompts) = unbounded_channel();
    let (events, mut states) = unbounded_channel();
    let pool = Pool::new(db, Arc::new(Sink(tofu, events)))?;
    pool.scheduler.native_visibility(false);
    let approve = async {
        for host in ["jump", "box"] {
            let q = prompts.recv().await.unwrap();
            assert_eq!(q.host_id, host);
            pool.respond(&q, true).unwrap();
        }
    };
    let (_, file) = tokio::join!(approve, pool.sftp_read_text_file("box", "/config"));
    let original = file?;
    assert_eq!(original.line_ending, LineEnding::Crlf);
    assert_eq!(original.mode, 0o640);
    pool.sftp_write_text_file(
        "box",
        "/config",
        "new\ntext\n",
        original.line_ending,
        original.mode,
    )
    .await?;
    let updated = pool.sftp_read_text_file("box", "/config").await?;
    assert_eq!(updated.content, "new\r\ntext\r\n");
    assert_eq!(updated.mode, 0o640);
    assert_eq!(files.0.lock().len(), 1);
    files
        .0
        .lock()
        .insert("/recover".into(), (b"original".to_vec(), 0o600));
    assert!(
        pool.sftp_write_text_file("box", "/recover", "fault", LineEnding::Lf, 0o600)
            .await
            .is_err()
    );
    assert_eq!(files.0.lock()["/recover"].0, b"original");
    assert_eq!(files.0.lock().len(), 2);
    files.0.lock().insert(
        "/restricted/config".into(),
        (b"old configuration".to_vec(), 0o664),
    );
    pool.sftp_write_text_file("box", "/restricted/config", "short", LineEnding::Lf, 0o664)
        .await?;
    assert_eq!(
        files.0.lock()["/restricted/config"],
        (b"short".to_vec(), 0o664)
    );
    files
        .0
        .lock()
        .insert("/large".into(), (vec![1; 2 * 1024 * 1024 + 1], 0o600));
    assert!(pool.sftp_read_text_file("box", "/large").await.is_err());
    assert!(
        pool.sftp_write_text_file("box", "/large", "small", LineEnding::Lf, 0o600)
            .await
            .is_err()
    );
    pool.sftp_upload_bytes("box", "/blob", "AAEC/w==").await?;
    assert_eq!(pool.sftp_download_bytes("box", "/blob").await?, "AAEC/w==");
    let local = tempfile::tempdir()?;
    let source = local.path().join("source");
    let destination = local.path().join("destination");
    let bytes = vec![123; 300_001];
    tokio::fs::write(&source, &bytes).await?;
    let updates = Mutex::new(vec![]);
    let sent = pool
        .sftp_upload_file("box", source.to_str().unwrap(), "/blob", |p| {
            updates.lock().push(p);
            true
        })
        .await?;
    assert!(sent.done && sent.error.is_none());
    assert!(
        updates
            .lock()
            .iter()
            .any(|p| p.transferred_bytes > 0 && p.transferred_bytes < p.total_bytes)
    );
    let received = pool
        .sftp_download_file("box", "/blob", destination.to_str().unwrap(), |_| true)
        .await?;
    assert_eq!(received.transferred_bytes, bytes.len() as u64);
    assert_eq!(tokio::fs::read(&destination).await?, bytes);

    let (tx, mut rx) = unbounded_channel();
    let info = pool
        .wb_stream_journal("box", "test.service", 20, false, move |chunk| {
            tx.send(chunk).is_ok()
        })
        .await?;
    assert_eq!(rx.recv().await.unwrap().lines, ["first", "second"]);
    pool.wb_stop_log_stream(&info.stream_id).await?;
    assert!(rx.recv().await.unwrap().closed);
    stopped.recv().await.context("Expected SSH channel close")?;
    let port = TcpListener::bind(("127.0.0.1", 0))
        .await?
        .local_addr()?
        .port();
    let preset=pool.upsert_port_forward(serde_json::from_value(serde_json::json!({"hostId":"box","name":"web","localPort":port,"remoteHost":"internal","remotePort":8080}))?).await?;
    assert!(pool.start_port_forward(&preset.id).await?.active);
    assert!(states.recv().await.unwrap().active);
    let mut socket = TcpStream::connect(("127.0.0.1", port)).await?;
    socket.write_all(b"echo").await?;
    let mut buf = [0; 4];
    socket.read_exact(&mut buf).await?;
    assert_eq!(&buf, b"echo");
    assert_eq!(states.recv().await.unwrap().active_connections, 1);
    pool.stop_port_forward(&preset.id).await?;
    while states.recv().await.unwrap().active {}
    let info = pool
        .wb_stream_container_logs("box", "docker", "abc", 10, false, |_| true)
        .await?;
    assert!(!info.stream_id.is_empty());
    assert!(pool.start_port_forward(&preset.id).await?.active);
    pool.shutdown().await;
    assert!(
        pool.states()
            .iter()
            .all(|s| s.status == ConnStatus::Disconnected)
    );
    assert!(pool.get_port_forward_states().is_empty());
    ssh.abort();
    Ok(())
}
