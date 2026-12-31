use super::{Events, Pool, pool::Slot};
use crate::*;
use anyhow::{Result, ensure};
use parking_lot::Mutex;
use std::{collections::HashMap, sync::Arc};
use tokio::{
    io::copy_bidirectional,
    net::TcpListener,
    sync::oneshot,
    task::{JoinHandle, JoinSet},
};

#[derive(Default)]
pub(super) struct Forwards {
    changes: tokio::sync::Mutex<()>,
    items: Mutex<HashMap<String, Listener>>,
}
struct Listener {
    state: Arc<Mutex<PortForwardState>>,
    worker: Option<(oneshot::Sender<()>, JoinHandle<()>)>,
}
fn publish(
    events: &dyn Events,
    state: &Mutex<PortForwardState>,
    change: impl FnOnce(&mut PortForwardState),
) {
    let mut s = state.lock();
    change(&mut s);
    let snapshot = s.clone();
    drop(s);
    events.forward_state(snapshot);
}

impl Forwards {
    async fn remove(&self, id: &str) {
        let old = self.items.lock().remove(id);
        if let Some(Listener {
            worker: Some((stop, task)),
            ..
        }) = old
        {
            let _ = stop.send(());
            let _ = task.await;
        }
    }
}

impl Pool {
    pub fn get_port_forward_states(&self) -> Vec<PortForwardState> {
        self.forwards
            .items
            .lock()
            .values()
            .map(|entry| entry.state.lock().clone())
            .collect()
    }
    pub async fn upsert_port_forward(&self, input: PortForwardInput) -> Result<PortForwardPreset> {
        let _guard = self.forwards.changes.lock().await;
        let preset = self.db.upsert_port_forward(input)?;
        self.forwards.remove(&preset.id).await;
        if preset.auto_start
            && let Ok(slot) = self.slot(&preset.host_id)
            && slot.online()
        {
            let _ = self.listen(slot, preset.clone()).await;
        }
        Ok(preset)
    }
    pub async fn delete_port_forward(&self, id: &str) -> Result<()> {
        let _guard = self.forwards.changes.lock().await;
        self.db.delete_port_forward(id)?;
        self.forwards.remove(id).await;
        Ok(())
    }
    pub async fn start_port_forward(self: &Arc<Self>, id: &str) -> Result<PortForwardState> {
        let host = self.db.preset(id)?.host_id;
        let slot = self.connected(&host).await?;
        let _guard = self.forwards.changes.lock().await;
        let p = self.db.preset(id)?;
        ensure!(p.host_id == host, "Preset changed while connecting");
        self.listen(slot, p).await
    }
    pub async fn stop_port_forward(&self, id: &str) -> Result<()> {
        let _guard = self.forwards.changes.lock().await;
        self.forwards.remove(id).await;
        Ok(())
    }
    pub(super) async fn stop_forwards(&self, host: &str) {
        let _guard = self.forwards.changes.lock().await;
        for state in self.get_port_forward_states() {
            if state.host_id == host {
                self.forwards.remove(&state.preset_id).await;
            }
        }
    }
    pub(super) async fn auto_start(&self, slot: &Arc<Slot>) {
        let _guard = self.forwards.changes.lock().await;
        if let Ok(presets) = self.db.list_port_forwards(Some(slot.id())) {
            for p in presets.into_iter().filter(|p| p.auto_start) {
                let _ = self.listen(slot.clone(), p).await;
            }
        }
    }
    async fn listen(&self, slot: Arc<Slot>, p: PortForwardPreset) -> Result<PortForwardState> {
        ensure!(slot.online(), "SSH host disconnected");
        if let Some(entry) = self.forwards.items.lock().get(&p.id) {
            let current = entry.state.lock().clone();
            if current.active {
                return Ok(current);
            }
        }
        self.forwards.remove(&p.id).await;
        let mut initial = PortForwardState {
            host_id: p.host_id.clone(),
            preset_id: p.id.clone(),
            active: false,
            active_connections: 0,
            error_message: None,
        };
        let listener = match TcpListener::bind((p.local_host.as_str(), p.local_port)).await {
            Ok(l) => l,
            Err(e) => {
                initial.error_message = Some(e.to_string());
                self.forwards.items.lock().insert(
                    p.id,
                    Listener {
                        state: Arc::new(Mutex::new(initial.clone())),
                        worker: None,
                    },
                );
                self.events.forward_state(initial);
                return Err(e.into());
            }
        };
        initial.active = true;
        let state = Arc::new(Mutex::new(initial.clone()));
        let status = state.clone();
        let events = self.events.clone();
        let (stop, mut stopped) = oneshot::channel();
        events.forward_state(initial.clone());
        let task = tokio::spawn(async move {
            let mut connections = JoinSet::<Result<()>>::new();
            loop {
                tokio::select! {
                    _ = &mut stopped => break,
                    Some(result) = connections.join_next(), if !connections.is_empty() => {
                        publish(&*events, &status, |s| {
                            s.active_connections = s.active_connections.saturating_sub(1);
                            s.error_message = match result {
                                Ok(Ok(())) => None,
                                Ok(Err(e)) => Some(e.to_string()),
                                Err(e) => Some(e.to_string()),
                            };
                        });
                    }
                    accepted = listener.accept() => {
                        let (mut socket, _) = match accepted {
                            Ok(pair) => pair,
                            Err(e) => {
                                publish(&*events, &status, |s| s.error_message = Some(e.to_string()));
                                break;
                            }
                        };
                        let slot = slot.clone();
                        let remote = p.remote_host.clone();
                        connections.spawn(async move {
                            let active = slot.direct(&remote, p.remote_port).await?;
                            let mut stream = active.channel.into_stream();
                            copy_bidirectional(&mut socket, &mut stream).await?;
                            Ok(())
                        });
                        publish(&*events, &status, |s| {
                            s.active_connections += 1;
                            s.error_message = None;
                        });
                    }
                }
            }
            drop(listener);
            connections.shutdown().await;
            publish(&*events, &status, |s| {
                s.active = false;
                s.active_connections = 0;
            });
        });
        self.forwards.items.lock().insert(
            p.id,
            Listener {
                state,
                worker: Some((stop, task)),
            },
        );
        Ok(initial)
    }
}
