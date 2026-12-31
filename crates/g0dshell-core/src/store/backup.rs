use super::{
    Store, crypto,
    db::{HOST_COLUMNS, host_row},
};
use crate::*;
use aes_gcm::{Aes256Gcm, KeyInit, Nonce, aead::Aead};
use anyhow::{Result, anyhow, ensure};
use base64::{Engine, engine::general_purpose::STANDARD};
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

#[derive(Serialize, Deserialize)]
struct Envelope {
    version: u8,
    salt: String,
    nonce: String,
    ciphertext: String,
}
#[derive(Serialize, Deserialize)]
struct Vault {
    hosts: Vec<(HostRecord, Option<Zeroizing<String>>)>,
    known_hosts: Vec<KnownHostRecord>,
    forwards: Vec<PortForwardPreset>,
    #[serde(default)]
    snippets: Vec<SnippetRecord>,
    settings: Option<AppSettings>,
}

// Version 1 fixes Argon2id v1.3 parameters so untrusted envelopes cannot set resource limits.
fn cipher(pass: &str, salt: &[u8; 16]) -> Result<Aes256Gcm> {
    ensure!(
        pass.chars().count() >= 8 && !pass.trim().is_empty(),
        "Use a passphrase of at least eight characters"
    );
    let mut key = Zeroizing::new([0u8; 32]);
    let params = argon2::Params::new(65536, 3, 1, Some(32))
        .map_err(|_| anyhow!("Invalid backup parameters"))?;
    argon2::Argon2::new(argon2::Algorithm::Argon2id, argon2::Version::V0x13, params)
        .hash_password_into(pass.as_bytes(), salt, &mut *key)
        .map_err(|_| anyhow!("Backup key derivation failed"))?;
    Ok(Aes256Gcm::new((&*key).into()))
}

impl Store {
    fn vault(&self) -> Result<Vault> {
        let mut db = self.0.lock();
        let tx = db.transaction()?;
        let mut hosts = Vec::new();
        let sql = format!("{HOST_COLUMNS},secret_enc FROM hosts");
        for row in tx
            .prepare(&sql)?
            .query_map([], |r| Ok((host_row(r)?, r.get::<_, Option<Vec<u8>>>(16)?)))?
        {
            let (host, blob) = row?;
            let secret = blob.map(|b| crypto::decrypt(&host.id, &b)).transpose()?;
            hosts.push((host, secret));
        }
        let settings: Option<String> = tx
            .query_row(
                "SELECT value_json FROM app_settings WHERE key='settings'",
                [],
                |row| row.get(0),
            )
            .optional()?;
        Ok(Vault {
            hosts,
            known_hosts: Self::known_rows(&tx)?,
            forwards: Self::forward_rows(&tx, None)?,
            snippets: Self::snippet_rows(&tx)?,
            settings: settings.map(|s| serde_json::from_str(&s)).transpose()?,
        })
    }

    pub fn export_encrypted_backup(&self, passphrase: String) -> Result<String> {
        let pass = Zeroizing::new(passphrase);
        let salt: [u8; 16] = rand::random();
        let nonce: [u8; 12] = rand::random();
        let cipher = cipher(&pass, &salt)?;
        let bytes = Zeroizing::new(serde_json::to_vec(&self.vault()?)?);
        let sealed = cipher
            .encrypt(&Nonce::from(nonce), bytes.as_slice())
            .map_err(|_| anyhow!("Backup encryption failed"))?;
        Ok(serde_json::to_string(&Envelope {
            version: 1,
            salt: STANDARD.encode(salt),
            nonce: STANDARD.encode(nonce),
            ciphertext: STANDARD.encode(sealed),
        })?)
    }

    pub fn import_encrypted_backup(
        &self,
        backup_json: String,
        passphrase: String,
        replace_existing: bool,
    ) -> Result<BackupImportSummary> {
        let pass = Zeroizing::new(passphrase);
        let e: Envelope = serde_json::from_str(&backup_json)?;
        ensure!(e.version == 1, "Unsupported backup version");
        let salt: [u8; 16] = STANDARD
            .decode(e.salt)?
            .try_into()
            .map_err(|_| anyhow!("Invalid salt"))?;
        let nonce: [u8; 12] = STANDARD
            .decode(e.nonce)?
            .try_into()
            .map_err(|_| anyhow!("Invalid nonce"))?;
        let bytes = Zeroizing::new(
            cipher(&pass, &salt)?
                .decrypt(
                    &Nonce::from(nonce),
                    STANDARD.decode(e.ciphertext)?.as_slice(),
                )
                .map_err(|_| anyhow!("Wrong passphrase or damaged backup"))?,
        );
        let vault: Vault =
            serde_json::from_slice(&bytes).map_err(|_| anyhow!("Invalid backup contents"))?;
        self.restore(vault, replace_existing)
    }

    fn restore(&self, vault: Vault, replace: bool) -> Result<BackupImportSummary> {
        let mut db = self.0.lock();
        let tx = db.transaction()?;
        if replace {
            tx.execute_batch(
                "DELETE FROM hosts; DELETE FROM known_hosts; DELETE FROM snippets;
                              DELETE FROM app_settings WHERE key='settings';",
            )?;
        }
        let mut summary = BackupImportSummary {
            hosts_imported: 0,
            known_hosts_imported: 0,
            port_forwards_imported: 0,
            snippets_imported: 0,
            settings_restored: false,
        };
        for (h, secret) in vault.hosts {
            ensure!(
                h.has_secret == secret.is_some()
                    && !h.id.is_empty()
                    && !h.host.is_empty()
                    && !h.host.contains(char::is_whitespace)
                    && h.port != 0
                    && !h.username.trim().is_empty(),
                "Invalid host in backup"
            );
            let blob = secret.map(|s| crypto::encrypt(&h.id, &s)).transpose()?;
            summary.hosts_imported += tx.execute(
                "INSERT INTO hosts(id,name,group_name,host,port,username,auth_type,secret_enc,
                    key_path,jump_host_id,expires_at,billing_note,tags_json,sort_order,created_at,updated_at)
                 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
                params![
                    h.id, h.name, h.group_name, h.host, h.port, h.username,
                    serde_json::to_string(&h.auth_type)?, blob, h.key_path, h.jump_host_id,
                    h.expires_at, h.billing_note, serde_json::to_string(&h.tags)?, h.sort_order,
                    i64::try_from(h.created_at)?, i64::try_from(h.updated_at)?
                ],
            )? as u64;
        }
        for k in vault.known_hosts {
            summary.known_hosts_imported += tx.execute(
                "INSERT INTO known_hosts VALUES(?,?,?,?,?,?) ON CONFLICT(host_port) DO NOTHING",
                params![
                    k.host_port,
                    k.key_type,
                    k.fingerprint,
                    k.public_key_b64,
                    i64::try_from(k.first_seen_at)?,
                    i64::try_from(k.last_seen_at)?
                ],
            )? as u64;
        }
        for preset in vault.forwards {
            summary.port_forwards_imported += Self::write_forward(&tx, &preset, false)? as u64;
        }
        for snippet in vault.snippets {
            summary.snippets_imported += Self::write_snippet(&tx, &snippet, false)?;
        }
        if let Some(settings) = vault.settings {
            ensure!(
                settings.dashboard_poll_sec > 0 && settings.workbench_poll_sec > 0,
                "Invalid backup settings"
            );
            summary.settings_restored = tx.execute(
                "INSERT INTO app_settings VALUES('settings',?) ON CONFLICT(key) DO NOTHING",
                [serde_json::to_string(&settings)?],
            )? == 1;
        }
        tx.commit()?;
        Ok(summary)
    }
}

#[test]
fn phase_two_encrypted_backup_without_snippets() -> Result<()> {
    let legacy = br#"{"hosts":[],"known_hosts":[],"forwards":[],"settings":{
        "themeId":"legacy","dashboardView":"cards","dashboardPollSec":4,"workbenchPollSec":2}}"#;
    let pass = "phase two fixture";
    let salt: [u8; 16] = rand::random();
    let nonce: [u8; 12] = rand::random();
    let sealed = cipher(pass, &salt)?
        .encrypt(&Nonce::from(nonce), legacy.as_slice())
        .unwrap();
    let data = serde_json::to_string(&Envelope {
        version: 1,
        salt: STANDARD.encode(salt),
        nonce: STANDARD.encode(nonce),
        ciphertext: STANDARD.encode(sealed),
    })?;
    let db = Store::open(":memory:")?;
    let summary = db.import_encrypted_backup(data, pass.into(), true)?;
    assert_eq!(summary.snippets_imported, 0);
    assert!(summary.settings_restored && db.list_snippets()?.is_empty());
    let settings = db.settings()?;
    assert_eq!(settings.theme_id, "legacy");
    assert!(settings.restore_workspace && settings.minimize_to_tray && !settings.autostart);
    Ok(())
}

#[test]
fn encrypted_roundtrip_and_rejection() -> Result<()> {
    let db = Store::open(":memory:")?;
    let mut h: HostInput = serde_json::from_str(
        r#"{"id":"h","host":"box","name":"test","groupName":"","port":22,"username":"alice","authType":"password"}"#,
    )?;
    h.secret = cfg!(windows).then(|| "portable-secret".into());
    db.save(vec![h])?;
    db.update_settings(&AppSettings {
        theme_id: "ocean".into(),
        ..Default::default()
    })?;
    db.upsert_port_forward(serde_json::from_str(
        r#"{"hostId":"h","name":"test","localPort":9090,"remotePort":80}"#,
    )?)?;
    db.0.lock().execute(
        "INSERT INTO known_hosts VALUES('box:22','test','fp','pk',1,2)",
        [],
    )?;
    assert!(db.export_encrypted_backup("short".into()).is_err());
    let p = "test only pass";
    let snippet = db.upsert_snippet(serde_json::from_str(
        r#"{"title":"Logs","command":"journalctl -n 10","groupName":"ops","targetScope":"h","autoExec":true}"#,
    )?)?;
    let data = db.export_encrypted_backup(p.into())?;
    assert!(!data.contains("journalctl"));
    assert!(!data.contains("portable-secret") && !data.contains("alice"));
    assert!(
        db.import_encrypted_backup(data.clone(), "wrong pass".into(), true)
            .is_err()
    );
    assert_eq!(db.hosts()?.len(), 1);
    let mut tampered: Envelope = serde_json::from_str(&data)?;
    let mut bytes = STANDARD.decode(&tampered.ciphertext)?;
    bytes[0] ^= 1;
    tampered.ciphertext = STANDARD.encode(bytes);
    assert!(
        db.import_encrypted_backup(serde_json::to_string(&tampered)?, p.into(), true)
            .is_err()
    );
    let other = Store::open(":memory:")?;
    let summary = other.import_encrypted_backup(data, p.into(), true)?;
    assert_eq!(summary.snippets_imported, 1);
    assert_eq!(other.list_snippets()?, [snippet]);
    assert_eq!(other.restore(db.vault()?, false)?.snippets_imported, 0);
    assert_eq!(
        (
            summary.hosts_imported,
            summary.known_hosts_imported,
            summary.port_forwards_imported,
            summary.settings_restored
        ),
        (1, 1, 1, true)
    );
    assert_eq!(other.settings()?.theme_id, "ocean");
    #[cfg(windows)]
    assert_eq!(&*other.secret("h")?.unwrap(), "portable-secret");
    let mut invalid = db.vault()?;
    invalid.forwards[0].host_id = "missing".into();
    assert!(other.restore(invalid, true).is_err());
    assert_eq!(other.list_port_forwards(None)?.len(), 1);
    assert_eq!(other.restore(db.vault()?, false)?.hosts_imported, 0);
    Ok(())
}
