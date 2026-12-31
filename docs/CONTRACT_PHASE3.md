# G0Dshell Phase 3 — Polish, Productivity & Desktop Release Contract

> **Purpose**: Frozen Phase 3 incremental contract extending `CONTRACT.md` and `CONTRACT_PHASE2.md` for parallel development by **Codex** (`session_name: "g0dshell-phase3-rust-backend"`) and **Pi** (`session_name: "g0dshell-phase3-react-frontend"`).
> **Strict File Ownership**:
> - **Codex owns ONLY**: `Cargo.toml`, `crates/g0dshell-core/**`, `src-tauri/**`, `scripts/**`.
> - **Pi owns ONLY**: `package.json`, `tsconfig*.json`, `vite.config.ts`, `index.html`, `src/**`.
> - Preserve ALL 54 existing Phase 1+2 commands, 4 events, and 20 tests.

---

## 1. Phase 3 Data Models (`#[serde(rename_all = "camelCase")]`)

### Snippets (SQLite `snippets` table already exists in `schema.sql`)

```ts
export interface SnippetRecord {
  id: string;
  title: string;
  command: string;
  groupName: string;
  targetScope: string | null;   // null = global, or specific hostId / groupName
  autoExec: boolean;            // true = append \r on insert; false = paste only
  sortOrder: number;
}

export interface SnippetInput {
  id?: string | null;
  title: string;
  command: string;
  groupName: string;
  targetScope?: string | null;
  autoExec?: boolean;
  sortOrder?: number;
}
```

### Extended `AppSettings` (backward compatible via `#[serde(default)]`)

```ts
export interface AppSettings {
  themeId: string;              // default: "tokyo-night"
  dashboardView: DashboardViewMode;
  dashboardPollSec: number;     // default: 4
  workbenchPollSec: number;     // default: 2
  minimizeToTray: boolean;      // default: true
  autostart: boolean;           // default: false
  restoreWorkspace: boolean;    // default: true
}
```

### Workspace Layout Persistence (stored in SQLite `app_settings` under key `"workspace_layout"`)

```ts
export type SplitDirection = "horizontal" | "vertical";

export interface TerminalSplitNode {
  type: "leaf" | "split";
  // When type === "leaf":
  paneId?: string;
  hostId?: string;
  // When type === "split":
  direction?: SplitDirection;
  ratio?: number;               // 0.15..0.85, default 0.5
  first?: TerminalSplitNode;
  second?: TerminalSplitNode;
}

export interface SavedTabDescriptor {
  id: string;
  kind: "dashboard" | "host" | "terminal" | "sftp";
  title: string;
  hostId: string | null;
  sftpPath?: string | null;
  splitTree?: TerminalSplitNode | null;
}

export interface WorkspaceLayout {
  version: number;              // 1
  activeTabId: string;
  tabs: SavedTabDescriptor[];
}
```

### Updated `BackupImportSummary` (backward compatible)

```ts
export interface BackupImportSummary {
  hostsImported: number;
  knownHostsImported: number;
  portForwardsImported: number;
  snippetsImported: number;     // NEW (defaults to 0 when importing older Phase 2 backups)
  settingsRestored: boolean;
}
```

---

## 2. Frozen Phase 3 Tauri Commands (`invoke`)

| Command Name | JS Args | Return Type | Notes |
| :--- | :--- | :--- | :--- |
| `list_snippets` | `{}` | `SnippetRecord[]` | Ordered by `sort_order ASC, title ASC` |
| `upsert_snippet` | `{ input: SnippetInput }` | `SnippetRecord` | Create or update snippet |
| `delete_snippet` | `{ snippetId: string }` | `void` | Delete snippet by id |
| `get_workspace_layout` | `{}` | `WorkspaceLayout \| null` | Reads `"workspace_layout"` JSON from `app_settings` |
| `save_workspace_layout` | `{ layout: WorkspaceLayout }` | `void` | Persists `"workspace_layout"` JSON in `app_settings` |
| `delete_external_theme` | `{ fileName: string }` | `void` | Validates single-segment `.json`, deletes from themes dir |
| `open_themes_dir` | `{}` | `void` | Opens `%APPDATA%\G0Dshell\themes` (or portable `data\themes`) in OS file manager |
| `get_autostart_enabled` | `{}` | `boolean` | Reads Windows HKCU `Run\G0Dshell` entry |
| `set_autostart_enabled` | `{ enabled: boolean }` | `boolean` | Writes/removes Windows HKCU `Run\G0Dshell` entry, syncs `AppSettings.autostart`, returns applied state |

*(Total commands after Phase 3: 54 + 9 = 63 Tauri commands.)*

---

## 3. Critical Engineering Constraints (Phase 3)

1. **Terminal Split Panes & WebGL Budget (Pi)**:
   - A terminal tab supports splitting horizontally (left/right) or vertically (top/bottom) up to 4 panes per tab, with a draggable divider (`ratio` clamped to `0.2..0.8`), focus indicator (`1px` `--accent-info` border on focused pane), and close-pane button.
   - Each pane runs its own `xterm.js` + `FitAddon` + `open_terminal` session.
   - **WebGL Context Cap**: Only mount `WebglAddon` when the parent terminal tab is **visible**, and if a tab has > 2 split panes, only mount `WebglAddon` on the **focused** pane (or gracefully fall back to DOM renderer on context loss) so WebView2 NEVER exceeds its 8–16 WebGL context limit.
   - Opening/closing splits or dragging the divider MUST refit affected panes via `FitAddon.fit()` + `resize_terminal()`.
2. **Workspace Layout Restore (Pi + Codex)**:
   - Debounce `save_workspace_layout` (~400ms) whenever tabs, active tab, or split trees change (only when `settings.restoreWorkspace === true`).
   - On startup, if `settings.restoreWorkspace === true` and `get_workspace_layout()` returns tabs, filter out any tabs whose `hostId` no longer exists in `hosts`, keep `dashboard` pinned first, and restore tabs cleanly.
3. **Snippets Library (Pi + Codex)**:
   - Terminal right collapsible drawer now has two clean mode tabs: **Snippets** and **SFTP**.
   - Clicking a snippet sends its `command` (plus `\r` if `autoExec === true`) to the currently **focused** terminal pane via `write_terminal`.
   - Include snippets in `export_encrypted_backup` / `import_encrypted_backup` while staying backward-compatible with Phase 2 backups that omit `snippets` (`#[serde(default)]`).
4. **`Ctrl+K` Global Command Palette (Pi)**:
   - Bind global `keydown` (`(e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k"`), preventing default browser focus jump, plus add a compact `Ctrl+K` pill button in `TopBar.tsx`.
   - Use native `<dialog>` (`showModal()`, no `role="dialog"`/`aria-modal`, `autofocus` on search input).
   - Search Hosts (open Terminal / Workbench / SFTP), Open Tabs, Snippets (run/insert into active terminal or copy), and Actions (Add Host, Import SSH Config, Settings & Themes, Split Right/Down). Full keyboard navigation (`ArrowUp`/`ArrowDown`/`Enter`/`Esc`).
5. **External Theme Manager Polish (Pi + Codex)**:
   - Settings -> Themes section displays color swatch dots (`canvas`, `surface`, `accentInfo`, `accentOk`, `accentWarn`, `accentDanger`), **Open Folder** (`open_themes_dir`), **Import JSON**, **Delete** external theme (`delete_external_theme`, reverting to `tokyo-night` if active), and **Reset to Default (`tokyo-night`)**.
   - Still ONLY `tokyo-night` built-in; ZERO privacy masking.
6. **Windows System Tray, Autostart & Portable Mode (Codex)**:
   - Enable `tauri = { version = "2", features = ["tray-icon"] }` in `src-tauri/Cargo.toml`.
   - Create native tray icon with menu (`Show G0Dshell`, `Hide to Tray`, `Quit`); clicking tray restores & focuses main window.
   - Intercept `WindowEvent::CloseRequested`: if `settings.minimize_to_tray` is `true` and app is not explicitly quitting via Tray `Quit`, call `api.prevent_close()`, `window.hide()`, set `scheduler.native_visibility(false)`, and stop active log streams so background resource usage drops to ~0!
   - **Portable Mode**: On startup in `src-tauri/src/lib.rs`, if `portable.flag` exists next to the executable, resolve data dir to `<exe_dir>\data` (for SQLite + `themes/`) instead of `%APPDATA%\G0Dshell`.
   - **Windows Autostart**: `src-tauri/src/autostart.rs` manages `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` value `G0Dshell` (using `windows-sys` `Win32_System_Registry` with clean unit test / non-destructive test helper).
   - **Release & Portable Build Scripts (`scripts/`)**:
     - `scripts/build-release.ps1`: runs `npm run build` + `cargo build --release -p g0dshell` (and optional `npx tauri build` when `-Installer` is passed), reports binary size.
     - `scripts/package-portable.ps1`: packages `target/release/g0dshell.exe` + `portable.flag` + `README-PORTABLE.txt` into `dist-release/G0Dshell-portable-win64.zip`.
