use super::{
    Events, Terminals, auth,
    known_hosts::{Prompts, Verifier},
};
use crate::{collector::scheduler::Scheduler, store::Store, *};
use anyhow::{Context, Result, bail, ensure};
use parking_lot::Mutex;
use russh::{
    Channel, ChannelMsg, Disconnect,
    client::{self, Handle, Msg},
};
use std::{
    collections::HashMap,
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::{
    io::{AsyncRead, AsyncWrite},
    net::TcpStream,
    sync::{Mutex as AsyncMutex, Semaphore, watch},
    task::JoinHandle,
    time::{sleep, timeout},
};

type Client = Arc<Handle<Verifier>>;

pub(super) struct Signals {
    pub id: String,
    pub events: Arc<dyn Events>,
    state: watch::Sender<ConnectionState>,
}

impl Signals {
    fn update(&self, change: impl FnOnce(&mut ConnectionState)) {
        self.state.send_modify(|s| {
            change(s);
            s.updated_at = now();
            self.events.connection(s.clone());
        });
    }
    pub fn status(&self, status: ConnStatus, error: Option<String>) {
        self.update(|s| {
            s.status = status;
            s.error_message = error;
            if status != ConnStatus::Connected {
                s.rtt_ms = None;
                s.active_channels = 0;
            }
        })
    }
}

// A permit lives for the full channel lifetime, including early exits.
pub(crate) struct ActiveChannel {
    pub channel: Channel<Msg>,
    pub counter: Counter,
}
pub(crate) struct Counter {
    slot: Arc<Slot>,
    client: Client,
}
impl Drop for Counter {
    fn drop(&mut self) {
        if self
            .slot
            .client
            .lock()
            .as_ref()
            .is_some_and(|c| Arc::ptr_eq(c, &self.client))
        {
            self.slot
                .signals
                .update(|s| s.active_channels = s.active_channels.saturating_sub(1));
        }
    }
}

pub(crate) struct Slot {
    pub(super) signals: Arc<Signals>,
    client: Mutex<Option<Client>>,
    parent: Mutex<Option<String>>,
    task: AsyncMutex<Option<JoinHandle<()>>>,
    limit: Semaphore,
    pub(crate) log_limit: Arc<Semaphore>,
    pub(crate) activity: AsyncMutex<workbench::Activity>,
    pub(super) sftp_limit: Arc<Semaphore>,
}

impl Slot {
    pub(crate) fn id(&self) -> &String {
        &self.signals.id
    }
    fn new(id: String, events: Arc<dyn Events>) -> Self {
        let state = watch::channel(ConnectionState {
            host_id: id.clone(),
            status: ConnStatus::Disconnected,
            active_channels: 0,
            rtt_ms: None,
            error_message: None,
            updated_at: now(),
        })
        .0;
        Self {
            signals: Arc::new(Signals { id, events, state }),
            client: Mutex::default(),
            parent: Mutex::default(),
            task: AsyncMutex::default(),
            limit: Semaphore::new(2),
            log_limit: Arc::new(Semaphore::new(1)),
            activity: AsyncMutex::default(),
            sftp_limit: Arc::new(Semaphore::new(1)),
        }
    }

    pub(crate) async fn channel(self: &Arc<Self>) -> Result<ActiveChannel> {
        let client = self.client.lock().clone().context("Host is disconnected")?;
        let channel = timeout(Duration::from_secs(10), client.channel_open_session()).await??;
        self.track(client, channel)
    }
    pub(super) async fn direct(self: &Arc<Self>, host: &str, port: u16) -> Result<ActiveChannel> {
        let client = self.client.lock().clone().context("Host is disconnected")?;
        let channel = timeout(
            Duration::from_secs(10),
            client.channel_open_direct_tcpip(host, port as u32, "127.0.0.1", 0),
        )
        .await??;
        self.track(client, channel)
    }
    fn track(self: &Arc<Self>, client: Client, channel: Channel<Msg>) -> Result<ActiveChannel> {
        ensure!(
            self.client
                .lock()
                .as_ref()
                .is_some_and(|c| Arc::ptr_eq(c, &client)),
            "Connection closed"
        );
        self.signals.update(|s| s.active_channels += 1);
        Ok(ActiveChannel {
            channel,
            counter: Counter {
                slot: self.clone(),
                client,
            },
        })
    }

    pub(crate) async fn exec(self: &Arc<Self>, command: String) -> Result<String> {
        Ok(self.capture(command).await?.stdout)
    }
    pub(crate) async fn capture(self: &Arc<Self>, command: String) -> Result<Output> {
        let _permit = self.limit.acquire().await?;
        let mut active = self.channel().await?;
        let channel = &mut active.channel;
        let result = timeout(Duration::from_secs(12), async {
            channel.exec(true, command).await?;
            channel.eof().await?;
            let mut out = Vec::new();
            let mut err = Vec::new();
            let mut status = None;
            while let Some(msg) = channel.wait().await {
                match msg {
                    ChannelMsg::Data { data } => {
                        ensure!(
                            out.len() + data.len() <= 1024 * 1024,
                            "Remote command output exceeds 1 MiB"
                        );
                        out.extend_from_slice(&data);
                    }
                    ChannelMsg::ExtendedData { data, .. } => {
                        err.extend(data.iter().take(8192 - err.len()))
                    }
                    ChannelMsg::ExitStatus { exit_status } => status = Some(exit_status),
                    ChannelMsg::ExitSignal { .. } => bail!("Remote command terminated"),
                    ChannelMsg::Failure => bail!("Server rejected remote command"),
                    ChannelMsg::Close => break,
                    _ => {}
                }
            }
            Ok(Output {
                stdout: String::from_utf8_lossy(&out).into_owned(),
                stderr: String::from_utf8_lossy(&err).trim().into(),
                status,
            })
        })
        .await;
        let _ = channel.close().await;
        result?
    }
}

pub(crate) struct Output {
    pub stdout: String,
    pub stderr: String,
    pub status: Option<u32>,
}
// Both direct TCP and a direct-tcpip channel implement this boundary.
async fn handshake<S>(stream: S, verifier: Verifier, host: &HostRecord) -> Result<Client>
where
    S: AsyncRead + AsyncWrite + Unpin + Send + 'static,
{
    let mut config = client::Config::default();
    config.keepalive_interval = Some(Duration::from_secs(15));
    config.keepalive_max = 3;
    let db = verifier.db.clone();
    let mut client = timeout(
        Duration::from_secs(105),
        client::connect_stream(Arc::new(config), stream, verifier),
    )
    .await
    .context("SSH handshake timed out")??;
    timeout(
        Duration::from_secs(30),
        auth::authenticate(&mut client, host, &db),
    )
    .await
    .context("SSH authentication timed out")??;
    Ok(Arc::new(client))
}

pub struct Pool {
    pub(super) forwards: super::forward::Forwards,
    pub(crate) logs: workbench::Logs,
    pub(super) db: Arc<Store>,
    pub(super) events: Arc<dyn Events>,
    slots: Mutex<HashMap<String, Arc<Slot>>>,
    prompts: Arc<Prompts>,
    pub scheduler: Arc<Scheduler>,
    pub terminals: Terminals,
}

impl Pool {
    pub fn new(db: Arc<Store>, events: Arc<dyn Events>) -> Result<Arc<Self>> {
        let scheduler = Arc::new(Scheduler::new(db.clone(), events.clone())?);
        Ok(Arc::new(Self {
            db,
            events,
            scheduler,
            forwards: Default::default(),
            logs: Default::default(),
            slots: Mutex::default(),
            prompts: Arc::default(),
            terminals: Terminals::default(),
        }))
    }

    pub fn states(&self) -> Vec<ConnectionState> {
        self.slots
            .lock()
            .values()
            .map(|s| s.signals.state.borrow().clone())
            .collect()
    }

    pub fn respond(&self, request: &TofuVerifyRequest, accept: bool) -> Result<()> {
        self.prompts.respond(request, accept)
    }

    pub(crate) fn slot(&self, id: &str) -> Result<Arc<Slot>> {
        self.slots
            .lock()
            .get(id)
            .cloned()
            .context("Host is disconnected")
    }

    pub async fn connect(self: &Arc<Self>, id: &str) -> Result<ConnectionState> {
        // Resolve the entire route before starting any workers or waiting on a slot.
        let mut route = self.route(id)?;
        let target = route.remove(0);
        for hop in route.into_iter().rev() {
            let state = self.connect_one(hop).await?;
            ensure!(
                state.status == ConnStatus::Connected,
                "Jump host connection failed: {}",
                state.error_message.unwrap_or_default()
            );
        }
        self.connect_one(target).await
    }

    fn route(&self, id: &str) -> Result<Vec<HostRecord>> {
        let mut route = vec![self.db.host(id)?];
        while let Some(next) = route.last().and_then(|h| h.jump_host_id.as_ref()) {
            ensure!(
                !route.iter().any(|h| &h.id == next),
                "Jump host cycle detected"
            );
            ensure!(route.len() <= 4, "Jump host depth exceeds four hops");
            route.push(self.db.host(next)?);
        }
        Ok(route)
    }
    pub(crate) async fn connected(self: &Arc<Self>, id: &str) -> Result<Arc<Slot>> {
        let state = self.connect(id).await?;
        ensure!(
            state.status == ConnStatus::Connected,
            "{}",
            state
                .error_message
                .unwrap_or_else(|| "Host is disconnected".into())
        );
        self.slot(id)
    }
    async fn connect_one(self: &Arc<Self>, host: HostRecord) -> Result<ConnectionState> {
        let id = host.id.as_str();
        let slot = self
            .slots
            .lock()
            .entry(id.to_owned())
            .or_insert_with(|| Arc::new(Slot::new(id.into(), self.events.clone())))
            .clone();
        let mut state = slot.signals.state.subscribe();
        {
            let mut task = slot.task.lock().await;
            if task.as_ref().is_none_or(|t| t.is_finished()) {
                *slot.parent.lock() = host.jump_host_id.clone();
                slot.signals.status(ConnStatus::Connecting, None);
                let pool = self.clone();
                let worker = slot.clone();
                *task = Some(tokio::spawn(async move {
                    if let Err(e) = pool.run(&worker, host).await {
                        pool.prompts.cancel(&worker.signals.id);
                        worker
                            .signals
                            .status(ConnStatus::Error, Some(e.to_string()));
                    }
                }));
            }
        }
        loop {
            let current = state.borrow_and_update().clone();
            match current.status {
                ConnStatus::Connected | ConnStatus::Error | ConnStatus::Disconnected => {
                    return Ok(current);
                }
                _ => state.changed().await?,
            }
        }
    }

    async fn run(&self, slot: &Arc<Slot>, host: HostRecord) -> Result<()> {
        let mut failures = 0u32;
        let mut reconnect = false;
        loop {
            if reconnect {
                slot.signals.status(ConnStatus::Reconnecting, None);
                sleep(Duration::from_secs(1 << failures.min(5))).await;
                failures = failures.saturating_add(1);
            }
            let start = Instant::now();
            let mut jump_counter = None;
            trait Transport: AsyncRead + AsyncWrite + Unpin + Send {}
            impl<T: AsyncRead + AsyncWrite + Unpin + Send> Transport for T {}
            let stream: Result<Box<dyn Transport>> = async {
                if let Some(id) = &host.jump_host_id {
                    let jump = self.slot(id)?;
                    let active = jump.direct(&host.host, host.port).await?;
                    jump_counter = Some(active.counter);
                    Ok(Box::new(active.channel.into_stream()) as Box<dyn Transport>)
                } else {
                    let socket = timeout(
                        Duration::from_secs(10),
                        TcpStream::connect((host.host.as_str(), host.port)),
                    )
                    .await
                    .context("SSH connection timed out")??;
                    socket.set_nodelay(true)?;
                    Ok(Box::new(socket) as Box<dyn Transport>)
                }
            }
            .await;
            let stream = match stream {
                Ok(s) => s,
                Err(_) if reconnect => continue,
                Err(e) => return Err(e),
            };
            let rtt = start.elapsed().as_millis() as u64;
            let verifier = Verifier {
                signals: slot.signals.clone(),
                db: self.db.clone(),
                host: host.host.clone(),
                port: host.port,
                prompts: self.prompts.clone(),
            };
            // Authentication failures and rejected keys must never be retried automatically.
            let session = handshake(stream, verifier, &host).await?;
            *slot.activity.lock().await = Default::default();
            *slot.client.lock() = Some(session.clone());
            slot.signals.update(|s| {
                s.status = ConnStatus::Connected;
                s.rtt_ms = Some(rtt);
                s.error_message = None;
            });
            self.auto_start(slot).await;
            let connected = Instant::now();
            tokio::select! {
                _=self.scheduler.poll(slot)=>{},
                _=async{while !session.is_closed(){sleep(Duration::from_millis(500)).await;}}=>{},
            }
            slot.client.lock().take();
            drop(jump_counter);
            self.stop_services(&host.id).await;
            self.scheduler.disconnected(&host.id)?;
            if connected.elapsed() >= Duration::from_secs(30) {
                failures = 0;
            }
            reconnect = true;
        }
    }

    pub async fn disconnect(&self, id: &str) -> Result<()> {
        // Stop children first so no reconnect worker is left waiting for a closed jump.
        let mut ids = vec![id.to_owned()];
        {
            let slots = self.slots.lock();
            let mut i = 0;
            while i < ids.len() {
                for (child, slot) in slots.iter() {
                    if slot.parent.lock().as_ref() == Some(&ids[i]) && !ids.contains(child) {
                        ids.push(child.clone());
                    }
                }
                i += 1;
            }
        }
        let mut result = Ok(());
        for child in ids.into_iter().rev() {
            result = result.and(self.disconnect_one(&child).await);
        }
        result
    }

    async fn disconnect_one(&self, id: &str) -> Result<()> {
        let Ok(slot) = self.slot(id) else {
            return Ok(());
        };
        let mut task = slot.task.lock().await;
        if let Some(t) = task.take() {
            t.abort();
            let _ = t.await;
        }
        let session = slot.client.lock().take();
        *slot.parent.lock() = None;
        self.stop_services(id).await;
        self.prompts.cancel(id);
        if let Some(session) = session {
            let _ = timeout(
                Duration::from_secs(2),
                session.disconnect(Disconnect::ByApplication, "", ""),
            )
            .await;
        }
        slot.signals.status(ConnStatus::Disconnected, None);
        self.scheduler.disconnected(id)
    }

    async fn stop_services(&self, id: &str) {
        self.stop_logs(Some(id)).await;
        self.stop_forwards(id).await;
    }
    pub async fn shutdown(&self) {
        for state in self.states() {
            if state.status == ConnStatus::Disconnected {
                continue;
            }
            let _ = self.disconnect(&state.host_id).await;
        }
    }
    pub async fn delete(&self, id: &str) -> Result<()> {
        self.disconnect(id).await?;
        self.db.delete(id)?;
        self.slots.lock().remove(id);
        Ok(())
    }
}

impl Slot {
    pub(super) fn online(&self) -> bool {
        self.client.lock().as_ref().is_some_and(|c| !c.is_closed())
    }
}

#[test]
fn jump_route_rejects_cycles_and_fifth_hop() -> Result<()> {
    struct Silent;
    impl Events for Silent {
        fn metrics(&self, _: HostMetrics) {}
        fn connection(&self, _: ConnectionState) {}
        fn tofu(&self, _: TofuVerifyRequest) {}
    }
    let db = Arc::new(Store::open(":memory:")?);
    let pool = Pool::new(db.clone(), Arc::new(Silent))?;
    let add = |id: &str, jump: Option<&str>| -> Result<()> {
        db.save(vec![serde_json::from_value(serde_json::json!({"id":id,"name":id,"host":"localhost","port":22,"groupName":"","username":"test","authType":"agent","jumpHostId":jump}))?])?;
        Ok(())
    };
    add("a", Some("b"))?;
    add("b", Some("a"))?;
    assert!(pool.route("a").unwrap_err().to_string().contains("cycle"));
    for (id, parent) in [("b", "c"), ("c", "d"), ("d", "e")] {
        add(id, Some(parent))?;
    }
    add("e", None)?;
    assert_eq!(pool.route("a")?.len(), 5);
    add("e", Some("f"))?;
    assert!(pool.route("a").unwrap_err().to_string().contains("depth"));
    Ok(())
}
