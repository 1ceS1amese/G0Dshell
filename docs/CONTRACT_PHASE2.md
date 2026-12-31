# G0Dshell Phase 2 — Incremental Architecture & IPC Contract

> **Purpose**: Frozen Phase 2 incremental contract extending `CONTRACT.md` for parallel development by **Codex** (Rust Core + Tauri 2) and **Pi** (React 19 Frontend).
> **Strict File Ownership remains unchanged**:
> - **Codex owns ONLY**: `Cargo.toml`, `crates/g0dshell-core/**`, `src-tauri/**`.
> - **Pi owns ONLY**: `package.json`, `tsconfig*.json`, `vite.config.ts`, `index.html`, `src/**`.
> - Do NOT break any Phase 1 commands, events, or tests.

---

## 1. Phase 2 Shared Data Models (`#[serde(rename_all = "camelCase")]`)

```ts
/* ------------------------- L2 Single-Host Workbench ------------------------- */

export type WorkbenchTab =
  | "activity"
  | "processes"
  | "services"
  | "containers"
  | "network"
  | "env";

export interface DiskMount {
  mountPoint: string;
  filesystem: string;
  usedBytes: number;
  totalBytes: number;
  usedPercent: number;
}

export interface ActivitySample {
  hostId: string;
  collectedAt: number;
  cpuPercent: number;
  memUsedBytes: number;
  memTotalBytes: number;
  swapUsedBytes: number;
  swapTotalBytes: number;
  diskReadBytesPerSec: number;
  diskWriteBytesPerSec: number;
  netRxBytesPerSec: number;
  netTxBytesPerSec: number;
  loadAvg: [number, number, number];
  uptimeText: string;
  disks: DiskMount[];
}

export interface ProcessItem {
  pid: number;
  user: string;
  cpuPercent: number;
  memPercent: number;
  rssBytes: number;
  state: string;
  command: string;
}

export interface ProcessListResult {
  hostId: string;
  collectedAt: number;
  items: ProcessItem[];
  warning: string | null;
}

export interface ServiceItem {
  name: string;
  loadState: string;
  activeState: string;
  subState: string;
  description: string;
}

export interface ServiceListResult {
  hostId: string;
  collectedAt: number;
  available: boolean;
  items: ServiceItem[];
  warning: string | null;
}

export type ServiceAction = "start" | "stop" | "restart" | "reload";

export interface ContainerItem {
  id: string;
  name: string;
  image: string;
  state: string;          // "running" | "exited" | "paused" | ...
  status: string;         // e.g. "Up 3 days"
  ports: string;
  runtime: "docker" | "podman";
}

export interface ContainerListResult {
  hostId: string;
  collectedAt: number;
  runtime: "docker" | "podman" | null;
  items: ContainerItem[];
  warning: string | null;
}

export type ContainerAction = "start" | "stop" | "restart";

export interface NetworkSocketItem {
  proto: string;          // tcp / tcp6 / udp / udp6
  state: string;          // LISTEN / ESTAB / UNCONN
  localAddr: string;
  peerAddr: string;
  process: string;
}

export interface NetworkListResult {
  hostId: string;
  collectedAt: number;
  items: NetworkSocketItem[];
  warning: string | null;
}

export interface EnvServiceProbe {
  name: string;           // nginx, caddy, mysql, postgresql, redis, docker, podman, systemd
  installed: boolean;
  active: boolean;
  version: string | null;
  detail: string | null;
}

export interface EnvProbeResult {
  hostId: string;
  collectedAt: number;
  items: EnvServiceProbe[];
  warning: string | null;
}

export interface LogStreamInfo {
  streamId: string;
  hostId: string;
}

export interface LogStreamChunk {
  streamId: string;
  lines: string[];
  closed: boolean;
  error: string | null;
}

/* ------------------------- L3 SFTP & Safe Inline Editor ------------------------- */

export interface SftpEntry {
  name: string;
  path: string;
  isDir: boolean;
  isSymlink: boolean;
  size: number;
  mode: number;           // POSIX permission bits e.g. 0o644 = 420
  modifiedAt: number;     // unix ms
}

export interface SftpDirListing {
  hostId: string;
  path: string;
  entries: SftpEntry[];
}

export type LineEnding = "lf" | "crlf";

export interface RemoteTextFile {
  path: string;
  content: string;
  sizeBytes: number;
  lineEnding: LineEnding;
  mode: number;
}

export interface TransferProgress {
  transferId: string;
  hostId: string;
  direction: "upload" | "download";
  remotePath: string;
  localName: string;
  transferredBytes: number;
  totalBytes: number;
  done: boolean;
  error: string | null;
}

/* ------------------------- SSH Port Forwarding Presets ------------------------- */

export interface PortForwardPreset {
  id: string;
  hostId: string;
  name: string;
  localHost: string;      // default "127.0.0.1"
  localPort: number;
  remoteHost: string;     // default "127.0.0.1"
  remotePort: number;
  autoStart: boolean;
  createdAt: number;
}

export interface PortForwardInput {
  id?: string | null;
  hostId: string;
  name: string;
  localHost: string;
  localPort: number;
  remoteHost: string;
  remotePort: number;
  autoStart?: boolean;
}

export interface PortForwardState {
  presetId: string;
  hostId: string;
  active: boolean;
  activeConnections: number;
  errorMessage: string | null;
}

/* ------------------------- Encrypted Backup (Argon2id + AES-256-GCM) ------------------------- */

export interface BackupImportSummary {
  hostsImported: number;
  knownHostsImported: number;
  portForwardsImported: number;
  settingsRestored: boolean;
}
```

---

## 2. Frozen Phase 2 Tauri Commands (`invoke`)

### L2 Single-Host Workbench (On-Demand — only invoked for the currently active tab!)

| Command Name | JS Args | Return Type |
| :--- | :--- | :--- |
| `wb_poll_activity` | `{ hostId: string }` | `ActivitySample` |
| `wb_list_processes` | `{ hostId: string }` | `ProcessListResult` |
| `wb_kill_process` | `{ hostId: string, pid: number, force: boolean, useSudo: boolean }` | `void` |
| `wb_list_services` | `{ hostId: string }` | `ServiceListResult` |
| `wb_service_action` | `{ hostId: string, unit: string, action: ServiceAction, useSudo: boolean }` | `void` |
| `wb_stream_journal` | `{ hostId: string, unit: string, tailLines: number, useSudo: boolean, onChunk: Channel<LogStreamChunk> }` | `LogStreamInfo` |
| `wb_list_containers` | `{ hostId: string, useSudo: boolean }` | `ContainerListResult` |
| `wb_container_action` | `{ hostId: string, runtime: string, containerId: string, action: ContainerAction, useSudo: boolean }` | `void` |
| `wb_stream_container_logs` | `{ hostId: string, runtime: string, containerId: string, tailLines: number, useSudo: boolean, onChunk: Channel<LogStreamChunk> }` | `LogStreamInfo` |
| `wb_stop_log_stream` | `{ streamId: string }` | `void` |
| `wb_list_network` | `{ hostId: string, useSudo: boolean }` | `NetworkListResult` |
| `wb_probe_env` | `{ hostId: string }` | `EnvProbeResult` |

### L3 SFTP & Safe Remote Text Editor

| Command Name | JS Args | Return Type |
| :--- | :--- | :--- |
| `sftp_list_dir` | `{ hostId: string, path: string }` | `SftpDirListing` |
| `sftp_mkdir` | `{ hostId: string, path: string }` | `void` |
| `sftp_rename` | `{ hostId: string, oldPath: string, newPath: string }` | `void` |
| `sftp_delete` | `{ hostId: string, path: string, isDir: boolean }` | `void` |
| `sftp_read_text_file` | `{ hostId: string, path: string }` | `RemoteTextFile` |
| `sftp_write_text_file` | `{ hostId: string, path: string, content: string, lineEnding: LineEnding, mode: number }` | `void` |
| `sftp_upload_file` | `{ hostId: string, localPath: string, remotePath: string, onProgress: Channel<TransferProgress> }` | `TransferProgress` |
| `sftp_download_file` | `{ hostId: string, remotePath: string, localPath: string, onProgress: Channel<TransferProgress> }` | `TransferProgress` |
| `sftp_upload_bytes` | `{ hostId: string, remotePath: string, dataB64: string }` | `void` |
| `sftp_download_bytes` | `{ hostId: string, remotePath: string }` | `string` (base64, max 16 MB for direct browser blob download) |

### SSH Port Forwarding Presets

| Command Name | JS Args | Return Type |
| :--- | :--- | :--- |
| `list_port_forwards` | `{ hostId?: string \| null }` | `PortForwardPreset[]` |
| `upsert_port_forward` | `{ input: PortForwardInput }` | `PortForwardPreset` |
| `delete_port_forward` | `{ presetId: string }` | `void` |
| `start_port_forward` | `{ presetId: string }` | `PortForwardState` |
| `stop_port_forward` | `{ presetId: string }` | `void` |
| `get_port_forward_states` | `{}` | `PortForwardState[]` |

### Portable Encrypted Backup (Argon2id + AES-256-GCM)

| Command Name | JS Args | Return Type |
| :--- | :--- | :--- |
| `export_encrypted_backup` | `{ passphrase: string }` | `string` (JSON envelope) |
| `import_encrypted_backup` | `{ backupJson: string, passphrase: string, replaceExisting: boolean }` | `BackupImportSummary` |

### New Tauri Event
- `forward:state` -> `PortForwardState`

---

## 3. Critical Engineering Constraints (Phase 2)

1. **Strict On-Demand Sampling**:
   - The frontend workbench MUST ONLY poll/invoke the currently active tab (`activity` every `workbenchPollSec`, `processes`/`services`/`containers`/`network` on tab open + manual refresh or optional 4s auto-refresh ONLY while that tab is visible & active). Switching tabs or hiding the window MUST immediately cancel active timers and call `wb_stop_log_stream` for any running `journalctl -f` / container log stream!
2. **JumpHost (`direct-tcpip`)**:
   - When `host.jump_host_id` is set, `Pool::connect` MUST ensure the jump host is connected (reusing its single `russh` handle, detecting cycles with max hop depth 4), open `channel_open_direct_tcpip(&host.host, host.port as u32, "127.0.0.1", 0)`, convert via `channel.into_stream()`, and reuse `handshake(stream, verifier, host)`.
3. **SFTP Safe Inline Editor (≤ 2 MB)**:
   - Hard-reject reading/writing files `> 2 * 1024 * 1024` bytes.
   - Detect original line ending (`\r\n` -> `"crlf"`, else `"lf"`) and POSIX permission `mode`.
   - On save: convert content to the preserved `lineEnding`, write to a same-directory temp file with preserved `mode`, and atomically replace target (with safe fallback if server SFTP v3 rejects rename-over-existing or dir is not writable).
4. **Log Streaming (`journalctl -f` / `docker logs -f`)**:
   - MUST stream via Tauri 2 `Channel<LogStreamChunk>` with `16ms–50ms` micro-batching (never emit one event per line/byte), and closing the stream MUST close the remote SSH exec channel cleanly so no orphan `journalctl`/`docker logs` process lingers!
5. **Encrypted Backup (Argon2id + AES-256-GCM)**:
   - Must require non-empty passphrase (min 8 chars).
   - Decrypt DPAPI host secrets in memory, bundle into portable plaintext JSON inside AES-256-GCM authenticated ciphertext derived via Argon2id (random 16-byte salt + random 12-byte nonce), and re-encrypt into local DPAPI on import! Never log passphrase or plaintext secrets.
6. **Shell Injection Safety**:
   - Every dynamic argument interpolated into remote `sh -c` commands (`unit`, `containerId`, `pid`) MUST be strictly validated (e.g. `pid` is numeric `u32`, `unit` matches `[A-Za-z0-9@._:-]+`, `containerId` matches `[A-Za-z0-9_.-]+`, `runtime` is strictly `"docker"` or `"podman"`) AND single-quoted cleanly!
7. **Theme & UI Discipline**:
   - Strictly consume CSS variables from `src/theme/tokens.css`; `tabular-nums` on all numeric columns/metrics; native `<dialog>` via `DialogShell` for all confirmations/editors/forms; ZERO privacy masking; ONLY `tokyo-night` built-in theme.
