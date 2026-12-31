# G0Dshell Phase 1 — Shared Architecture & IPC Contract

> **Purpose**: Frozen interface contract between **Codex** (Rust Core + Tauri 2 Backend) and **Pi** (React 19 + TS + Tailwind + Zustand Frontend) for parallel Phase 1 development. Both workers MUST strictly follow these boundaries and schemas.

---

## 1. Strict File Ownership (Zero Conflict Rule)

### Codex Owns (Backend — Rust Workspace + Tauri 2)
- `Cargo.toml` (Cargo workspace root: `members = ["crates/g0dshell-core", "src-tauri"]`)
- `crates/g0dshell-core/**` (pure Rust library, **ZERO `tauri` dependency**)
- `src-tauri/**` (`Cargo.toml`, `build.rs`, `tauri.conf.json`, `capabilities/default.json`, `icons/`, `src/**`)
- **MUST NOT** create or edit `package.json`, `vite.config.ts`, `tsconfig*.json`, `index.html`, or `src/**`.

### Pi Owns (Frontend — React 19 + Vite + Tailwind + Zustand + xterm.js)
- `package.json`, `tsconfig.json`, `tsconfig.node.json`, `vite.config.ts`, `index.html`
- `src/**` (including `src/theme/**`, `src/stores/**`, `src/components/**`, `src/lib/**`)
- **MUST NOT** create or edit `Cargo.toml`, `crates/**`, or `src-tauri/**`.

### Shared Runtime Settings
- Vite dev server URL: `http://localhost:1420` (`strictPort: true`, `host: "127.0.0.1"` or `localhost`)
- Vite production output dir: `dist` (`src-tauri/tauri.conf.json` -> `frontendDist: "../dist"`)
- Product name: `G0Dshell`, identifier: `com.g0dshell.app`, window title: `G0Dshell`

---

## 2. Serialization & Naming Rules

- All Rust structs exposed via Tauri IPC MUST derive `#[serde(rename_all = "camelCase")]`.
- All Tauri command JS arguments use `camelCase` (matching Rust `snake_case` parameters).
- High-throughput terminal output MUST use **Tauri 2 `Channel<PtyOutputChunk>`** with `8–16ms` / `16KB` micro-batching (base64 encoded bytes).
- Low-frequency state pushes use Tauri events (`emit` / `listen`):
  - `metrics:update` -> `HostMetrics`
  - `connection:state` -> `ConnectionState`
  - `tofu:verify` -> `TofuVerifyRequest`

---

## 3. Shared Data Models (TypeScript / Rust `camelCase`)

```ts
export type AuthType = "password" | "key" | "agent" | "keyboardInteractive";

export interface HostRecord {
  id: string;
  name: string;
  groupName: string;
  host: string;
  port: number;
  username: string;
  authType: AuthType;
  hasSecret: boolean;        // never send raw password/passphrase back to frontend
  keyPath: string | null;
  jumpHostId: string | null;
  expiresAt: string | null;  // ISO-8601 date string e.g. "2027-06-01"
  billingNote: string | null;
  tags: string[];
  sortOrder: number;
  createdAt: number;         // unix ms
  updatedAt: number;         // unix ms
}

export interface HostInput {
  id?: string | null;
  name: string;
  groupName: string;
  host: string;
  port: number;
  username: string;
  authType: AuthType;
  secret?: string | null;    // password or key passphrase; null/undefined preserves existing on edit
  keyPath?: string | null;
  jumpHostId?: string | null;
  expiresAt?: string | null;
  billingNote?: string | null;
  tags?: string[];
  sortOrder?: number;
}

export interface SshConfigCandidate {
  alias: string;
  host: string;
  port: number;
  username: string;
  keyPath: string | null;
  proxyJump: string | null;
}

export type ConnStatus =
  | "disconnected"
  | "connecting"
  | "verifyingHostKey"
  | "connected"
  | "reconnecting"
  | "error";

export interface ConnectionState {
  hostId: string;
  status: ConnStatus;
  activeChannels: number;
  rttMs: number | null;
  errorMessage: string | null;
  updatedAt: number;
}

export interface TofuVerifyRequest {
  hostId: string;
  hostPort: string;          // e.g. "1.2.3.4:22"
  keyType: string;           // e.g. "ssh-ed25519"
  fingerprint: string;       // SHA256:...
  publicKeyB64: string;
  mismatch: boolean;         // true if existing known_host key CHANGED (hard block warning)
  previousFingerprint: string | null;
}

export interface KnownHostRecord {
  hostPort: string;
  keyType: string;
  fingerprint: string;
  publicKeyB64: string;
  firstSeenAt: number;
  lastSeenAt: number;
}

export interface HostMetrics {
  hostId: string;
  collectedAt: number;       // unix ms
  osInfo: string;
  kernel: string;
  hostname: string;
  uptimeText: string;
  loadAvg: [number, number, number];
  cpuModel: string;
  cpuCores: number;
  cpuPercent: number;        // 0..100
  memUsedBytes: number;
  memTotalBytes: number;
  swapUsedBytes: number;
  swapTotalBytes: number;
  rootDiskUsedBytes: number;
  rootDiskTotalBytes: number;
  netRxBytesPerSec: number;
  netTxBytesPerSec: number;
}

export interface HostSnapshot {
  hostId: string;
  osInfo: string;
  kernel: string;
  cpuModel: string;
  cpuCores: number;
  memTotalBytes: number;
  diskTotalBytes: number;
  lastMetrics: HostMetrics | null;
  updatedAt: number;
}

export interface TcpProbeResult {
  hostId: string;
  reachable: boolean;
  latencyMs: number | null;
  skippedViaJumpHost: boolean;
  checkedAt: number;
}

export interface TerminalSessionInfo {
  sessionId: string;
  hostId: string;
}

export interface PtyOutputChunk {
  sessionId: string;
  dataB64: string;           // base64-encoded raw UTF-8/VT bytes
  closed: boolean;
  exitStatus: number | null;
}

export type DashboardViewMode = "cards" | "table";

export interface AppSettings {
  themeId: string;           // default: "tokyo-night"
  dashboardView: DashboardViewMode;
  dashboardPollSec: number;  // default: 4
  workbenchPollSec: number;  // default: 2
}

export interface ExternalThemeEntry {
  fileName: string;
  rawJson: string;
  error: string | null;
}
```

---

## 4. Frozen Tauri Commands (`invoke`)

| Command Name | JS Args | Return Type |
| :--- | :--- | :--- |
| `list_hosts` | `{}` | `HostRecord[]` |
| `upsert_host` | `{ input: HostInput }` | `HostRecord` |
| `delete_host` | `{ hostId: string }` | `void` |
| `import_ssh_config` | `{}` | `SshConfigCandidate[]` |
| `save_imported_hosts` | `{ candidates: HostInput[] }` | `HostRecord[]` |
| `connect_host` | `{ hostId: string }` | `ConnectionState` |
| `disconnect_host` | `{ hostId: string }` | `void` |
| `get_connection_states` | `{}` | `ConnectionState[]` |
| `respond_tofu` | `{ hostId: string, hostPort: string, accept: boolean, keyType: string, fingerprint: string, publicKeyB64: string }` | `void` |
| `list_known_hosts` | `{}` | `KnownHostRecord[]` |
| `delete_known_host` | `{ hostPort: string }` | `void` |
| `probe_hosts_tcp` | `{ hostIds: string[] }` | `TcpProbeResult[]` |
| `get_host_snapshots` | `{}` | `HostSnapshot[]` |
| `get_latest_metrics` | `{}` | `HostMetrics[]` |
| `set_visibility_state` | `{ visible: boolean, activeView: string, activeHostId?: string \| null }` | `void` |
| `open_terminal` | `{ hostId: string, cols: number, rows: number, onOutput: Channel<PtyOutputChunk> }` | `TerminalSessionInfo` |
| `write_terminal` | `{ sessionId: string, dataB64: string }` | `void` |
| `resize_terminal` | `{ sessionId: string, cols: number, rows: number }` | `void` |
| `close_terminal` | `{ sessionId: string }` | `void` |
| `get_settings` | `{}` | `AppSettings` |
| `update_settings` | `{ settings: AppSettings }` | `AppSettings` |
| `list_external_themes` | `{}` | `ExternalThemeEntry[]` |
| `import_external_theme` | `{ fileName: string, jsonContent: string }` | `ExternalThemeEntry` |
| `get_themes_dir` | `{}` | `string` |

---

## 5. Backend Reusable Core Requirement (Codex)

- Pin ServerBox's `sbm_parser` in `crates/g0dshell-core/Cargo.toml`:
  ```toml
  sbm_parser = { git = "https://github.com/lollipopkit/ServerBox.git", rev = "284ea119c67a6e77323a75de5ba0193c779c47d3" }
  ```
- Wrap `sbm_parser` behind a `TelemetryCollector` trait in `crates/g0dshell-core/src/collector/`.
- Keep zero-agent `sh -c '...'` execution over multiplexed `russh` channels (semaphore limit `2–3` concurrent `exec` channels per host).
- Implement `Pool` stream abstraction over generic `AsyncRead + AsyncWrite + Unpin + Send + 'static` so Phase 2 JumpHost (`direct-tcpip`) plugs in cleanly.
- Do NOT implement privacy masking.

## 6. Frontend Theme & UI Requirements (Pi)

- Built-in theme: **ONLY `tokyo-night`** (no Everforest built-in, no dual-theme toggle button).
- Open Theme Extension Interface in `src/theme/`:
  - `tokens.css`, `schema.ts`, `tokyo-night.ts`, `registry.ts`, `index.ts`.
  - Missing fields in external JSON themes automatically fall back to `tokyo-night` tokens.
- Use native `<dialog>` (`showModal()`, `overscroll-behavior: contain` on `dialog:modal` and `dialog::backdrop`, no `role="dialog"`/`aria-modal`, `autofocus` on safe/primary control) for Host Form, TOFU Verification, SSH Config Import, and Settings/Theme Extension modals.
- Use standard `scrollbar-color` & `scrollbar-width: thin` with `@supports not (scrollbar-color: auto)` fallback.
- `font-variant-numeric: tabular-nums` on all numeric metrics; crisp 1px subtle borders, zero neon glow/drop-shadow/gradients.
- Only attach `xterm-addon-webgl` when the terminal tab is **currently visible**, and dispose the WebGL addon immediately when hidden to avoid WebView2 WebGL context limits.
- In `src/lib/ipc.ts`, support real Tauri 2 IPC when `"__TAURI_INTERNALS__" in window`, plus a clean dev mock fallback when opened directly in a regular browser via `npm run dev`.
- Do NOT implement one-click privacy masking anywhere.
