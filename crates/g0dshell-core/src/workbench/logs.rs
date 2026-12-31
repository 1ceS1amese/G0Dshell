use super::*;
use parking_lot::Mutex;
use russh::{ChannelMsg, Sig};
use std::{collections::HashMap, time::Duration};
use tokio::{
    sync::oneshot,
    task::JoinHandle,
    time::{MissedTickBehavior, interval, timeout},
};
use uuid::Uuid;

#[derive(Default, Clone)]
pub(crate) struct Logs(Arc<Mutex<HashMap<String, Stream>>>);
struct Stream {
    host: String,
    stop: oneshot::Sender<()>,
    task: JoinHandle<()>,
}
struct Batch<F> {
    send: F,
    stream_id: String,
    lines: Vec<String>,
    partial: [Vec<u8>; 2],
    size: usize,
}
impl<F: Fn(LogStreamChunk) -> bool> Batch<F> {
    fn push(&mut self, index: usize, bytes: &[u8]) -> bool {
        let buf = &mut self.partial[index];
        let previous = buf.len();
        buf.extend_from_slice(bytes);
        let mut start = 0;
        for (i, &byte) in buf.iter().enumerate().skip(previous) {
            if byte == b'\n' {
                self.lines.push(
                    String::from_utf8_lossy(&buf[start..i])
                        .trim_end_matches('\r')
                        .into(),
                );
                start = i + 1;
            }
        }
        self.size += start;
        buf.drain(..start);
        buf.len() <= 1024 * 1024 && (self.size < 16 * 1024 || self.flush(false, None))
    }
    fn flush(&mut self, closed: bool, error: Option<String>) -> bool {
        if closed {
            for buf in &self.partial {
                if !buf.is_empty() {
                    self.lines.push(String::from_utf8_lossy(buf).into_owned());
                }
            }
        } else if self.lines.is_empty() {
            return true;
        }
        self.size = 0;
        (self.send)(LogStreamChunk {
            stream_id: self.stream_id.clone(),
            lines: std::mem::take(&mut self.lines),
            closed,
            error,
        })
    }
}

impl Pool {
    pub async fn wb_stream_journal(
        self: &Arc<Self>,
        host: &str,
        unit: &str,
        tail: u32,
        use_sudo: bool,
        send: impl Fn(LogStreamChunk) -> bool + Send + 'static,
    ) -> Result<LogStreamInfo> {
        let cmd = format!(
            "exec {}journalctl -u {} -n '{tail}' -f --no-pager",
            sudo(use_sudo),
            unit_arg(unit)?
        );
        self.stream(host, cmd, send).await
    }
    pub async fn wb_stream_container_logs(
        self: &Arc<Self>,
        host: &str,
        runtime: &str,
        id: &str,
        tail: u32,
        use_sudo: bool,
        send: impl Fn(LogStreamChunk) -> bool + Send + 'static,
    ) -> Result<LogStreamInfo> {
        let (runtime, container) = container_args(runtime, id)?;
        self.stream(
            host,
            format!(
                "exec {}{runtime} logs --tail '{tail}' -f {container}",
                sudo(use_sudo)
            ),
            send,
        )
        .await
    }
    async fn stream(
        self: &Arc<Self>,
        host: &str,
        cmd: String,
        send: impl Fn(LogStreamChunk) -> bool + Send + 'static,
    ) -> Result<LogStreamInfo> {
        let slot = self.connected(host).await?;
        let permit = slot
            .log_limit
            .clone()
            .try_acquire_owned()
            .map_err(|_| anyhow::anyhow!("Stop the current log stream first"))?;
        let active = slot.channel().await?;
        let mut channel = active.channel;
        channel.exec(true, script::posix(&cmd)).await?;
        let id = Uuid::new_v4().to_string();
        let info = LogStreamInfo {
            stream_id: id.clone(),
            host_id: host.into(),
        };
        let (stop, mut stopped) = oneshot::channel();
        let logs = self.logs.clone();
        let mut registry = self.logs.0.lock();
        let task = tokio::spawn(async move {
            let _counter = active.counter;
            let mut batch = Batch {
                stream_id: id.clone(),
                send,
                lines: vec![],
                partial: Default::default(),
                size: 0,
            };
            let mut tick = interval(Duration::from_millis(32));
            tick.set_missed_tick_behavior(MissedTickBehavior::Skip);
            let mut error = None;
            let mut cancel = true;
            loop {
                tokio::select! {
                    biased;
                    _ = &mut stopped => break,
                    _ = tick.tick() => if !batch.flush(false, None) { break },
                    msg = channel.wait() => match msg {
                        Some(ChannelMsg::Data { data }) => if !batch.push(0, &data) { break },
                        Some(ChannelMsg::ExtendedData { data, .. }) => if !batch.push(1, &data) { break },
                        Some(ChannelMsg::ExitStatus { exit_status }) if exit_status != 0 => {
                            error = Some(format!("Remote log command exited with status {exit_status}"));
                        }
                        Some(ChannelMsg::ExitSignal { .. } | ChannelMsg::Failure) => {
                            error = Some("Remote log command rejected or terminated".into());
                            break;
                        }
                        Some(ChannelMsg::Close) | None => {
                            cancel = false;
                            break;
                        }
                        _ => {}
                    }
                }
            }
            if batch.partial.iter().any(|v| v.len() > 1024 * 1024) {
                error = Some("Log line exceeds 1 MiB".into());
            }
            if cancel {
                let _ = timeout(Duration::from_secs(2), async {
                    let _ = channel.signal(Sig::TERM).await;
                    let _ = channel.eof().await;
                    let _ = channel.close().await;
                })
                .await;
            }
            batch.flush(true, error);
            drop(permit);
            logs.0.lock().remove(&id);
        });
        registry.insert(
            info.stream_id.clone(),
            Stream {
                host: host.into(),
                stop,
                task,
            },
        );
        Ok(info)
    }
    pub async fn wb_stop_log_stream(&self, id: &str) -> Result<()> {
        let stream = self.logs.0.lock().remove(id);
        if let Some(stream) = stream {
            let _ = stream.stop.send(());
            stream.task.await?;
        }
        Ok(())
    }
    pub async fn stop_logs(&self, host: Option<&str>) {
        let ids: Vec<_> = self
            .logs
            .0
            .lock()
            .iter()
            .filter(|(_, v)| host.is_none_or(|h| h == v.host))
            .map(|(id, _)| id.clone())
            .collect();
        for id in ids {
            let _ = self.wb_stop_log_stream(&id).await;
        }
    }
}

#[test]
fn batches_split_utf8_and_final_partial_line() {
    let sent = Mutex::new(vec![]);
    let mut b = Batch {
        stream_id: "s".into(),
        send: |v| {
            sent.lock().push(v);
            true
        },
        lines: vec![],
        partial: Default::default(),
        size: 0,
    };
    b.push(0, b"a\r\n\xc3");
    b.push(0, b"\xa9\nlast");
    assert!(sent.lock().is_empty());
    b.flush(true, None);
    assert_eq!(sent.lock()[0].lines, ["a", "\u{e9}", "last"]);
}
