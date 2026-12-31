use super::Pool;
use crate::{PtyOutputChunk, TerminalSessionInfo};
use anyhow::{Context, Result, bail, ensure};
use base64::{Engine, engine::general_purpose::STANDARD};
use parking_lot::Mutex;
use russh::{ChannelMsg, ChannelWriteHalf, client::Msg};
use std::{collections::HashMap, sync::Arc, time::Duration};
use tokio::time::{MissedTickBehavior, interval, timeout};
use uuid::Uuid;

const BATCH: usize = 16 * 1024;
type Writer = Arc<ChannelWriteHalf<Msg>>;

#[derive(Default, Clone)]
pub struct Terminals(Arc<Mutex<HashMap<String, Writer>>>);

impl Terminals {
    fn get(&self, id: &str) -> Result<Writer> {
        self.0.lock().get(id).cloned().context("Terminal closed")
    }

    pub async fn write(&self, id: &str, data: &str) -> Result<()> {
        let bytes = STANDARD
            .decode(data)
            .context("Invalid terminal input encoding")?;
        Ok(self.get(id)?.data_bytes(bytes).await?)
    }

    pub async fn resize(&self, id: &str, cols: u32, rows: u32) -> Result<()> {
        ensure!(cols > 0 && rows > 0, "Invalid terminal dimensions");
        Ok(self.get(id)?.window_change(cols, rows, 0, 0).await?)
    }

    pub async fn close(&self, id: &str) -> Result<()> {
        let writer = self.0.lock().remove(id);
        if let Some(w) = writer {
            w.close().await?;
        }
        Ok(())
    }
}

struct Batch<F> {
    id: String,
    send: F,
    buffer: Vec<u8>,
}
impl<F: Fn(PtyOutputChunk) -> bool> Batch<F> {
    fn push(&mut self, mut bytes: &[u8]) -> bool {
        while !bytes.is_empty() {
            let n = (BATCH - self.buffer.len()).min(bytes.len());
            self.buffer.extend_from_slice(&bytes[..n]);
            bytes = &bytes[n..];
            if self.buffer.len() == BATCH && !self.flush(false, None) {
                return false;
            }
        }
        true
    }
    fn flush(&mut self, closed: bool, exit_status: Option<u32>) -> bool {
        if self.buffer.is_empty() && !closed {
            return true;
        }
        let data_b64 = STANDARD.encode(&self.buffer);
        self.buffer.clear();
        (self.send)(PtyOutputChunk {
            session_id: self.id.clone(),
            data_b64,
            closed,
            exit_status,
        })
    }
}

impl Pool {
    pub async fn open_terminal(
        self: &Arc<Self>,
        id: &str,
        cols: u32,
        rows: u32,
        send: impl Fn(PtyOutputChunk) -> bool + Send + 'static,
    ) -> Result<TerminalSessionInfo> {
        ensure!(cols > 0 && rows > 0, "Invalid terminal dimensions");
        let state = self.connect(id).await?;
        ensure!(
            state.status == crate::ConnStatus::Connected,
            "{}",
            state
                .error_message
                .unwrap_or_else(|| "SSH disconnected".into())
        );
        let active = self.slot(id)?.channel().await?;
        let (mut read, write) = active.channel.split();
        let mut batch = Batch {
            id: Uuid::new_v4().to_string(),
            send,
            buffer: Vec::with_capacity(BATCH),
        };
        let opened = timeout(Duration::from_secs(12), async {
            write
                .request_pty(true, "xterm-256color", cols, rows, 0, 0, &[])
                .await?;
            let mut pty = false;
            loop {
                match read.wait().await {
                    Some(ChannelMsg::Success) if !pty => {
                        pty = true;
                        write.request_shell(true).await?;
                    }
                    Some(ChannelMsg::Success) => break Ok(()),
                    Some(ChannelMsg::Data { data } | ChannelMsg::ExtendedData { data, .. }) => {
                        ensure!(batch.push(&data), "Terminal listener closed")
                    }
                    Some(ChannelMsg::Failure | ChannelMsg::Close | ChannelMsg::Eof) | None => {
                        bail!("Server rejected terminal request")
                    }
                    _ => {}
                }
            }
        })
        .await
        .context("Terminal setup timed out")
        .and_then(|r| r);
        if let Err(e) = opened {
            let _ = write.close().await;
            return Err(e);
        }
        let info = TerminalSessionInfo {
            session_id: batch.id.clone(),
            host_id: id.into(),
        };
        let terminals = self.terminals.clone();
        terminals.0.lock().insert(batch.id.clone(), Arc::new(write));
        tokio::spawn(async move {
            let _counter = active.counter;
            let mut tick = interval(Duration::from_millis(12));
            tick.set_missed_tick_behavior(MissedTickBehavior::Skip);
            let mut status = None;
            loop {
                tokio::select! {
                    _=tick.tick()=>if !batch.flush(false,None){break},
                    msg=read.wait()=>match msg{
                        Some(ChannelMsg::Data{data}|ChannelMsg::ExtendedData{data,..})=>if !batch.push(&data){break},
                        Some(ChannelMsg::ExitStatus{exit_status})=>status=Some(exit_status),
                        Some(ChannelMsg::Close|ChannelMsg::Failure)|None=>break,
                        _=>{}
                    }
                }
            }
            batch.flush(true, status);
            let _ = terminals.close(&batch.id).await;
        });
        Ok(info)
    }
}

#[test]
fn batches_arbitrary_vt_bytes_and_final_status() {
    let output = Mutex::new(vec![]);
    let mut batch = Batch {
        id: "s".into(),
        send: |v| {
            output.lock().push(v);
            true
        },
        buffer: vec![],
    };
    batch.push(&[0x1b, 0x00]);
    batch.push(&vec![0xff; BATCH * 2]);
    batch.flush(true, Some(7));
    let out = output.lock();
    assert_eq!(out.len(), 3);
    assert_eq!(STANDARD.decode(&out[0].data_b64).unwrap().len(), BATCH);
    assert_eq!(STANDARD.decode(&out[2].data_b64).unwrap(), vec![255, 255]);
    assert!(out[2].closed);
    assert_eq!(out[2].exit_status, Some(7));
}
