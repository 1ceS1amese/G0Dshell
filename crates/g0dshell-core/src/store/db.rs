use super::crypto;
use crate::*;
use anyhow::{Result, ensure};
use parking_lot::Mutex;
use rusqlite::{Connection, OptionalExtension, Row, params};
use std::path::Path;
use uuid::Uuid;
use zeroize::Zeroizing;

pub struct Store(pub(super) Mutex<Connection>);

pub(super) const HOST_COLUMNS: &str =
    "SELECT id,name,group_name,host,port,username,auth_type,secret_enc IS NOT NULL,
    key_path,jump_host_id,expires_at,billing_note,tags_json,sort_order,created_at,updated_at";

fn json<T: serde::de::DeserializeOwned>(row: &Row, i: usize) -> rusqlite::Result<T> {
    serde_json::from_str(&row.get::<_, String>(i)?).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(i, rusqlite::types::Type::Text, Box::new(e))
    })
}

fn unsigned(r: &Row, i: usize) -> rusqlite::Result<u64> {
    let n: i64 = r.get(i)?;
    n.try_into()
        .map_err(|_| rusqlite::Error::IntegralValueOutOfRange(i, n))
}

pub(super) fn host_row(r: &Row) -> rusqlite::Result<HostRecord> {
    Ok(HostRecord {
        id: r.get(0)?,
        name: r.get(1)?,
        group_name: r.get(2)?,
        host: r.get(3)?,
        port: r.get(4)?,
        username: r.get(5)?,
        auth_type: json(r, 6)?,
        has_secret: r.get(7)?,
        key_path: r.get(8)?,
        jump_host_id: r.get(9)?,
        expires_at: r.get(10)?,
        billing_note: r.get(11)?,
        tags: json(r, 12)?,
        sort_order: r.get(13)?,
        created_at: unsigned(r, 14)?,
        updated_at: unsigned(r, 15)?,
    })
}

fn find(db: &Connection, id: &str) -> Result<HostRecord> {
    Ok(db.query_row(
        &format!("{HOST_COLUMNS} FROM hosts WHERE id=?"),
        [id],
        host_row,
    )?)
}

impl Store {
    pub fn open(path: impl AsRef<Path>) -> Result<Self> {
        let db = Connection::open(path)?;
        db.execute_batch(include_str!("schema.sql"))?;
        Ok(Self(Mutex::new(db)))
    }

    pub fn hosts(&self) -> Result<Vec<HostRecord>> {
        Ok(self
            .0
            .lock()
            .prepare(&format!(
                "{HOST_COLUMNS} FROM hosts ORDER BY sort_order,name,id"
            ))?
            .query_map([], host_row)?
            .collect::<rusqlite::Result<_>>()?)
    }

    pub fn host(&self, id: &str) -> Result<HostRecord> {
        find(&self.0.lock(), id)
    }

    pub(crate) fn secret(&self, id: &str) -> Result<Option<Zeroizing<String>>> {
        let blob: Option<Vec<u8>> =
            self.0
                .lock()
                .query_row("SELECT secret_enc FROM hosts WHERE id=?", [id], |r| {
                    r.get(0)
                })?;
        blob.map(|data| crypto::decrypt(id, &data)).transpose()
    }

    pub fn save(&self, inputs: Vec<HostInput>) -> Result<Vec<HostRecord>> {
        let mut db = self.0.lock();
        let tx = db.transaction()?;
        let mut saved = Vec::new();
        for h in inputs {
            let pass = h.secret.map(Zeroizing::new);
            let id = h.id.unwrap_or_else(|| Uuid::new_v4().to_string());
            ensure!(
                !id.is_empty()
                    && !h.host.is_empty()
                    && !h.host.contains(char::is_whitespace)
                    && h.port > 0
                    && !h.username.trim().is_empty(),
                "Invalid SSH endpoint"
            );
            let encrypted = pass.as_ref().map(|s| crypto::encrypt(&id, s)).transpose()?;
            tx.execute("INSERT INTO hosts(id,name,group_name,host,port,username,auth_type,secret_enc,
                    key_path,jump_host_id,expires_at,billing_note,tags_json,sort_order,created_at,updated_at)
                VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?15,?15)
                ON CONFLICT(id) DO UPDATE SET name=excluded.name,group_name=excluded.group_name,
                    host=excluded.host,port=excluded.port,username=excluded.username,auth_type=excluded.auth_type,
                    secret_enc=coalesce(excluded.secret_enc,hosts.secret_enc),key_path=excluded.key_path,
                    jump_host_id=excluded.jump_host_id,expires_at=excluded.expires_at,billing_note=excluded.billing_note,
                    tags_json=excluded.tags_json,sort_order=excluded.sort_order,updated_at=excluded.updated_at",
                params![id,h.name,h.group_name,h.host,h.port,h.username,serde_json::to_string(&h.auth_type)?,
                    encrypted,h.key_path,h.jump_host_id,h.expires_at,h.billing_note,serde_json::to_string(&h.tags)?,h.sort_order,now() as i64])?;
            saved.push(find(&tx, &id)?);
        }
        tx.commit()?;
        Ok(saved)
    }

    pub fn delete(&self, id: &str) -> Result<()> {
        self.0
            .lock()
            .execute("DELETE FROM hosts WHERE id=?", [id])?;
        Ok(())
    }

    pub fn settings(&self) -> Result<AppSettings> {
        Ok(self
            .0
            .lock()
            .query_row(
                "SELECT value_json FROM app_settings WHERE key='settings'",
                [],
                |r| json(r, 0),
            )
            .optional()?
            .unwrap_or_default())
    }

    pub fn update_settings(&self, s: &AppSettings) -> Result<()> {
        ensure!(
            s.dashboard_poll_sec > 0 && s.workbench_poll_sec > 0,
            "Poll intervals must be positive"
        );
        self.0.lock().execute(
            "INSERT OR REPLACE INTO app_settings VALUES('settings',?)",
            [serde_json::to_string(s)?],
        )?;
        Ok(())
    }

    pub fn get_workspace_layout(&self) -> Result<Option<WorkspaceLayout>> {
        Ok(self
            .0
            .lock()
            .query_row(
                "SELECT value_json FROM app_settings WHERE key='workspace_layout'",
                [],
                |r| json(r, 0),
            )
            .optional()?)
    }

    pub fn save_workspace_layout(&self, layout: &WorkspaceLayout) -> Result<()> {
        ensure!(layout.version == 1, "Unsupported workspace layout version");
        self.0.lock().execute(
            "INSERT OR REPLACE INTO app_settings(key,value_json) VALUES('workspace_layout',?)",
            [serde_json::to_string(layout)?],
        )?;
        Ok(())
    }

    pub fn list_snippets(&self) -> Result<Vec<SnippetRecord>> {
        Self::snippet_rows(&self.0.lock())
    }

    pub(super) fn snippet_rows(db: &Connection) -> Result<Vec<SnippetRecord>> {
        Ok(db
            .prepare(
                "SELECT id,title,command,coalesce(group_name,''),target_scope,
                    coalesce(auto_exec,0),coalesce(sort_order,0)
             FROM snippets ORDER BY sort_order ASC,title ASC,id ASC",
            )?
            .query_map([], |r| {
                Ok(SnippetRecord {
                    id: r.get(0)?,
                    title: r.get(1)?,
                    command: r.get(2)?,
                    group_name: r.get(3)?,
                    target_scope: r.get(4)?,
                    auto_exec: r.get(5)?,
                    sort_order: r.get(6)?,
                })
            })?
            .collect::<rusqlite::Result<_>>()?)
    }

    pub fn upsert_snippet(&self, input: SnippetInput) -> Result<SnippetRecord> {
        let snippet = SnippetRecord {
            id: input.id.unwrap_or_else(|| Uuid::new_v4().to_string()),
            title: input.title,
            command: input.command,
            group_name: input.group_name,
            target_scope: input.target_scope,
            auto_exec: input.auto_exec,
            sort_order: input.sort_order,
        };
        Self::write_snippet(&self.0.lock(), &snippet, true)?;
        Ok(snippet)
    }

    pub(super) fn write_snippet(db: &Connection, s: &SnippetRecord, update: bool) -> Result<usize> {
        ensure!(
            !s.id.trim().is_empty() && !s.title.trim().is_empty() && !s.command.trim().is_empty(),
            "Snippet id, title and command must be non-empty"
        );
        Ok(db.execute(
            "INSERT INTO snippets(id,title,command,group_name,target_scope,auto_exec,sort_order)
             VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
             title=excluded.title,command=excluded.command,group_name=excluded.group_name,
             target_scope=excluded.target_scope,auto_exec=excluded.auto_exec,
             sort_order=excluded.sort_order WHERE ?8",
            params![
                s.id,
                s.title,
                s.command,
                s.group_name,
                s.target_scope,
                s.auto_exec,
                s.sort_order,
                update
            ],
        )?)
    }

    pub fn delete_snippet(&self, id: &str) -> Result<()> {
        self.0
            .lock()
            .execute("DELETE FROM snippets WHERE id=?", [id])?;
        Ok(())
    }

    pub fn known_hosts(&self) -> Result<Vec<KnownHostRecord>> {
        Self::known_rows(&self.0.lock())
    }
    pub(super) fn known_rows(db: &Connection) -> Result<Vec<KnownHostRecord>> {
        Ok(db.prepare("SELECT host_port,key_type,fingerprint,public_key_b64,first_seen_at,last_seen_at FROM known_hosts ORDER BY host_port")?
            .query_map([],|r|Ok(KnownHostRecord{host_port:r.get(0)?,key_type:r.get(1)?,fingerprint:r.get(2)?,
                public_key_b64:r.get(3)?,first_seen_at:unsigned(r,4)?,last_seen_at:unsigned(r,5)?}))?.collect::<rusqlite::Result<_>>()?)
    }

    // Compare and insert atomically, even if two aliases are approved concurrently.
    pub(crate) fn trust(&self, q: &TofuVerifyRequest) -> Result<()> {
        ensure!(!q.mismatch, "Host key mismatch");
        let changed=self.0.lock().execute("INSERT INTO known_hosts VALUES(?1,?2,?3,?4,?5,?5)
            ON CONFLICT(host_port) DO UPDATE SET last_seen_at=excluded.last_seen_at
            WHERE known_hosts.public_key_b64=excluded.public_key_b64 AND known_hosts.fingerprint=excluded.fingerprint",
            params![q.host_port,q.key_type,q.fingerprint,q.public_key_b64,now() as i64])?;
        ensure!(changed == 1, "Host key changed during verification");
        Ok(())
    }

    pub fn forget(&self, addr: &str) -> Result<()> {
        self.0
            .lock()
            .execute("DELETE FROM known_hosts WHERE host_port=?", [addr])?;
        Ok(())
    }

    pub fn flush(&self, frames: &[HostMetrics]) -> Result<()> {
        if frames.is_empty() {
            return Ok(());
        }
        let mut db = self.0.lock();
        let tx = db.transaction()?;
        for m in frames {
            tx.execute("INSERT INTO host_snapshots SELECT ?1,?2,?3,?4,?5,?6,?7,?8,?9
                WHERE EXISTS(SELECT 1 FROM hosts WHERE id=?1)
                ON CONFLICT(host_id) DO UPDATE SET os_info=excluded.os_info,kernel=excluded.kernel,
                cpu_model=excluded.cpu_model,cpu_cores=excluded.cpu_cores,mem_total=excluded.mem_total,
                disk_total=excluded.disk_total,last_metrics_json=excluded.last_metrics_json,updated_at=excluded.updated_at
                WHERE excluded.updated_at>=host_snapshots.updated_at",
                params![m.host_id,m.os_info,m.kernel,m.cpu_model,m.cpu_cores,i64::try_from(m.mem_total_bytes)?,
                    i64::try_from(m.root_disk_total_bytes)?,serde_json::to_string(m)?,i64::try_from(m.collected_at)?])?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn snapshots(&self) -> Result<Vec<HostSnapshot>> {
        Ok(self.0.lock().prepare("SELECT host_id,os_info,kernel,cpu_model,cpu_cores,mem_total,disk_total,last_metrics_json,updated_at FROM host_snapshots")?
            .query_map([],|r|Ok(HostSnapshot{host_id:r.get(0)?,os_info:r.get(1)?,kernel:r.get(2)?,
                cpu_model:r.get(3)?,cpu_cores:r.get(4)?,mem_total_bytes:unsigned(r,5)?,disk_total_bytes:unsigned(r,6)?,
                last_metrics:json(r,7)?,updated_at:unsigned(r,8)?}))?.collect::<rusqlite::Result<_>>()?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn snippets_crud_and_order() -> Result<()> {
        let db = Store::open(":memory:")?;
        let mut input: SnippetInput = serde_json::from_value(json!({
            "title":"Uptime", "command":"uptime", "groupName":"system"
        }))?;
        let first = db.upsert_snippet(input.clone())?;
        assert!(!first.id.is_empty() && !first.auto_exec && first.target_scope.is_none());
        assert_eq!(first.sort_order, 0);
        input.title = "Date".into();
        input.command = "date".into();
        let second = db.upsert_snippet(input.clone())?;
        assert_eq!(db.list_snippets()?, [second.clone(), first.clone()]);
        input.id = Some(first.id.clone());
        input.title = "Version".into();
        input.command = "  uname -a\ndate\n".into();
        input.target_scope = Some("lab".into());
        input.auto_exec = true;
        input.sort_order = -1;
        let edited = db.upsert_snippet(input)?;
        assert_eq!(db.list_snippets()?, [edited.clone(), second.clone()]);
        assert_eq!(edited.command, "  uname -a\ndate\n");
        db.delete_snippet(&first.id)?;
        assert_eq!(db.list_snippets()?, [second]);
        Ok(())
    }

    #[test]
    fn legacy_settings_default_new_fields() -> Result<()> {
        let db = Store::open(":memory:")?;
        db.0.lock().execute("INSERT INTO app_settings VALUES('settings',?)", [
            r#"{"themeId":"ocean","dashboardView":"table","dashboardPollSec":6,"workbenchPollSec":3}"#
        ])?;
        let mut settings = db.settings()?;
        assert_eq!(settings.theme_id, "ocean");
        assert!(settings.minimize_to_tray && settings.restore_workspace && !settings.autostart);
        settings.minimize_to_tray = false;
        settings.restore_workspace = false;
        settings.autostart = true;
        db.update_settings(&settings)?;
        let saved = serde_json::to_value(db.settings()?)?;
        assert_eq!(saved["restoreWorkspace"], false);
        assert_eq!(saved["minimizeToTray"], false);
        assert_eq!(saved["autostart"], true);
        Ok(())
    }

    #[test]
    fn workspace_layout_roundtrip() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("layout.sqlite3");
        let db = Store::open(&path)?;
        assert!(db.get_workspace_layout()?.is_none());
        let mut layout: WorkspaceLayout = serde_json::from_value(json!({
            "version":1, "activeTabId":"term", "tabs":[
                {"id":"home","kind":"dashboard","title":"Dashboard","hostId":null},
                {"id":"term","kind":"terminal","title":"Lab","hostId":"box","splitTree":{
                    "type":"split","direction":"horizontal","ratio":0.4,
                    "first":{"type":"leaf","paneId":"a","hostId":"box"},
                    "second":{"type":"split","direction":"vertical",
                        "first":{"type":"leaf","paneId":"b","hostId":"box"},
                        "second":{"type":"leaf","paneId":"c","hostId":"box"}}
                }},
                {"id":"files","kind":"sftp","title":"Files","hostId":"box","sftpPath":"/tmp"}
            ]
        }))?;
        db.save_workspace_layout(&layout)?;
        layout.active_tab_id = "files".into();
        db.save_workspace_layout(&layout)?;
        db.update_settings(&AppSettings::default())?;
        drop(db);
        let saved = Store::open(&path)?.get_workspace_layout()?.unwrap();
        assert_eq!(saved, layout);
        let tree = &serde_json::to_value(saved)?["tabs"][1]["splitTree"];
        assert_eq!(tree["second"]["ratio"], 0.5);
        assert_eq!(tree["first"]["paneId"], "a");
        Ok(())
    }

    fn input() -> HostInput {
        serde_json::from_value(
            serde_json::json!({"name":"box","groupName":"lab","host":"example.org",
            "port":22,"username":"alice","authType":"keyboardInteractive"}),
        )
        .unwrap()
    }

    #[test]
    fn crud_snapshots_and_settings() -> Result<()> {
        let db = Store::open(":memory:")?;
        let h = db.save(vec![input()])?.remove(0);
        let mut edit = input();
        edit.id = Some(h.id.clone());
        edit.name = "updated".into();
        db.save(vec![edit])?;
        assert_eq!(db.hosts()?[0].name, "updated");
        db.flush(&[HostMetrics {
            host_id: h.id.clone(),
            cpu_cores: 8,
            ..Default::default()
        }])?;
        assert_eq!(db.snapshots()?[0].cpu_cores, 8);
        db.delete(&h.id)?;
        assert!(db.snapshots()?.is_empty() && db.hosts()?.is_empty());
        let mut s = db.settings()?;
        assert_eq!(s.dashboard_poll_sec, 4);
        s.theme_id = "custom".into();
        db.update_settings(&s)?;
        assert_eq!(db.settings()?.theme_id, "custom");
        let mut bad = input();
        bad.port = 0;
        assert!(db.save(vec![input(), bad]).is_err());
        assert!(db.hosts()?.is_empty());
        Ok(())
    }

    #[cfg(windows)]
    #[test]
    fn edit_preserves_encrypted_secret() -> Result<()> {
        let db = Store::open(":memory:")?;
        let mut h = input();
        h.secret = Some("test-only-credential".into());
        let record = db.save(vec![h])?.remove(0);
        assert!(record.has_secret);
        let json = serde_json::to_value(&record)?;
        assert_eq!(json["authType"], "keyboardInteractive");
        assert!(json.get("secret").is_none());
        let mut edit = input();
        edit.id = Some(record.id.clone());
        db.save(vec![edit])?;
        assert_eq!(&*db.secret(&record.id)?.unwrap(), "test-only-credential");
        let blob: Vec<u8> =
            db.0.lock()
                .query_row("SELECT secret_enc FROM hosts", [], |r| r.get(0))?;
        assert!(!blob.windows(20).any(|b| b == b"test-only-credential"));
        Ok(())
    }
}

const FORWARDS: &str = "SELECT id,host_id,name,local_host,local_port,remote_host,remote_port,auto_start,created_at FROM port_forwards";

fn forward_row(r: &Row) -> rusqlite::Result<PortForwardPreset> {
    Ok(PortForwardPreset {
        id: r.get(0)?,
        host_id: r.get(1)?,
        name: r.get(2)?,
        local_host: r.get(3)?,
        local_port: r.get(4)?,
        remote_host: r.get(5)?,
        remote_port: r.get(6)?,
        auto_start: r.get(7)?,
        created_at: unsigned(r, 8)?,
    })
}
impl Store {
    pub(super) fn forward_rows(
        db: &Connection,
        host: Option<&str>,
    ) -> Result<Vec<PortForwardPreset>> {
        Ok(db
            .prepare(&format!(
                "{FORWARDS} WHERE ?1 IS NULL OR host_id=?1 ORDER BY name,id"
            ))?
            .query_map([host], forward_row)?
            .collect::<rusqlite::Result<_>>()?)
    }
    pub fn list_port_forwards(&self, host: Option<&str>) -> Result<Vec<PortForwardPreset>> {
        Self::forward_rows(&self.0.lock(), host)
    }
    pub(crate) fn preset(&self, id: &str) -> Result<PortForwardPreset> {
        Ok(self
            .0
            .lock()
            .query_row(&format!("{FORWARDS} WHERE id=?"), [id], forward_row)?)
    }
    pub fn delete_port_forward(&self, id: &str) -> Result<()> {
        self.0
            .lock()
            .execute("DELETE FROM port_forwards WHERE id=?", [id])?;
        Ok(())
    }
    pub fn upsert_port_forward(&self, input: PortForwardInput) -> Result<PortForwardPreset> {
        fn address(v: String) -> String {
            if v.trim().is_empty() {
                "127.0.0.1".into()
            } else {
                v.trim().into()
            }
        }
        let p = PortForwardPreset {
            id: input.id.unwrap_or_else(|| Uuid::new_v4().to_string()),
            host_id: input.host_id,
            name: input.name,
            local_host: address(input.local_host),
            local_port: input.local_port,
            remote_host: address(input.remote_host),
            remote_port: input.remote_port,
            auto_start: input.auto_start,
            created_at: now(),
        };
        let db = self.0.lock();
        Self::write_forward(&db, &p, true)?;
        Ok(db.query_row(&format!("{FORWARDS} WHERE id=?"), [p.id], forward_row)?)
    }
    pub(super) fn write_forward(
        db: &Connection,
        p: &PortForwardPreset,
        update: bool,
    ) -> Result<usize> {
        ensure!(
            !p.id.is_empty()
                && !p.name.trim().is_empty()
                && [&p.local_host, &p.remote_host].iter().all(|v| !v.is_empty()
                    && !v.contains(char::is_whitespace)
                    && !v.contains('\0')),
            "Invalid forwarding preset"
        );
        Ok(db.execute(
            "INSERT INTO port_forwards(id,host_id,name,local_host,local_port,remote_host,remote_port,auto_start,created_at)
             VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
             host_id=excluded.host_id,name=excluded.name,local_host=excluded.local_host,
             local_port=excluded.local_port,remote_host=excluded.remote_host,
             remote_port=excluded.remote_port,auto_start=excluded.auto_start WHERE ?10",
            params![
                p.id, p.host_id, p.name, p.local_host, p.local_port, p.remote_host,
                p.remote_port, p.auto_start, i64::try_from(p.created_at)?, update
            ],
        )?)
    }
}

#[test]
fn preset_crud_and_cascade() -> Result<()> {
    let db = Store::open(":memory:")?;
    let host=db.save(vec![serde_json::from_str(r#"{"host":"server","port":22,"name":"box","groupName":"","username":"a","authType":"agent"}"#)?])?.remove(0);
    let mut input: PortForwardInput = serde_json::from_value(
        serde_json::json!({"hostId":host.id,"name":"web","localPort":8080,"remotePort":80}),
    )?;
    let a = db.upsert_port_forward(input.clone())?;
    assert_eq!(a.local_host, "127.0.0.1");
    input.id = Some(a.id.clone());
    input.remote_port = 8081;
    let b = db.upsert_port_forward(input.clone())?;
    assert_eq!(a.created_at, b.created_at);
    assert_eq!(db.list_port_forwards(Some(&host.id))?[0].remote_port, 8081);
    assert!(db.list_port_forwards(Some("other"))?.is_empty());
    db.delete_port_forward(&b.id)?;
    assert!(db.list_port_forwards(None)?.is_empty());
    db.upsert_port_forward(input)?;
    db.delete(&host.id)?;
    assert!(db.list_port_forwards(None)?.is_empty());
    Ok(())
}
