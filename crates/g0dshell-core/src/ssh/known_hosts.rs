use super::pool::Signals;
use crate::{ConnStatus, TofuVerifyRequest, store::Store};
use anyhow::{Context, Result, bail, ensure};
use parking_lot::Mutex;
use russh::{
    client,
    keys::{HashAlg, PublicKeyBase64, PublicKeyOrCertificate, known_hosts::known_host_keys_path},
};
use std::{collections::HashMap, sync::Arc, time::Duration};
use tokio::sync::oneshot;

type Pending = (TofuVerifyRequest, oneshot::Sender<bool>);

#[derive(Default)]
pub(super) struct Prompts(Mutex<HashMap<String, Pending>>);

impl Prompts {
    pub fn respond(&self, q: &TofuVerifyRequest, accept: bool) -> Result<()> {
        let mut map = self.0.lock();
        let (expected, _) = map.get(&q.host_id).context("No pending host key request")?;
        ensure!(
            expected.host_port == q.host_port
                && expected.key_type == q.key_type
                && expected.fingerprint == q.fingerprint
                && expected.public_key_b64 == q.public_key_b64
                && !expected.mismatch,
            "Host key request does not match"
        );
        let (_, tx) = map.remove(&q.host_id).unwrap();
        tx.send(accept)
            .map_err(|_| anyhow::anyhow!("Host key request expired"))
    }

    pub fn cancel(&self, id: &str) {
        self.0.lock().remove(id);
    }
}

pub(super) struct Verifier {
    pub db: Arc<Store>,
    pub signals: Arc<Signals>,
    pub prompts: Arc<Prompts>,
    pub host: String,
    pub port: u16,
}

impl client::Handler for Verifier {
    type Error = anyhow::Error;
    async fn check_server_key(&mut self, identity: &PublicKeyOrCertificate) -> Result<bool> {
        let PublicKeyOrCertificate::PublicKey { key, .. } = identity else {
            bail!("SSH host certificates unsupported")
        };
        let host = self.host.to_ascii_lowercase();
        let host_port = if host.contains(':') {
            format!("[{host}]:{}", self.port)
        } else {
            format!("{host}:{}", self.port)
        };
        let mut q = TofuVerifyRequest {
            host_id: self.signals.id.clone(),
            host_port,
            key_type: key.algorithm().to_string(),
            fingerprint: key.fingerprint(HashAlg::Sha256).to_string(),
            public_key_b64: key.public_key_base64(),
            mismatch: false,
            previous_fingerprint: None,
        };

        let local = self
            .db
            .known_hosts()?
            .into_iter()
            .find(|r| r.host_port == q.host_port);
        let path = dirs::home_dir()
            .context("Missing home directory")?
            .join(".ssh/known_hosts");
        if path.try_exists()? {
            std::fs::File::open(&path)?;
        }
        let external = known_host_keys_path(&host, self.port, path)?;
        if let Some(saved) = &local
            && saved.public_key_b64 != q.public_key_b64
        {
            q.previous_fingerprint = Some(saved.fingerprint.clone());
        } else if !external.is_empty()
            && !external
                .iter()
                .any(|(_, old)| old.key_data() == key.key_data())
        {
            let old = external
                .iter()
                .find(|(_, old)| old.algorithm() == key.algorithm())
                .unwrap_or(&external[0]);
            q.previous_fingerprint = Some(old.1.fingerprint(HashAlg::Sha256).to_string());
        }
        if q.previous_fingerprint.is_some() {
            q.mismatch = true;
            self.signals.events.tofu(q);
            bail!("SSH host key changed. Connection blocked")
        }
        if local.is_none() && external.is_empty() {
            let (tx, rx) = oneshot::channel();
            self.prompts
                .0
                .lock()
                .insert(q.host_id.clone(), (q.clone(), tx));
            self.signals.status(ConnStatus::VerifyingHostKey, None);
            self.signals.events.tofu(q.clone());
            let accepted = tokio::time::timeout(Duration::from_secs(90), rx).await;
            self.prompts.cancel(&q.host_id);
            ensure!(
                matches!(accepted, Ok(Ok(true))),
                "SSH host key rejected or expired"
            );
        }
        self.db.trust(&q)?;
        Ok(true)
    }
}

#[test]
fn reject_forged_or_changed_key() -> Result<()> {
    let prompts = Prompts::default();
    let mut q = TofuVerifyRequest {
        host_id: "a".into(),
        host_port: "a:22".into(),
        fingerprint: "first".into(),
        key_type: "ssh-ed25519".into(),
        public_key_b64: "original".into(),
        mismatch: false,
        previous_fingerprint: None,
    };
    let db = Store::open(":memory:")?;
    let (tx, mut rx) = oneshot::channel();
    prompts.0.lock().insert("a".into(), (q.clone(), tx));
    db.trust(&q)?;
    q.public_key_b64 = "replacement".into();
    assert!(prompts.respond(&q, true).is_err());
    assert!(db.trust(&q).is_err());
    q.public_key_b64 = "original".into();
    prompts.respond(&q, false)?;
    assert!(!rx.try_recv()?);
    assert_eq!(db.known_hosts()?[0].public_key_b64, "original");
    db.forget("a:22")?;
    assert!(db.known_hosts()?.is_empty());
    Ok(())
}
