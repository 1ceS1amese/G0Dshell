PRAGMA foreign_keys=ON;
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS hosts(
 id TEXT PRIMARY KEY, name TEXT NOT NULL, group_name TEXT NOT NULL,
 host TEXT NOT NULL, port INTEGER NOT NULL, username TEXT NOT NULL,
 auth_type TEXT NOT NULL, secret_enc BLOB, key_path TEXT, jump_host_id TEXT,
 expires_at TEXT, billing_note TEXT, tags_json TEXT NOT NULL,
 sort_order INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS known_hosts(
 host_port TEXT PRIMARY KEY, key_type TEXT NOT NULL, fingerprint TEXT NOT NULL,
 public_key_b64 TEXT NOT NULL, first_seen_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS host_snapshots(
 host_id TEXT PRIMARY KEY REFERENCES hosts(id) ON DELETE CASCADE,
 os_info TEXT, kernel TEXT, cpu_model TEXT, cpu_cores INTEGER, mem_total INTEGER,
 disk_total INTEGER, last_metrics_json TEXT, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS snippets(
 id TEXT PRIMARY KEY, title TEXT NOT NULL, command TEXT NOT NULL, group_name TEXT,
 target_scope TEXT, auto_exec INTEGER DEFAULT 0, sort_order INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS app_settings(key TEXT PRIMARY KEY, value_json TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS port_forwards(
 id TEXT PRIMARY KEY, host_id TEXT NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,
 name TEXT NOT NULL, local_host TEXT NOT NULL, local_port INTEGER NOT NULL CHECK(local_port BETWEEN 1 AND 65535),
 remote_host TEXT NOT NULL, remote_port INTEGER NOT NULL CHECK(remote_port BETWEEN 1 AND 65535),
 auto_start INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS forwards_by_host ON port_forwards(host_id);
