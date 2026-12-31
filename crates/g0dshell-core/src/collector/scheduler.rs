use super::{ServerBox, TelemetryCollector};
use crate::{
    AppSettings, HostMetrics,
    ssh::{Events, pool::Slot},
    store::Store,
};
use anyhow::Result;
use parking_lot::Mutex;
use std::{
    collections::{HashMap, HashSet},
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::{sync::watch, time::sleep};

#[derive(Clone)]
struct View {
    native: bool,
    visible: bool,
    view: String,
    host: Option<String>,
    settings: AppSettings,
}

impl View {
    fn interval(&self, id: &str) -> Option<Duration> {
        if !self.native || !self.visible {
            return None;
        }
        let secs = match self.view.as_str() {
            "dashboard" => self.settings.dashboard_poll_sec,
            "workbench" | "host" if self.host.as_deref() == Some(id) => {
                self.settings.workbench_poll_sec
            }
            _ => return None,
        };
        Some(Duration::from_secs(secs.max(1) as u64))
    }
}

#[derive(Default)]
struct Cache {
    live: HashMap<String, HostMetrics>,
    dirty: HashSet<String>,
}

pub struct Scheduler {
    db: Arc<Store>,
    events: Arc<dyn Events>,
    view: watch::Sender<View>,
    cache: Mutex<Cache>,
}

impl Scheduler {
    pub fn new(db: Arc<Store>, events: Arc<dyn Events>) -> Result<Self> {
        let settings = db.settings()?;
        Ok(Self {
            db,
            events,
            cache: Mutex::default(),
            view: watch::channel(View {
                native: true,
                visible: true,
                view: "dashboard".into(),
                host: None,
                settings,
            })
            .0,
        })
    }

    pub fn native_visibility(&self, visible: bool) {
        self.view.send_if_modified(|v| {
            let changed = v.native != visible;
            v.native = visible;
            changed
        });
    }

    pub fn visibility(&self, visible: bool, view: String, host: Option<String>) {
        self.view.send_if_modified(|v| {
            if (v.visible, &v.view, &v.host) == (visible, &view, &host) {
                return false;
            }
            v.visible = visible;
            v.view = view;
            v.host = host;
            true
        });
    }

    pub fn settings(&self, s: AppSettings) {
        self.view.send_modify(|v| v.settings = s);
    }

    pub fn minimize_to_tray(&self) -> bool {
        self.view.borrow().settings.minimize_to_tray
    }

    pub fn is_visible(&self) -> bool {
        let view = self.view.borrow();
        view.visible && view.native
    }

    pub fn latest(&self) -> Vec<HostMetrics> {
        self.cache.lock().live.values().cloned().collect()
    }

    pub fn flush(&self) -> Result<()> {
        let mut cache = self.cache.lock();
        let frames: Vec<_> = cache
            .dirty
            .iter()
            .filter_map(|id| cache.live.get(id).cloned())
            .collect();
        self.db.flush(&frames)?;
        cache.dirty.clear();
        Ok(())
    }

    pub(crate) fn disconnected(&self, id: &str) -> Result<()> {
        let mut cache = self.cache.lock();
        if cache.dirty.contains(id)
            && let Some(frame) = cache.live.get(id)
        {
            self.db.flush(std::slice::from_ref(frame))?;
        }
        cache.live.remove(id);
        cache.dirty.remove(id);
        Ok(())
    }

    pub async fn periodic(self: Arc<Self>) {
        loop {
            sleep(Duration::from_secs(45)).await;
            if self.flush().is_err() {
                eprintln!("Snapshot flush failed. Retrying at the next interval.");
            }
        }
    }

    pub(crate) async fn poll(&self, slot: &Arc<Slot>) {
        let mut view = self.view.subscribe();
        let id = slot.id();
        let mut collector: Box<dyn TelemetryCollector> = Box::<ServerBox>::default();
        let mut first = true;
        loop {
            let interval = view.borrow_and_update().interval(id);
            if let Some(period) = interval {
                let command = collector.command();
                // A visibility change cancels both the pending delay and exec.
                let output = tokio::select! {
                    biased;
                    _=view.changed()=>continue,
                    result=slot.exec(command)=>result,
                };
                let mut delay = period;
                if let Ok(raw) = output
                    && let Ok(frame) = collector.parse(id, &raw, Instant::now())
                {
                    {
                        let mut cache = self.cache.lock();
                        cache.live.insert(id.clone(), frame.clone());
                        cache.dirty.insert(id.clone());
                    }
                    self.events.metrics(frame);
                    if first {
                        delay = Duration::from_millis(500);
                        first = false;
                    }
                }
                tokio::select! {_=view.changed()=>{},_=sleep(delay)=>{}}
            } else {
                let _ = view.changed().await;
            }
        }
    }
}

#[test]
fn visibility_requires_both_sources_and_active_host() {
    let mut v = View {
        native: true,
        visible: true,
        view: "dashboard".into(),
        host: None,
        settings: AppSettings::default(),
    };
    assert_eq!(v.interval("a"), Some(Duration::from_secs(4)));
    v.view = "workbench".into();
    v.host = Some("a".into());
    assert_eq!(v.interval("a"), Some(Duration::from_secs(2)));
    assert_eq!(v.interval("b"), None);
    v.native = false;
    assert_eq!(v.interval("a"), None);
    v.native = true;
    v.visible = false;
    assert_eq!(v.interval("a"), None);
}
