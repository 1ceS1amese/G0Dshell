/**
 * G0Dshell — Typed IPC layer (Phase 1 frozen contract).
 *
 * All 24 commands and 3 events mirror CONTRACT.md verbatim.
 * When running inside Tauri 2 (`"__TAURI_INTERNALS__" in window`) the real
 * `@tauri-apps/api` invoke / Channel / listen are used. When the UI is opened
 * directly in a normal browser via `npm run dev`, a stateful in-memory mock
 * keeps the entire app interactive (hosts, metrics, TOFU, TCP probe, terminal,
 * settings, external themes) with localStorage persistence.
 */
import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  basenameFromLocalPath,
  joinRemotePath,
  normalizeRemotePath,
  parentRemotePath,
  remoteBaseName,
} from "./remotePath";

/* ------------------------------------------------------------------ */
/* Shared data models (CONTRACT.md §3)                                 */
/* ------------------------------------------------------------------ */

export type AuthType = "password" | "key" | "agent" | "keyboardInteractive";

export interface HostRecord {
  id: string;
  name: string;
  groupName: string;
  host: string;
  port: number;
  username: string;
  authType: AuthType;
  hasSecret: boolean;
  keyPath: string | null;
  jumpHostId: string | null;
  expiresAt: string | null;
  billingNote: string | null;
  tags: string[];
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
}

export interface HostInput {
  id?: string | null;
  name: string;
  groupName: string;
  host: string;
  port: number;
  username: string;
  authType: AuthType;
  secret?: string | null;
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
  hostPort: string;
  keyType: string;
  fingerprint: string;
  publicKeyB64: string;
  mismatch: boolean;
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
  collectedAt: number;
  osInfo: string;
  kernel: string;
  hostname: string;
  uptimeText: string;
  loadAvg: [number, number, number];
  cpuModel: string;
  cpuCores: number;
  cpuPercent: number;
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
  dataB64: string;
  closed: boolean;
  exitStatus: number | null;
}

export type DashboardViewMode = "cards" | "table";

export interface AppSettings {
  themeId: string;
  dashboardView: DashboardViewMode;
  dashboardPollSec: number;
  workbenchPollSec: number;
  minimizeToTray: boolean;
  autostart: boolean;
  restoreWorkspace: boolean;
}

export interface ExternalThemeEntry {
  fileName: string;
  rawJson: string;
  error: string | null;
}

/* ------------------------------------------------------------------ */
/* Phase 2 shared data models (CONTRACT_PHASE2.md §1)                  */
/* ------------------------------------------------------------------ */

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
  state: string;
  status: string;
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
  proto: string;
  state: string;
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
  name: string;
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

export interface SftpEntry {
  name: string;
  path: string;
  isDir: boolean;
  isSymlink: boolean;
  size: number;
  mode: number;
  modifiedAt: number;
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

export interface PortForwardPreset {
  id: string;
  hostId: string;
  name: string;
  localHost: string;
  localPort: number;
  remoteHost: string;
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

export interface BackupImportSummary {
  hostsImported: number;
  knownHostsImported: number;
  portForwardsImported: number;
  snippetsImported: number;
  settingsRestored: boolean;
}

/* ------------------------------------------------------------------ */
/* Phase 3 shared data models (CONTRACT_PHASE3.md §1)                  */
/* ------------------------------------------------------------------ */

export interface SnippetRecord {
  id: string;
  title: string;
  command: string;
  groupName: string;
  targetScope: string | null;
  autoExec: boolean;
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

export type SplitDirection = "horizontal" | "vertical";

export interface TerminalSplitNode {
  type: "leaf" | "split";
  paneId?: string;
  hostId?: string;
  direction?: SplitDirection;
  ratio?: number;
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
  version: number;
  activeTabId: string;
  tabs: SavedTabDescriptor[];
}

export type UnlistenFn = () => void;

/* ------------------------------------------------------------------ */
/* Environment + base64 helpers                                        */
/* ------------------------------------------------------------------ */

export const isTauriRuntime: boolean =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export function encodeBase64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  return encodeBase64Bytes(bytes);
}

export function encodeBase64Bytes(bytes: Uint8Array): string {
  let binary = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, i + CHUNK);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function decodeBase64ToBytes(dataB64: string): Uint8Array {
  const binary = atob(dataB64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function decodeBase64Utf8(dataB64: string): string {
  return new TextDecoder("utf-8").decode(decodeBase64ToBytes(dataB64));
}

export function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  return bytes;
}

/* ------------------------------------------------------------------ */
/* Commands (24, frozen contract)                                      */
/* ------------------------------------------------------------------ */

export function listHosts(): Promise<HostRecord[]> {
  return isTauriRuntime ? invoke<HostRecord[]>("list_hosts", {}) : mock.listHosts();
}

export function upsertHost(input: HostInput): Promise<HostRecord> {
  return isTauriRuntime ? invoke<HostRecord>("upsert_host", { input }) : mock.upsertHost(input);
}

export function deleteHost(hostId: string): Promise<void> {
  return isTauriRuntime ? invoke<void>("delete_host", { hostId }) : mock.deleteHost(hostId);
}

export function importSshConfig(): Promise<SshConfigCandidate[]> {
  return isTauriRuntime
    ? invoke<SshConfigCandidate[]>("import_ssh_config", {})
    : mock.importSshConfig();
}

export function saveImportedHosts(candidates: HostInput[]): Promise<HostRecord[]> {
  return isTauriRuntime
    ? invoke<HostRecord[]>("save_imported_hosts", { candidates })
    : mock.saveImportedHosts(candidates);
}

export function connectHost(hostId: string): Promise<ConnectionState> {
  return isTauriRuntime
    ? invoke<ConnectionState>("connect_host", { hostId })
    : mock.connectHost(hostId);
}

export function disconnectHost(hostId: string): Promise<void> {
  return isTauriRuntime
    ? invoke<void>("disconnect_host", { hostId })
    : mock.disconnectHost(hostId);
}

export function getConnectionStates(): Promise<ConnectionState[]> {
  return isTauriRuntime
    ? invoke<ConnectionState[]>("get_connection_states", {})
    : mock.getConnectionStates();
}

export interface TofuResponseArgs {
  hostId: string;
  hostPort: string;
  accept: boolean;
  keyType: string;
  fingerprint: string;
  publicKeyB64: string;
}

export function respondToTofu(args: TofuResponseArgs): Promise<void> {
  return isTauriRuntime
    ? invoke<void>("respond_tofu", {
        hostId: args.hostId,
        hostPort: args.hostPort,
        accept: args.accept,
        keyType: args.keyType,
        fingerprint: args.fingerprint,
        publicKeyB64: args.publicKeyB64,
      })
    : mock.respondToTofu(args);
}

export function listKnownHosts(): Promise<KnownHostRecord[]> {
  return isTauriRuntime ? invoke<KnownHostRecord[]>("list_known_hosts", {}) : mock.listKnownHosts();
}

export function deleteKnownHost(hostPort: string): Promise<void> {
  return isTauriRuntime
    ? invoke<void>("delete_known_host", { hostPort })
    : mock.deleteKnownHost(hostPort);
}

export function probeHostsTcp(hostIds: string[]): Promise<TcpProbeResult[]> {
  return isTauriRuntime
    ? invoke<TcpProbeResult[]>("probe_hosts_tcp", { hostIds })
    : mock.probeHostsTcp(hostIds);
}

export function getHostSnapshots(): Promise<HostSnapshot[]> {
  return isTauriRuntime
    ? invoke<HostSnapshot[]>("get_host_snapshots", {})
    : mock.getHostSnapshots();
}

export function getLatestMetrics(): Promise<HostMetrics[]> {
  return isTauriRuntime
    ? invoke<HostMetrics[]>("get_latest_metrics", {})
    : mock.getLatestMetrics();
}

export function setVisibilityState(
  visible: boolean,
  activeView: string,
  activeHostId?: string | null,
): Promise<void> {
  return isTauriRuntime
    ? invoke<void>("set_visibility_state", {
        visible,
        activeView,
        activeHostId: activeHostId ?? null,
      })
    : mock.setVisibilityState(visible, activeView, activeHostId ?? null);
}

export function openTerminal(
  hostId: string,
  cols: number,
  rows: number,
  onOutput: (chunk: PtyOutputChunk) => void,
): Promise<TerminalSessionInfo> {
  if (isTauriRuntime) {
    const channel = new Channel<PtyOutputChunk>();
    channel.onmessage = onOutput;
    return invoke<TerminalSessionInfo>("open_terminal", {
      hostId,
      cols,
      rows,
      onOutput: channel,
    });
  }
  return mock.openTerminal(hostId, cols, rows, onOutput);
}

export function writeTerminal(sessionId: string, dataB64: string): Promise<void> {
  return isTauriRuntime
    ? invoke<void>("write_terminal", { sessionId, dataB64 })
    : mock.writeTerminal(sessionId, dataB64);
}

export function resizeTerminal(sessionId: string, cols: number, rows: number): Promise<void> {
  return isTauriRuntime
    ? invoke<void>("resize_terminal", { sessionId, cols, rows })
    : mock.resizeTerminal(sessionId, cols, rows);
}

export function closeTerminal(sessionId: string): Promise<void> {
  return isTauriRuntime
    ? invoke<void>("close_terminal", { sessionId })
    : mock.closeTerminal(sessionId);
}

export function getSettings(): Promise<AppSettings> {
  return isTauriRuntime ? invoke<AppSettings>("get_settings", {}) : mock.getSettings();
}

export function updateSettings(settings: AppSettings): Promise<AppSettings> {
  return isTauriRuntime
    ? invoke<AppSettings>("update_settings", { settings })
    : mock.updateSettings(settings);
}

export function listExternalThemes(): Promise<ExternalThemeEntry[]> {
  return isTauriRuntime
    ? invoke<ExternalThemeEntry[]>("list_external_themes", {})
    : mock.listExternalThemes();
}

export function importExternalTheme(
  fileName: string,
  jsonContent: string,
): Promise<ExternalThemeEntry> {
  return isTauriRuntime
    ? invoke<ExternalThemeEntry>("import_external_theme", { fileName, jsonContent })
    : mock.importExternalTheme(fileName, jsonContent);
}

export function getThemesDir(): Promise<string> {
  return isTauriRuntime ? invoke<string>("get_themes_dir", {}) : mock.getThemesDir();
}

/* ------------------------------------------------------------------ */
/* Phase 2 commands (30 — CONTRACT_PHASE2.md §2)                       */
/* ------------------------------------------------------------------ */

/* ------------------------- L2 Workbench ------------------------- */

export function wbPollActivity(hostId: string): Promise<ActivitySample> {
  return isTauriRuntime
    ? invoke<ActivitySample>("wb_poll_activity", { hostId })
    : mock.wbPollActivity(hostId);
}

export function wbListProcesses(hostId: string): Promise<ProcessListResult> {
  return isTauriRuntime
    ? invoke<ProcessListResult>("wb_list_processes", { hostId })
    : mock.wbListProcesses(hostId);
}

export function wbKillProcess(
  hostId: string,
  pid: number,
  force: boolean,
  useSudo: boolean,
): Promise<void> {
  return isTauriRuntime
    ? invoke<void>("wb_kill_process", { hostId, pid, force, useSudo })
    : mock.wbKillProcess(hostId, pid, force, useSudo);
}

export function wbListServices(hostId: string): Promise<ServiceListResult> {
  return isTauriRuntime
    ? invoke<ServiceListResult>("wb_list_services", { hostId })
    : mock.wbListServices(hostId);
}

export function wbServiceAction(
  hostId: string,
  unit: string,
  action: ServiceAction,
  useSudo: boolean,
): Promise<void> {
  return isTauriRuntime
    ? invoke<void>("wb_service_action", { hostId, unit, action, useSudo })
    : mock.wbServiceAction(hostId, unit, action, useSudo);
}

export function wbStreamJournal(
  hostId: string,
  unit: string,
  tailLines: number,
  useSudo: boolean,
  onChunk: (chunk: LogStreamChunk) => void,
): Promise<LogStreamInfo> {
  if (isTauriRuntime) {
    const channel = new Channel<LogStreamChunk>();
    channel.onmessage = onChunk;
    return invoke<LogStreamInfo>("wb_stream_journal", {
      hostId,
      unit,
      tailLines,
      useSudo,
      onChunk: channel,
    });
  }
  return mock.wbStreamJournal(hostId, unit, tailLines, useSudo, onChunk);
}

export function wbListContainers(hostId: string, useSudo: boolean): Promise<ContainerListResult> {
  return isTauriRuntime
    ? invoke<ContainerListResult>("wb_list_containers", { hostId, useSudo })
    : mock.wbListContainers(hostId, useSudo);
}

export function wbContainerAction(
  hostId: string,
  runtime: string,
  containerId: string,
  action: ContainerAction,
  useSudo: boolean,
): Promise<void> {
  return isTauriRuntime
    ? invoke<void>("wb_container_action", {
        hostId,
        runtime,
        containerId,
        action,
        useSudo,
      })
    : mock.wbContainerAction(hostId, runtime, containerId, action, useSudo);
}

export function wbStreamContainerLogs(
  hostId: string,
  runtime: string,
  containerId: string,
  tailLines: number,
  useSudo: boolean,
  onChunk: (chunk: LogStreamChunk) => void,
): Promise<LogStreamInfo> {
  if (isTauriRuntime) {
    const channel = new Channel<LogStreamChunk>();
    channel.onmessage = onChunk;
    return invoke<LogStreamInfo>("wb_stream_container_logs", {
      hostId,
      runtime,
      containerId,
      tailLines,
      useSudo,
      onChunk: channel,
    });
  }
  return mock.wbStreamContainerLogs(hostId, runtime, containerId, tailLines, useSudo, onChunk);
}

export function wbStopLogStream(streamId: string): Promise<void> {
  return isTauriRuntime
    ? invoke<void>("wb_stop_log_stream", { streamId })
    : mock.wbStopLogStream(streamId);
}

export function wbListNetwork(hostId: string, useSudo: boolean): Promise<NetworkListResult> {
  return isTauriRuntime
    ? invoke<NetworkListResult>("wb_list_network", { hostId, useSudo })
    : mock.wbListNetwork(hostId, useSudo);
}

export function wbProbeEnv(hostId: string): Promise<EnvProbeResult> {
  return isTauriRuntime
    ? invoke<EnvProbeResult>("wb_probe_env", { hostId })
    : mock.wbProbeEnv(hostId);
}

/* ------------------------- L3 SFTP ------------------------- */

export function sftpListDir(hostId: string, path: string): Promise<SftpDirListing> {
  return isTauriRuntime
    ? invoke<SftpDirListing>("sftp_list_dir", { hostId, path })
    : mock.sftpListDir(hostId, path);
}

export function sftpMkdir(hostId: string, path: string): Promise<void> {
  return isTauriRuntime
    ? invoke<void>("sftp_mkdir", { hostId, path })
    : mock.sftpMkdir(hostId, path);
}

export function sftpRename(hostId: string, oldPath: string, newPath: string): Promise<void> {
  return isTauriRuntime
    ? invoke<void>("sftp_rename", { hostId, oldPath, newPath })
    : mock.sftpRename(hostId, oldPath, newPath);
}

export function sftpDelete(hostId: string, path: string, isDir: boolean): Promise<void> {
  return isTauriRuntime
    ? invoke<void>("sftp_delete", { hostId, path, isDir })
    : mock.sftpDelete(hostId, path, isDir);
}

export function sftpReadTextFile(hostId: string, path: string): Promise<RemoteTextFile> {
  return isTauriRuntime
    ? invoke<RemoteTextFile>("sftp_read_text_file", { hostId, path })
    : mock.sftpReadTextFile(hostId, path);
}

export function sftpWriteTextFile(
  hostId: string,
  path: string,
  content: string,
  lineEnding: LineEnding,
  mode: number,
): Promise<void> {
  return isTauriRuntime
    ? invoke<void>("sftp_write_text_file", { hostId, path, content, lineEnding, mode })
    : mock.sftpWriteTextFile(hostId, path, content, lineEnding, mode);
}

export function sftpUploadFile(
  hostId: string,
  localPath: string,
  remotePath: string,
  onProgress: (progress: TransferProgress) => void,
): Promise<TransferProgress> {
  if (isTauriRuntime) {
    const channel = new Channel<TransferProgress>();
    channel.onmessage = onProgress;
    return invoke<TransferProgress>("sftp_upload_file", {
      hostId,
      localPath,
      remotePath,
      onProgress: channel,
    });
  }
  return mock.sftpUploadFile(hostId, localPath, remotePath, onProgress);
}

export function sftpDownloadFile(
  hostId: string,
  remotePath: string,
  localPath: string,
  onProgress: (progress: TransferProgress) => void,
): Promise<TransferProgress> {
  if (isTauriRuntime) {
    const channel = new Channel<TransferProgress>();
    channel.onmessage = onProgress;
    return invoke<TransferProgress>("sftp_download_file", {
      hostId,
      remotePath,
      localPath,
      onProgress: channel,
    });
  }
  return mock.sftpDownloadFile(hostId, remotePath, localPath, onProgress);
}

export function sftpUploadBytes(
  hostId: string,
  remotePath: string,
  dataB64: string,
): Promise<void> {
  return isTauriRuntime
    ? invoke<void>("sftp_upload_bytes", { hostId, remotePath, dataB64 })
    : mock.sftpUploadBytes(hostId, remotePath, dataB64);
}

export function sftpDownloadBytes(hostId: string, remotePath: string): Promise<string> {
  return isTauriRuntime
    ? invoke<string>("sftp_download_bytes", { hostId, remotePath })
    : mock.sftpDownloadBytes(hostId, remotePath);
}

/* ------------------------- Port forwarding ------------------------- */

export function listPortForwards(hostId?: string | null): Promise<PortForwardPreset[]> {
  return isTauriRuntime
    ? invoke<PortForwardPreset[]>("list_port_forwards", { hostId: hostId ?? null })
    : mock.listPortForwards(hostId ?? null);
}

export function upsertPortForward(input: PortForwardInput): Promise<PortForwardPreset> {
  return isTauriRuntime
    ? invoke<PortForwardPreset>("upsert_port_forward", { input })
    : mock.upsertPortForward(input);
}

export function deletePortForward(presetId: string): Promise<void> {
  return isTauriRuntime
    ? invoke<void>("delete_port_forward", { presetId })
    : mock.deletePortForward(presetId);
}

export function startPortForward(presetId: string): Promise<PortForwardState> {
  return isTauriRuntime
    ? invoke<PortForwardState>("start_port_forward", { presetId })
    : mock.startPortForward(presetId);
}

export function stopPortForward(presetId: string): Promise<void> {
  return isTauriRuntime
    ? invoke<void>("stop_port_forward", { presetId })
    : mock.stopPortForward(presetId);
}

export function getPortForwardStates(): Promise<PortForwardState[]> {
  return isTauriRuntime
    ? invoke<PortForwardState[]>("get_port_forward_states", {})
    : mock.getPortForwardStates();
}

/* ------------------------- Encrypted backup ------------------------- */

export function exportEncryptedBackup(passphrase: string): Promise<string> {
  return isTauriRuntime
    ? invoke<string>("export_encrypted_backup", { passphrase })
    : mock.exportEncryptedBackup(passphrase);
}

export function importEncryptedBackup(
  backupJson: string,
  passphrase: string,
  replaceExisting: boolean,
): Promise<BackupImportSummary> {
  return isTauriRuntime
    ? invoke<BackupImportSummary>("import_encrypted_backup", {
        backupJson,
        passphrase,
        replaceExisting,
      })
    : mock.importEncryptedBackup(backupJson, passphrase, replaceExisting);
}

/* ------------------------------------------------------------------ */
/* Phase 3 commands (9 — CONTRACT_PHASE3.md §2)                       */
/* ------------------------------------------------------------------ */

export function listSnippets(): Promise<SnippetRecord[]> {
  return isTauriRuntime ? invoke<SnippetRecord[]>("list_snippets", {}) : mock.listSnippets();
}

export function upsertSnippet(input: SnippetInput): Promise<SnippetRecord> {
  return isTauriRuntime
    ? invoke<SnippetRecord>("upsert_snippet", { input })
    : mock.upsertSnippet(input);
}

export function deleteSnippet(snippetId: string): Promise<void> {
  return isTauriRuntime
    ? invoke<void>("delete_snippet", { snippetId })
    : mock.deleteSnippet(snippetId);
}

export function getWorkspaceLayout(): Promise<WorkspaceLayout | null> {
  return isTauriRuntime
    ? invoke<WorkspaceLayout | null>("get_workspace_layout", {})
    : mock.getWorkspaceLayout();
}

export function saveWorkspaceLayout(layout: WorkspaceLayout): Promise<void> {
  return isTauriRuntime
    ? invoke<void>("save_workspace_layout", { layout })
    : mock.saveWorkspaceLayout(layout);
}

export function deleteExternalTheme(fileName: string): Promise<void> {
  return isTauriRuntime
    ? invoke<void>("delete_external_theme", { fileName })
    : mock.deleteExternalTheme(fileName);
}

export function openThemesDir(): Promise<void> {
  return isTauriRuntime ? invoke<void>("open_themes_dir", {}) : mock.openThemesDir();
}

export function getAutostartEnabled(): Promise<boolean> {
  return isTauriRuntime
    ? invoke<boolean>("get_autostart_enabled", {})
    : mock.getAutostartEnabled();
}

export function setAutostartEnabled(enabled: boolean): Promise<boolean> {
  return isTauriRuntime
    ? invoke<boolean>("set_autostart_enabled", { enabled })
    : mock.setAutostartEnabled(enabled);
}

/* ------------------------------------------------------------------ */
/* Events (4, frozen contract)                                        */
/* ------------------------------------------------------------------ */

function subscribe<T>(eventName: string, callback: (payload: T) => void): Promise<UnlistenFn> {
  if (isTauriRuntime) {
    return listen<T>(eventName, (event) => callback(event.payload)).then(
      (unlisten) => () => unlisten(),
    );
  }
  return Promise.resolve(mock.onEvent(eventName, callback));
}

export function onMetricsUpdate(callback: (metrics: HostMetrics) => void): Promise<UnlistenFn> {
  return subscribe<HostMetrics>("metrics:update", callback);
}

export function onConnectionState(
  callback: (state: ConnectionState) => void,
): Promise<UnlistenFn> {
  return subscribe<ConnectionState>("connection:state", callback);
}

export function onTofuVerify(callback: (request: TofuVerifyRequest) => void): Promise<UnlistenFn> {
  return subscribe<TofuVerifyRequest>("tofu:verify", callback);
}

export function onPortForwardState(
  callback: (state: PortForwardState) => void,
): Promise<UnlistenFn> {
  return subscribe<PortForwardState>("forward:state", callback);
}

/* ------------------------------------------------------------------ */
/* Visibility bridge                                                   */
/* ------------------------------------------------------------------ */

export interface VisibilityContext {
  activeView: string;
  activeHostId: string | null;
}

/**
 * Hooks `document.visibilitychange` and reports visibility + active view to
 * the backend scheduler so polling suspends when the window is hidden.
 */
export function installVisibilityBridge(
  getContext: () => VisibilityContext,
): () => void {
  const report = () => {
    const ctx = getContext();
    void setVisibilityState(document.visibilityState === "visible", ctx.activeView, ctx.activeHostId).catch(
      () => {},
    );
  };
  document.addEventListener("visibilitychange", report);
  report();
  return () => {
    document.removeEventListener("visibilitychange", report);
  };
}

/* ------------------------------------------------------------------ */
/* Dev mock (regular browser preview)                                  */
/* ------------------------------------------------------------------ */

const MOCK_STORAGE_KEY = "g0dshell.mock.v2";
const MOCK_THEMES_DIR = "%APPDATA%\\G0Dshell\\themes";

interface MockPersisted {
  hosts: HostRecord[];
  knownHosts: KnownHostRecord[];
  settings: AppSettings;
  externalThemes: ExternalThemeEntry[];
  portForwards: PortForwardPreset[];
  snippets: SnippetRecord[];
  workspaceLayout: WorkspaceLayout | null;
}

const DEFAULT_SETTINGS: AppSettings = {
  themeId: "tokyo-night",
  dashboardView: "cards",
  dashboardPollSec: 4,
  workbenchPollSec: 2,
  minimizeToTray: true,
  autostart: false,
  restoreWorkspace: true,
};

function nowMs(): number {
  return Date.now();
}

function makeHost(partial: Partial<HostRecord> & Pick<HostRecord, "id" | "name" | "groupName" | "host" | "username">): HostRecord {
  const t = nowMs();
  return {
    port: 22,
    authType: "key",
    hasSecret: true,
    keyPath: "~/.ssh/id_ed25519",
    jumpHostId: null,
    expiresAt: null,
    billingNote: null,
    tags: [],
    sortOrder: 0,
    createdAt: t,
    updatedAt: t,
    ...partial,
  };
}

function seedHosts(): HostRecord[] {
  const soon = new Date(Date.now() + 12 * 86400_000).toISOString().slice(0, 10);
  const later = new Date(Date.now() + 220 * 86400_000).toISOString().slice(0, 10);
  const far = new Date(Date.now() + 320 * 86400_000).toISOString().slice(0, 10);
  return [
    makeHost({
      id: "h-1",
      name: "腾讯小水管",
      groupName: "国内",
      host: "203.0.113.10",
      username: "root",
      expiresAt: later,
      billingNote: "腾讯云轻量 · 上海 · ¥32/月",
      tags: ["web", "nginx"],
      sortOrder: 0,
    }),
    makeHost({
      id: "h-2",
      name: "香港中转跳板",
      groupName: "中转",
      host: "198.51.100.20",
      username: "ops",
      authType: "key",
      expiresAt: later,
      billingNote: "香港 CN2 · $8/月",
      tags: ["jump", "relay"],
      sortOrder: 1,
    }),
    makeHost({
      id: "h-3",
      name: "日本落地节点",
      groupName: "海外",
      host: "192.0.2.30",
      username: "root",
      expiresAt: soon,
      billingNote: "东京 · $6/月 · 即将续费",
      tags: ["cdn", "edge"],
      sortOrder: 2,
    }),
    makeHost({
      id: "h-4",
      name: "新加坡博客",
      groupName: "海外",
      host: "203.0.113.40",
      username: "deploy",
      expiresAt: far,
      billingNote: "新加坡 · 个人博客站点",
      tags: ["blog", "halo"],
      sortOrder: 3,
    }),
    makeHost({
      id: "h-5",
      name: "内网数据库",
      groupName: "内网",
      host: "10.20.30.41",
      username: "dba",
      jumpHostId: "h-2",
      expiresAt: later,
      billingNote: "仅内网可达 · 经香港跳板机",
      tags: ["internal", "mysql"],
      sortOrder: 4,
    }),
  ];
}

function seedPortForwards(): PortForwardPreset[] {
  const t = nowMs();
  return [
    {
      id: "pf-seed-1",
      hostId: "h-1",
      name: "Grafana 面板",
      localHost: "127.0.0.1",
      localPort: 3000,
      remoteHost: "127.0.0.1",
      remotePort: 3000,
      autoStart: false,
      createdAt: t,
    },
    {
      id: "pf-seed-2",
      hostId: "h-1",
      name: "Postgres 本地转发",
      localHost: "127.0.0.1",
      localPort: 15432,
      remoteHost: "127.0.0.1",
      remotePort: 5432,
      autoStart: true,
      createdAt: t + 1,
    },
    {
      id: "pf-seed-3",
      hostId: "h-2",
      name: "Redis 本地转发",
      localHost: "127.0.0.1",
      localPort: 16379,
      remoteHost: "127.0.0.1",
      remotePort: 6379,
      autoStart: false,
      createdAt: t + 2,
    },
  ];
}

function seedSnippets(): SnippetRecord[] {
  return [
    {
      id: "sn-seed-1",
      title: "按文件系统查看磁盘占用",
      command: "df -hT -x tmpfs -x devtmpfs",
      groupName: "存储",
      targetScope: null,
      autoExec: true,
      sortOrder: 0,
    },
    {
      id: "sn-seed-2",
      title: "CPU 占用最高的进程",
      command: "ps -eo pid,user,%cpu,%mem,comm --sort=-%cpu | head -n 15",
      groupName: "进程",
      targetScope: null,
      autoExec: true,
      sortOrder: 1,
    },
    {
      id: "sn-seed-3",
      title: "查看失败的 systemd 服务",
      command: "systemctl --failed --no-pager",
      groupName: "服务",
      targetScope: null,
      autoExec: true,
      sortOrder: 2,
    },
    {
      id: "sn-seed-4",
      title: "查看监听的 TCP/UDP 端口",
      command: "ss -tulpn",
      groupName: "网络",
      targetScope: null,
      autoExec: true,
      sortOrder: 3,
    },
    {
      id: "sn-seed-5",
      title: "测试并重载 Nginx 配置",
      command: "nginx -t && systemctl reload nginx",
      groupName: "Web",
      targetScope: null,
      autoExec: false,
      sortOrder: 4,
    },
  ];
}

class DevMock {
  private persisted: MockPersisted;
  private listeners = new Map<string, Set<(payload: unknown) => void>>();
  private connectionStates = new Map<string, ConnectionState>();
  private metrics = new Map<string, HostMetrics>();
  private snapshots = new Map<string, HostSnapshot>();
  private sessions = new Map<string, { hostId: string; onOutput: (c: PtyOutputChunk) => void; input: string }>();
  private sessionCounter = 1;
  private tickTimer: number | null = null;
  private visible = true;
  private pendingTofu = new Map<string, TofuVerifyRequest>();

  /* Phase 2 mock state */
  private activitySamples = new Map<string, ActivitySample>();
  private processLists = new Map<string, ProcessItem[]>();
  private serviceLists = new Map<string, ServiceItem[]>();
  private containerLists = new Map<string, ContainerItem[]>();
  private logStreams = new Map<string, { timer: number | null; stopped: boolean }>();
  private logStreamCounter = 1;
  private sftpFs = new Map<string, MockFsNode>();
  private transferCounter = 1;
  private portForwardStates = new Map<string, PortForwardState>();

  constructor() {
    this.persisted = this.load();
    this.seedRuntimeState();
    this.seedSftpFs();
    this.startTicker();
  }

  /* ---------------- persistence ---------------- */

  private load(): MockPersisted {
    try {
      const raw = localStorage.getItem(MOCK_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<MockPersisted>;
        return {
          hosts: Array.isArray(parsed.hosts) ? parsed.hosts : seedHosts(),
          knownHosts: Array.isArray(parsed.knownHosts) ? parsed.knownHosts : [],
          settings: { ...DEFAULT_SETTINGS, ...(parsed.settings ?? {}) },
          externalThemes: Array.isArray(parsed.externalThemes) ? parsed.externalThemes : [],
          portForwards: Array.isArray(parsed.portForwards)
            ? parsed.portForwards
            : seedPortForwards(),
          snippets: Array.isArray(parsed.snippets) ? parsed.snippets : seedSnippets(),
          workspaceLayout: parsed.workspaceLayout ?? null,
        };
      }
    } catch {
      // fall through to fresh seed
    }
    const fresh: MockPersisted = {
      hosts: seedHosts(),
      knownHosts: [],
      settings: { ...DEFAULT_SETTINGS },
      externalThemes: [],
      portForwards: seedPortForwards(),
      snippets: seedSnippets(),
      workspaceLayout: null,
    };
    this.persist(fresh);
    return fresh;
  }

  private persist(data: MockPersisted = this.persisted) {
    try {
      localStorage.setItem(MOCK_STORAGE_KEY, JSON.stringify(data));
    } catch {
      // storage unavailable (private mode) — mock still works in memory
    }
  }

  /* ---------------- events ---------------- */

  onEvent<T>(eventName: string, callback: (payload: T) => void): UnlistenFn {
    let set = this.listeners.get(eventName);
    if (!set) {
      set = new Set();
      this.listeners.set(eventName, set);
    }
    const wrapped = (payload: unknown) => callback(payload as T);
    set.add(wrapped);
    return () => {
      set?.delete(wrapped);
    };
  }

  private emit(eventName: string, payload: unknown) {
    const set = this.listeners.get(eventName);
    if (!set) return;
    for (const listener of set) {
      try {
        listener(payload);
      } catch {
        // ignore listener failure
      }
    }
  }

  private emitConnection(state: ConnectionState) {
    this.connectionStates.set(state.hostId, state);
    this.emit("connection:state", state);
  }

  /* ---------------- runtime seed ---------------- */

  private seedRuntimeState() {
    const now = nowMs();
    const onlineHosts = ["h-1", "h-2", "h-4"];
    for (const host of this.persisted.hosts) {
      const online = onlineHosts.includes(host.id);
      this.connectionStates.set(host.id, {
        hostId: host.id,
        status: online ? "connected" : "disconnected",
        activeChannels: online ? 1 : 0,
        rttMs: online ? 18 + Math.round(Math.random() * 90) : null,
        errorMessage: null,
        updatedAt: now,
      });
      if (online) {
        this.metrics.set(host.id, this.makeMetrics(host, now));
      } else {
        this.snapshots.set(host.id, this.makeSnapshot(host, now));
      }
    }
  }

  private makeMetrics(host: HostRecord, at: number): HostMetrics {
    const prev = this.metrics.get(host.id);
    const specs = mockSpec(host.id);
    const drift = (base: number, range: number) =>
      Math.max(1, Math.min(99.5, base + (Math.random() - 0.5) * range));
    return {
      hostId: host.id,
      collectedAt: at,
      osInfo: specs.osInfo,
      kernel: specs.kernel,
      hostname: host.name,
      uptimeText: specs.uptime,
      loadAvg: [
        Number((specs.load * (0.8 + Math.random() * 0.5)).toFixed(2)),
        Number((specs.load * (0.7 + Math.random() * 0.4)).toFixed(2)),
        Number((specs.load * (0.6 + Math.random() * 0.3)).toFixed(2)),
      ],
      cpuModel: specs.cpuModel,
      cpuCores: specs.cpuCores,
      cpuPercent: prev ? drift(prev.cpuPercent, 14) : drift(specs.cpuBase, 14),
      memUsedBytes: specs.memTotal * (prev ? drift((prev.memUsedBytes / prev.memTotalBytes) * 100, 3) / 100 : specs.memUsedRatio),
      memTotalBytes: specs.memTotal,
      swapUsedBytes: specs.swapTotal * specs.swapUsedRatio,
      swapTotalBytes: specs.swapTotal,
      rootDiskUsedBytes: specs.diskTotal * specs.diskUsedRatio,
      rootDiskTotalBytes: specs.diskTotal,
      netRxBytesPerSec: Math.round(specs.rxBase * (0.4 + Math.random() * 1.4)),
      netTxBytesPerSec: Math.round(specs.txBase * (0.4 + Math.random() * 1.4)),
    };
  }

  private makeSnapshot(host: HostRecord, at: number): HostSnapshot {
    const specs = mockSpec(host.id);
    return {
      hostId: host.id,
      osInfo: specs.osInfo,
      kernel: specs.kernel,
      cpuModel: specs.cpuModel,
      cpuCores: specs.cpuCores,
      memTotalBytes: specs.memTotal,
      diskTotalBytes: specs.diskTotal,
      lastMetrics: this.metrics.get(host.id) ?? null,
      updatedAt: at,
    };
  }

  private startTicker() {
    if (this.tickTimer !== null) return;
    this.tickTimer = window.setInterval(() => {
      if (!this.visible) return;
      const now = nowMs();
      for (const host of this.persisted.hosts) {
        const state = this.connectionStates.get(host.id);
        if (state?.status !== "connected") continue;
        const next = this.makeMetrics(host, now);
        this.metrics.set(host.id, next);
        this.emit("metrics:update", next);
        const rtt = state.rttMs;
        if (rtt !== null) {
          const jitter = Math.max(4, Math.round(rtt + (Math.random() - 0.5) * 6));
          const updated = { ...state, rttMs: jitter, updatedAt: now };
          this.connectionStates.set(host.id, updated);
        }
      }
    }, 1500);
  }

  /* ---------------- host commands ---------------- */

  async listHosts(): Promise<HostRecord[]> {
    return [...this.persisted.hosts].sort((a, b) => a.sortOrder - b.sortOrder);
  }

  async upsertHost(input: HostInput): Promise<HostRecord> {
    const t = nowMs();
    if (input.id) {
      const idx = this.persisted.hosts.findIndex((h) => h.id === input.id);
      if (idx >= 0) {
        const existing = this.persisted.hosts[idx];
        const updated: HostRecord = {
          ...existing,
          name: input.name,
          groupName: input.groupName,
          host: input.host,
          port: input.port,
          username: input.username,
          authType: input.authType,
          hasSecret: input.secret ? true : existing.hasSecret,
          keyPath: input.keyPath ?? null,
          jumpHostId: input.jumpHostId ?? null,
          expiresAt: input.expiresAt ?? null,
          billingNote: input.billingNote ?? null,
          tags: input.tags ?? existing.tags,
          sortOrder: input.sortOrder ?? existing.sortOrder,
          updatedAt: t,
        };
        this.persisted.hosts[idx] = updated;
        this.persist();
        return updated;
      }
    }
    const created: HostRecord = {
      id: input.id ?? `h-${Math.random().toString(36).slice(2, 10)}`,
      name: input.name,
      groupName: input.groupName,
      host: input.host,
      port: input.port,
      username: input.username,
      authType: input.authType,
      hasSecret: !!input.secret,
      keyPath: input.keyPath ?? null,
      jumpHostId: input.jumpHostId ?? null,
      expiresAt: input.expiresAt ?? null,
      billingNote: input.billingNote ?? null,
      tags: input.tags ?? [],
      sortOrder: input.sortOrder ?? this.persisted.hosts.length,
      createdAt: t,
      updatedAt: t,
    };
    this.persisted.hosts.push(created);
    this.persist();
    this.connectionStates.set(created.id, {
      hostId: created.id,
      status: "disconnected",
      activeChannels: 0,
      rttMs: null,
      errorMessage: null,
      updatedAt: t,
    });
    this.snapshots.set(created.id, this.makeSnapshot(created, t));
    return created;
  }

  async deleteHost(hostId: string): Promise<void> {
    this.persisted.hosts = this.persisted.hosts.filter((h) => h.id !== hostId);
    this.connectionStates.delete(hostId);
    this.metrics.delete(hostId);
    this.snapshots.delete(hostId);
    this.persist();
  }

  async importSshConfig(): Promise<SshConfigCandidate[]> {
    return [
      {
        alias: "上海备用节点",
        host: "203.0.113.11",
        port: 22,
        username: "root",
        keyPath: "~/.ssh/id_ed25519",
        proxyJump: null,
      },
      {
        alias: "测试环境 API",
        host: "198.51.100.32",
        port: 2222,
        username: "ubuntu",
        keyPath: "~/.ssh/staging_ed25519",
        proxyJump: null,
      },
      {
        alias: "香港跳板-备用",
        host: "198.51.100.20",
        port: 22,
        username: "ops",
        keyPath: "~/.ssh/id_ed25519",
        proxyJump: null,
      },
      {
        alias: "内网数据库-只读",
        host: "10.20.30.42",
        port: 22,
        username: "dba",
        keyPath: "~/.ssh/id_rsa",
        proxyJump: "香港跳板-备用",
      },
      {
        alias: "家里路由器",
        host: "192.168.1.1",
        port: 22,
        username: "admin",
        keyPath: null,
        proxyJump: null,
      },
    ];
  }

  async saveImportedHosts(candidates: HostInput[]): Promise<HostRecord[]> {
    const saved: HostRecord[] = [];
    for (const candidate of candidates) {
      saved.push(await this.upsertHost({ ...candidate, groupName: candidate.groupName || "imported" }));
    }
    return saved;
  }

  /* ---------------- connection / TOFU ---------------- */

  private setConnectionState(hostId: string, patch: Partial<ConnectionState>) {
    const prev = this.connectionStates.get(hostId) ?? {
      hostId,
      status: "disconnected" as ConnStatus,
      activeChannels: 0,
      rttMs: null,
      errorMessage: null,
      updatedAt: nowMs(),
    };
    this.emitConnection({ ...prev, ...patch, hostId, updatedAt: nowMs() });
  }

  async connectHost(hostId: string): Promise<ConnectionState> {
    const host = this.persisted.hosts.find((h) => h.id === hostId);
    if (!host) throw new Error(`未找到主机 ${hostId}`);

    if (hostId === "h-5" && !this.persisted.knownHosts.some((k) => k.hostPort === `${host.host}:${host.port}`)) {
      const request: TofuVerifyRequest = {
        hostId,
        hostPort: `${host.host}:${host.port}`,
        keyType: "ssh-ed25519",
        fingerprint: "SHA256:6uY1n8X0kQx3Tf0l9dQx8b2Yc7rP4mZ1sV5wK9aH2eM",
        publicKeyB64:
          "AAAAC3NzaC1lZDI1NTE5AAAAIMockHostKeyForG0DshellDemoOnly0000000000",
        mismatch: false,
        previousFingerprint: null,
      };
      this.pendingTofu.set(hostId, request);
      this.setConnectionState(hostId, {
        status: "verifyingHostKey",
        errorMessage: null,
        activeChannels: 0,
      });
      this.emit("tofu:verify", request);
      return this.connectionStates.get(hostId)!;
    }

    this.setConnectionState(hostId, { status: "connecting", errorMessage: null });
    await new Promise((resolve) => window.setTimeout(resolve, 350));
    const metrics = this.makeMetrics(host, nowMs());
    this.metrics.set(hostId, metrics);
    this.setConnectionState(hostId, {
      status: "connected",
      activeChannels: 1,
      rttMs: 12 + Math.round(Math.random() * 80),
      errorMessage: null,
    });
    this.emit("metrics:update", metrics);
    return this.connectionStates.get(hostId)!;
  }

  async disconnectHost(hostId: string): Promise<void> {
    this.setConnectionState(hostId, {
      status: "disconnected",
      activeChannels: 0,
      rttMs: null,
      errorMessage: null,
    });
  }

  async getConnectionStates(): Promise<ConnectionState[]> {
    return [...this.connectionStates.values()];
  }

  async respondToTofu(args: TofuResponseArgs): Promise<void> {
    const pending = this.pendingTofu.get(args.hostId);
    this.pendingTofu.delete(args.hostId);
    if (args.accept) {
      this.persisted.knownHosts = [
        ...this.persisted.knownHosts.filter((k) => k.hostPort !== args.hostPort),
        {
          hostPort: args.hostPort,
          keyType: args.keyType,
          fingerprint: args.fingerprint,
          publicKeyB64: args.publicKeyB64,
          firstSeenAt: nowMs(),
          lastSeenAt: nowMs(),
        },
      ];
      this.persist();
      this.setConnectionState(args.hostId, { status: "connecting", errorMessage: null });
      await new Promise((resolve) => window.setTimeout(resolve, 300));
      const host = this.persisted.hosts.find((h) => h.id === args.hostId);
      if (host) {
        const metrics = this.makeMetrics(host, nowMs());
        this.metrics.set(host.id, metrics);
        this.emit("metrics:update", metrics);
      }
      this.setConnectionState(args.hostId, {
        status: "connected",
        activeChannels: 1,
        rttMs: 31 + Math.round(Math.random() * 30),
        errorMessage: null,
      });
    } else {
      void pending;
      this.setConnectionState(args.hostId, {
        status: "error",
        errorMessage: "已拒绝该主机密钥。",
        activeChannels: 0,
      });
    }
  }

  async listKnownHosts(): Promise<KnownHostRecord[]> {
    return [...this.persisted.knownHosts];
  }

  async deleteKnownHost(hostPort: string): Promise<void> {
    this.persisted.knownHosts = this.persisted.knownHosts.filter((k) => k.hostPort !== hostPort);
    this.persist();
  }

  async probeHostsTcp(hostIds: string[]): Promise<TcpProbeResult[]> {
    const results: TcpProbeResult[] = hostIds.map((hostId) => {
      const host = this.persisted.hosts.find((h) => h.id === hostId);
      if (host?.jumpHostId) {
        return {
          hostId,
          reachable: false,
          latencyMs: null,
          skippedViaJumpHost: true,
          checkedAt: nowMs(),
        };
      }
      const reachable = hostId === "h-3" ? false : Math.random() > 0.15;
      return {
        hostId,
        reachable,
        latencyMs: reachable ? 8 + Math.round(Math.random() * 120) : null,
        skippedViaJumpHost: false,
        checkedAt: nowMs(),
      };
    });
    return results;
  }

  async getHostSnapshots(): Promise<HostSnapshot[]> {
    for (const host of this.persisted.hosts) {
      if (!this.snapshots.has(host.id)) this.snapshots.set(host.id, this.makeSnapshot(host, nowMs()));
    }
    return [...this.snapshots.values()];
  }

  async getLatestMetrics(): Promise<HostMetrics[]> {
    return [...this.metrics.values()];
  }

  async setVisibilityState(visible: boolean, _activeView: string, _activeHostId: string | null): Promise<void> {
    void _activeView;
    void _activeHostId;
    this.visible = visible;
  }

  /* ---------------- terminal ---------------- */

  async openTerminal(
    hostId: string,
    _cols: number,
    _rows: number,
    onOutput: (chunk: PtyOutputChunk) => void,
  ): Promise<TerminalSessionInfo> {
    void _cols;
    void _rows;
    const host = this.persisted.hosts.find((h) => h.id === hostId);
    const sessionId = `mock-term-${this.sessionCounter++}`;
    this.sessions.set(sessionId, { hostId, onOutput, input: "" });
    const state = this.connectionStates.get(hostId);
    if (state && state.status !== "connected") {
      this.setConnectionState(hostId, {
        status: "connected",
        activeChannels: (state.activeChannels || 0) + 1,
        rttMs: state.rttMs ?? 24,
        errorMessage: null,
      });
    } else if (state) {
      this.setConnectionState(hostId, { activeChannels: state.activeChannels + 1 });
    }

    const specs = mockSpec(hostId);
    const banner = [
      `\x1b[38;2;78;194;176mG0Dshell 浏览器模拟终端\x1b[0m — ${host?.name ?? hostId} (${specs.osInfo})`,
      `已连接 ${host?.username ?? "user"}@${host?.host ?? "0.0.0.0"} · 输入 \x1b[1mhelp\x1b[0m 查看模拟命令`,
      "",
    ].join("\r\n");
    window.setTimeout(() => this.sendOutput(sessionId, banner), 30);
    this.sendPrompt(sessionId);
    return { sessionId, hostId };
  }

  private sendPrompt(sessionId: string) {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    const host = this.persisted.hosts.find((h) => h.id === session.hostId);
    const user = host?.username ?? "user";
    const name = host?.name ?? session.hostId;
    this.sendOutput(sessionId, `\x1b[38;2;76;195;138m${user}@${name}\x1b[0m:\x1b[38;2;78;194;176m~\x1b[0m$ `);
  }

  private sendOutput(sessionId: string, text: string) {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    session.onOutput({
      sessionId,
      dataB64: encodeBase64Utf8(text),
      closed: false,
      exitStatus: null,
    });
  }

  async writeTerminal(sessionId: string, dataB64: string): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    const text = decodeBase64Utf8(dataB64);
    for (const ch of text) {
      if (ch === "\x03") {
        session.input = "";
        this.sendOutput(sessionId, "^C\r\n");
        this.sendPrompt(sessionId);
      } else if (ch === "\r" || ch === "\n") {
        this.sendOutput(sessionId, "\r\n");
        const command = session.input.trim();
        session.input = "";
        this.runMockCommand(sessionId, command);
        if (command !== "clear" && command !== "reboot") this.sendPrompt(sessionId);
      } else if (ch === "\x7f" || ch === "\b") {
        if (session.input.length > 0) {
          session.input = session.input.slice(0, -1);
          this.sendOutput(sessionId, "\b \b");
        }
      } else if (ch >= " " || ch === "\t") {
        session.input += ch;
        this.sendOutput(sessionId, ch);
      }
    }
  }

  private runMockCommand(sessionId: string, command: string) {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    const host = this.persisted.hosts.find((h) => h.id === session.hostId);
    const specs = mockSpec(session.hostId);
    const [cmd, ...args] = command.split(/\s+/);
    const out = (text: string) => this.sendOutput(sessionId, `${text}\r\n`);

    switch (cmd) {
      case "":
        return;
      case "help":
        out("模拟命令：help, ls, pwd, whoami, hostname, uname -a, uptime, free -h, df -h, clear, exit");
        return;
      case "ls":
        out("bin  boot  dev  etc  home  opt  proc  root  run  srv  tmp  usr  var");
        return;
      case "pwd":
        out(`/home/${host?.username ?? "user"}`);
        return;
      case "whoami":
        out(host?.username ?? "user");
        return;
      case "hostname":
        out(host?.name ?? "g0dshell");
        return;
      case "uname":
        out(`Linux ${host?.name ?? "g0dshell"} ${specs.kernel} x86_64 GNU/Linux`);
        return;
      case "uptime":
        out(` ${new Date().toTimeString().slice(0, 8)} up ${specs.uptime}, 1 user, load average: 0.12, 0.08, 0.05`);
        return;
      case "free":
        out("               total        used        free      shared  buff/cache   available");
        out(`Mem:     ${(specs.memTotal / 1048576).toFixed(0).padStart(9)} MiB`);
        return;
      case "df":
        out("Filesystem      Size  Used Avail Use% Mounted on");
        out(`/dev/sda1       ${(specs.diskTotal / 1073741824).toFixed(0).padStart(3)}G  ${(specs.diskTotal * specs.diskUsedRatio / 1073741824).toFixed(0).padStart(3)}G  /`);
        return;
      case "clear":
        this.sendOutput(sessionId, "\x1b[2J\x1b[H");
        this.sendPrompt(sessionId);
        return;
      case "exit":
        this.sendOutput(sessionId, "logout\r\n");
        this.sessions.delete(sessionId);
        session.onOutput({ sessionId, dataB64: "", closed: true, exitStatus: 0 });
        return;
      default:
        out(`sh: ${cmd}: 未找到命令（浏览器模拟终端 — 输入 help 查看可用命令）`);
        void args;
    }
  }

  async resizeTerminal(_sessionId: string, _cols: number, _rows: number): Promise<void> {
    void _sessionId;
    void _cols;
    void _rows;
  }

  async closeTerminal(sessionId: string): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    this.sessions.delete(sessionId);
    session.onOutput({ sessionId, dataB64: "", closed: true, exitStatus: 0 });
    const state = this.connectionStates.get(session.hostId);
    if (state) {
      this.setConnectionState(session.hostId, {
        activeChannels: Math.max(0, state.activeChannels - 1),
      });
    }
  }

  /* ---------------- settings & themes ---------------- */

  async getSettings(): Promise<AppSettings> {
    return { ...this.persisted.settings };
  }

  async updateSettings(settings: AppSettings): Promise<AppSettings> {
    this.persisted.settings = { ...settings };
    this.persist();
    return { ...this.persisted.settings };
  }

  async listExternalThemes(): Promise<ExternalThemeEntry[]> {
    return [...this.persisted.externalThemes];
  }

  async importExternalTheme(fileName: string, jsonContent: string): Promise<ExternalThemeEntry> {
    let error: string | null = null;
    try {
      JSON.parse(jsonContent);
    } catch (err) {
      error = `JSON 格式错误：${err instanceof Error ? err.message : String(err)}`;
    }
    if (!fileName.toLowerCase().endsWith(".json")) {
      error = error ?? "主题文件扩展名必须为 .json。";
    }
    const safeName = fileName.replace(/[\\/:*?"<>|]/g, "_");
    const entry: ExternalThemeEntry = { fileName: safeName, rawJson: jsonContent, error };
    this.persisted.externalThemes = [
      ...this.persisted.externalThemes.filter((e) => e.fileName !== safeName),
      entry,
    ];
    this.persist();
    return entry;
  }

  async getThemesDir(): Promise<string> {
    return MOCK_THEMES_DIR;
  }

  /* ================================================================== */
  /* Phase 3 — Snippets, workspace layout, themes dir, autostart        */
  /* ================================================================== */

  async listSnippets(): Promise<SnippetRecord[]> {
    return [...this.persisted.snippets]
      .sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title))
      .map((s) => ({ ...s }));
  }

  async upsertSnippet(input: SnippetInput): Promise<SnippetRecord> {
    const title = input.title.trim();
    const command = input.command.trim();
    if (!title) throw new Error("请填写代码片段标题。");
    if (!command) throw new Error("请填写代码片段命令。");
    const groupName = input.groupName.trim() || "General";
    const targetScope = input.targetScope?.trim() ? input.targetScope.trim() : null;
    if (input.id) {
      const idx = this.persisted.snippets.findIndex((s) => s.id === input.id);
      if (idx >= 0) {
        const existing = this.persisted.snippets[idx];
        const updated: SnippetRecord = {
          ...existing,
          title,
          command,
          groupName,
          targetScope,
          autoExec: input.autoExec ?? existing.autoExec,
          sortOrder: input.sortOrder ?? existing.sortOrder,
        };
        this.persisted.snippets[idx] = updated;
        this.persist();
        return { ...updated };
      }
    }
    const created: SnippetRecord = {
      id: input.id ?? `sn-${Math.random().toString(36).slice(2, 10)}`,
      title,
      command,
      groupName,
      targetScope,
      autoExec: !!input.autoExec,
      sortOrder: input.sortOrder ?? this.persisted.snippets.length,
    };
    this.persisted.snippets.push(created);
    this.persist();
    return { ...created };
  }

  async deleteSnippet(snippetId: string): Promise<void> {
    this.persisted.snippets = this.persisted.snippets.filter((s) => s.id !== snippetId);
    this.persist();
  }

  async getWorkspaceLayout(): Promise<WorkspaceLayout | null> {
    if (!this.persisted.workspaceLayout) return null;
    return JSON.parse(JSON.stringify(this.persisted.workspaceLayout)) as WorkspaceLayout;
  }

  async saveWorkspaceLayout(layout: WorkspaceLayout): Promise<void> {
    this.persisted.workspaceLayout = JSON.parse(JSON.stringify(layout)) as WorkspaceLayout;
    this.persist();
  }

  async deleteExternalTheme(fileName: string): Promise<void> {
    if (
      !fileName ||
      !fileName.toLowerCase().endsWith(".json") ||
      fileName.includes("/") ||
      fileName.includes("\\") ||
      fileName.includes("..")
    ) {
      throw new Error("主题文件名必须是不带路径的 .json 文件。");
    }
    this.persisted.externalThemes = this.persisted.externalThemes.filter(
      (entry) => entry.fileName !== fileName,
    );
    this.persist();
  }

  async openThemesDir(): Promise<void> {
    // No-op in browser mock: the themes folder is virtual.
  }

  async getAutostartEnabled(): Promise<boolean> {
    return this.persisted.settings.autostart;
  }

  async setAutostartEnabled(enabled: boolean): Promise<boolean> {
    this.persisted.settings = { ...this.persisted.settings, autostart: !!enabled };
    this.persist();
    return this.persisted.settings.autostart;
  }

  /* ================================================================== */
  /* Phase 2 — L2 Workbench                                             */
  /* ================================================================== */

  private hostOrThrow(hostId: string): HostRecord {
    const host = this.persisted.hosts.find((h) => h.id === hostId);
    if (!host) throw new Error(`未找到主机 ${hostId}`);
    return host;
  }

  async wbPollActivity(hostId: string): Promise<ActivitySample> {
    this.hostOrThrow(hostId);
    const specs = mockSpec(hostId);
    const prev = this.activitySamples.get(hostId);
    const now = nowMs();
    const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
    const drift = (base: number, range: number, lo: number, hi: number) =>
      clamp(base + (Math.random() - 0.5) * range, lo, hi);

    const memRatio = prev
      ? drift((prev.memUsedBytes / Math.max(1, prev.memTotalBytes)) * 100, 1.8, 1, 99) / 100
      : specs.memUsedRatio;
    const swapRatio = prev
      ? drift((prev.swapUsedBytes / Math.max(1, prev.swapTotalBytes)) * 100, 0.6, 0, 100) / 100
      : specs.swapUsedRatio;
    const rootRatio = prev?.disks[0]
      ? drift(prev.disks[0].usedPercent, 0.4, 0, 100) / 100
      : specs.diskUsedRatio;
    const dataTotal = 64 * 1024 ** 3;
    const bootTotal = 512 * 1024 ** 2;
    const dataRatio = prev?.disks[1]
      ? drift(prev.disks[1].usedPercent, 0.3, 0, 100) / 100
      : 0.24;
    const bootRatio = prev?.disks[2] ? prev.disks[2].usedPercent / 100 : 0.11;
    const disks: DiskMount[] = [
      {
        mountPoint: "/",
        filesystem: "/dev/sda1",
        usedBytes: specs.diskTotal * rootRatio,
        totalBytes: specs.diskTotal,
        usedPercent: rootRatio * 100,
      },
      {
        mountPoint: "/data",
        filesystem: "/dev/sdb1",
        usedBytes: dataTotal * dataRatio,
        totalBytes: dataTotal,
        usedPercent: dataRatio * 100,
      },
      {
        mountPoint: "/boot/efi",
        filesystem: "/dev/sda15",
        usedBytes: bootTotal * bootRatio,
        totalBytes: bootTotal,
        usedPercent: bootRatio * 100,
      },
    ];

    const sample: ActivitySample = {
      hostId,
      collectedAt: now,
      cpuPercent: prev ? drift(prev.cpuPercent, 11, 1, 99) : drift(specs.cpuBase, 16, 1, 99),
      memUsedBytes: specs.memTotal * memRatio,
      memTotalBytes: specs.memTotal,
      swapUsedBytes: specs.swapTotal * swapRatio,
      swapTotalBytes: specs.swapTotal,
      diskReadBytesPerSec: Math.round(420_000 * (0.15 + Math.random() * 1.7)),
      diskWriteBytesPerSec: Math.round(260_000 * (0.15 + Math.random() * 1.7)),
      netRxBytesPerSec: Math.round(specs.rxBase * (0.35 + Math.random() * 1.4)),
      netTxBytesPerSec: Math.round(specs.txBase * (0.35 + Math.random() * 1.4)),
      loadAvg: [
        Number(drift(prev?.loadAvg[0] ?? specs.load, 0.18, 0, 64).toFixed(2)),
        Number(drift(prev?.loadAvg[1] ?? specs.load * 0.85, 0.14, 0, 64).toFixed(2)),
        Number(drift(prev?.loadAvg[2] ?? specs.load * 0.72, 0.1, 0, 64).toFixed(2)),
      ],
      uptimeText: specs.uptime,
      disks,
    };
    this.activitySamples.set(hostId, sample);
    return sample;
  }

  private seedProcesses(hostId: string): ProcessItem[] {
    const host = this.hostOrThrow(hostId);
    const user = host.username;
    const specs = mockSpec(hostId);
    const list: ProcessItem[] = [
      { pid: 1, user: "root", cpuPercent: 0.2, memPercent: 0.3, rssBytes: 24 * 1024 ** 2, state: "S", command: "/sbin/init" },
      { pid: 318, user: "root", cpuPercent: 0.1, memPercent: 0.4, rssBytes: 31 * 1024 ** 2, state: "S", command: "sshd: /usr/sbin/sshd -D [listener]" },
      { pid: 421, user: "root", cpuPercent: 0.4, memPercent: 0.6, rssBytes: 46 * 1024 ** 2, state: "S", command: "systemd-journald" },
      { pid: 812, user: "www-data", cpuPercent: 2.4, memPercent: 1.1, rssBytes: 92 * 1024 ** 2, state: "S", command: "nginx: worker process" },
      { pid: 813, user: "www-data", cpuPercent: 1.9, memPercent: 1.0, rssBytes: 88 * 1024 ** 2, state: "S", command: "nginx: worker process" },
      { pid: 1104, user, cpuPercent: 6.8, memPercent: 4.3, rssBytes: 360 * 1024 ** 2, state: "R", command: "python3 /opt/app/server.py --workers 2" },
      { pid: 1288, user, cpuPercent: 1.1, memPercent: 2.2, rssBytes: 180 * 1024 ** 2, state: "S", command: "node /opt/app/worker.js" },
      { pid: 1540, user: "postgres", cpuPercent: 3.2, memPercent: 6.8, rssBytes: 560 * 1024 ** 2, state: "S", command: "postgres: writer process" },
      { pid: 1541, user: "postgres", cpuPercent: 0.6, memPercent: 3.1, rssBytes: 256 * 1024 ** 2, state: "S", command: "postgres: autovacuum launcher" },
      { pid: 1712, user: "redis", cpuPercent: 0.8, memPercent: 0.9, rssBytes: 72 * 1024 ** 2, state: "S", command: "redis-server 127.0.0.1:6379" },
      { pid: 2032, user: "root", cpuPercent: 4.6, memPercent: 2.7, rssBytes: 210 * 1024 ** 2, state: "S", command: "containerd-shim-runc-v2 -namespace moby -id a1b2c3d4" },
      { pid: 2216, user: "root", cpuPercent: 0.9, memPercent: 1.4, rssBytes: 112 * 1024 ** 2, state: "S", command: "dockerd --host=unix:///var/run/docker.sock" },
      { pid: 3310, user, cpuPercent: 0.3, memPercent: 0.5, rssBytes: 40 * 1024 ** 2, state: "S", command: "sshd: " + user + "@pts/0" },
    ];
    // Keep CPU proportional to the host's baseline profile.
    for (const item of list) {
      item.cpuPercent = Number(
        Math.min(99, item.cpuPercent * (0.5 + specs.cpuBase / 50)).toFixed(1),
      );
    }
    this.processLists.set(hostId, list);
    return list;
  }

  async wbListProcesses(hostId: string): Promise<ProcessListResult> {
    this.hostOrThrow(hostId);
    const list = this.processLists.get(hostId) ?? this.seedProcesses(hostId);
    for (const item of list) {
      item.cpuPercent = Number(
        Math.max(0.1, Math.min(99, item.cpuPercent + (Math.random() - 0.5) * 1.4)).toFixed(1),
      );
    }
    return {
      hostId,
      collectedAt: nowMs(),
      items: list.map((item) => ({ ...item })),
      warning: null,
    };
  }

  async wbKillProcess(
    hostId: string,
    pid: number,
    force: boolean,
    useSudo: boolean,
  ): Promise<void> {
    this.hostOrThrow(hostId);
    void force;
    void useSudo;
    const list = this.processLists.get(hostId) ?? this.seedProcesses(hostId);
    if (pid <= 1) throw new Error("模拟模式下拒绝向 PID 1 发送信号。");
    const idx = list.findIndex((item) => item.pid === pid);
    if (idx < 0) throw new Error(`未找到进程 ${pid}`);
    list.splice(idx, 1);
  }

  private seedServices(hostId: string): ServiceItem[] {
    const list: ServiceItem[] = [
      { name: "nginx.service", loadState: "loaded", activeState: "active", subState: "running", description: "A high performance web server and a reverse proxy server" },
      { name: "ssh.service", loadState: "loaded", activeState: "active", subState: "running", description: "OpenBSD Secure Shell server" },
      { name: "docker.service", loadState: "loaded", activeState: "active", subState: "running", description: "Docker Application Container Engine" },
      { name: "containerd.service", loadState: "loaded", activeState: "active", subState: "running", description: "containerd container runtime" },
      { name: "postgresql.service", loadState: "loaded", activeState: "failed", subState: "failed", description: "PostgreSQL RDBMS" },
      { name: "redis-server.service", loadState: "loaded", activeState: "active", subState: "running", description: "Advanced key-value store" },
      { name: "cron.service", loadState: "loaded", activeState: "active", subState: "running", description: "Regular background program processing daemon" },
      { name: "systemd-timesyncd.service", loadState: "loaded", activeState: "active", subState: "running", description: "Network Time Synchronization" },
      { name: "g0dshell-demo.service", loadState: "loaded", activeState: "inactive", subState: "dead", description: "Demo background worker (stopped)" },
    ];
    this.serviceLists.set(hostId, list);
    return list;
  }

  async wbListServices(hostId: string): Promise<ServiceListResult> {
    this.hostOrThrow(hostId);
    if (hostId === "h-3") {
      return {
        hostId,
        collectedAt: nowMs(),
        available: false,
        items: [],
        warning: "此主机未检测到 systemd（Alpine/OpenRC），无法管理服务。",
      };
    }
    const list = this.serviceLists.get(hostId) ?? this.seedServices(hostId);
    return {
      hostId,
      collectedAt: nowMs(),
      available: true,
      items: list.map((item) => ({ ...item })),
      warning: null,
    };
  }

  async wbServiceAction(
    hostId: string,
    unit: string,
    action: ServiceAction,
    useSudo: boolean,
  ): Promise<void> {
    this.hostOrThrow(hostId);
    void useSudo;
    if (hostId === "h-3") throw new Error("此主机未启用 systemd，无法执行该操作。");
    const list = this.serviceLists.get(hostId) ?? this.seedServices(hostId);
    const item = list.find((s) => s.name === unit);
    if (!item) throw new Error(`未找到服务单元 ${unit}`);
    if (action === "start") {
      item.activeState = "active";
      item.subState = "running";
    } else if (action === "stop") {
      item.activeState = "inactive";
      item.subState = "dead";
    } else if (action === "restart") {
      item.activeState = "active";
      item.subState = "running";
    } else {
      item.activeState = "active";
      item.subState = "running";
    }
  }

  private startMockLogStream(
    hostId: string,
    initialLines: string[],
    makeNext: (tick: number) => string[],
    onChunk: (chunk: LogStreamChunk) => void,
  ): LogStreamInfo {
    const streamId = `log-${this.logStreamCounter++}`;
    const entry: { timer: number | null; stopped: boolean } = { timer: null, stopped: false };
    this.logStreams.set(streamId, entry);
    if (initialLines.length > 0) {
      window.setTimeout(() => {
        if (entry.stopped) return;
        onChunk({ streamId, lines: initialLines, closed: false, error: null });
      }, 25);
    }
    let tick = 0;
    entry.timer = window.setInterval(() => {
      if (entry.stopped) return;
      tick += 1;
      onChunk({ streamId, lines: makeNext(tick), closed: false, error: null });
    }, 520);
    return { streamId, hostId };
  }

  async wbStreamJournal(
    hostId: string,
    unit: string,
    tailLines: number,
    useSudo: boolean,
    onChunk: (chunk: LogStreamChunk) => void,
  ): Promise<LogStreamInfo> {
    this.hostOrThrow(hostId);
    void useSudo;
    if (hostId === "h-3") throw new Error("journalctl 不可用：未检测到 systemd。");
    const count = Math.max(1, Math.min(tailLines, 8));
    const stamp = (offsetSec: number) =>
      new Date(Date.now() - offsetSec * 1000).toISOString().replace("T", " ").slice(0, 19);
    const initial: string[] = [];
    for (let i = count; i > 0; i -= 1) {
      initial.push(
        `${stamp(i * 7)} g0dshell ${unit}[${120 + i}]: heartbeat ok (seq=${i})`,
      );
    }
    const messages = [
      "request completed",
      "connection accepted",
      "reloading configuration",
      "worker state changed",
      "health check passed",
      "cache entry refreshed",
    ];
    return this.startMockLogStream(
      hostId,
      initial,
      (tick) => [
        `${stamp(0)} g0dshell ${unit}[128]: ${messages[tick % messages.length]} (tick=${tick})`,
        `${stamp(0)} g0dshell ${unit}[128]: latency=${(4 + Math.random() * 18).toFixed(1)}ms`,
      ],
      onChunk,
    );
  }

  private seedContainers(hostId: string): ContainerItem[] {
    const runtime: "docker" | "podman" = hostId === "h-4" ? "podman" : "docker";
    const idPrefix = runtime === "podman" ? "p" : "d";
    const list: ContainerItem[] = [
      { id: `${idPrefix}1b2c3d4e5f6a`, name: "nginx-proxy", image: "nginx:1.27-alpine", state: "running", status: "Up 3 days", ports: "0.0.0.0:80->80/tcp, 0.0.0.0:443->443/tcp", runtime },
      { id: `${idPrefix}2c3d4e5f6a7b`, name: "postgres-main", image: "postgres:16-alpine", state: "running", status: "Up 12 days", ports: "127.0.0.1:5432->5432/tcp", runtime },
      { id: `${idPrefix}3d4e5f6a7b8c`, name: "redis-cache", image: "redis:7-alpine", state: "exited", status: "Exited (0) 2 hours ago", ports: "", runtime },
      { id: `${idPrefix}4e5f6a7b8c9d`, name: "worker-queue", image: "ghcr.io/acme/worker:1.4", state: "running", status: "Up 5 hours", ports: "", runtime },
      { id: `${idPrefix}5f6a7b8c9d0e`, name: "old-bench", image: "ubuntu:22.04", state: "paused", status: "Paused", ports: "", runtime },
    ];
    this.containerLists.set(hostId, list);
    return list;
  }

  async wbListContainers(hostId: string, useSudo: boolean): Promise<ContainerListResult> {
    this.hostOrThrow(hostId);
    void useSudo;
    if (hostId === "h-3") {
      return {
        hostId,
        collectedAt: nowMs(),
        runtime: null,
        items: [],
        warning: "未检测到容器运行时（未安装 docker / podman）。",
      };
    }
    const list = this.containerLists.get(hostId) ?? this.seedContainers(hostId);
    const runtime: "docker" | "podman" = hostId === "h-4" ? "podman" : "docker";
    return {
      hostId,
      collectedAt: nowMs(),
      runtime,
      items: list.map((item) => ({ ...item })),
      warning: null,
    };
  }

  async wbContainerAction(
    hostId: string,
    runtime: string,
    containerId: string,
    action: ContainerAction,
    useSudo: boolean,
  ): Promise<void> {
    this.hostOrThrow(hostId);
    void useSudo;
    if (runtime !== "docker" && runtime !== "podman") {
      throw new Error(`不支持的容器运行时：${runtime}`);
    }
    if (hostId === "h-3") throw new Error("当前没有可用的容器运行时。");
    const list = this.containerLists.get(hostId) ?? this.seedContainers(hostId);
    const item = list.find((c) => c.id === containerId);
    if (!item) throw new Error(`未找到容器 ${containerId}`);
    if (action === "start") {
      item.state = "running";
      item.status = "Up less than a minute";
    } else if (action === "stop") {
      item.state = "exited";
      item.status = "Exited (0) just now";
    } else {
      item.state = "running";
      item.status = "Up less than a minute";
    }
  }

  async wbStreamContainerLogs(
    hostId: string,
    runtime: string,
    containerId: string,
    tailLines: number,
    useSudo: boolean,
    onChunk: (chunk: LogStreamChunk) => void,
  ): Promise<LogStreamInfo> {
    this.hostOrThrow(hostId);
    void useSudo;
    if (hostId === "h-3") throw new Error("当前没有可用的容器运行时。");
    const list = this.containerLists.get(hostId) ?? this.seedContainers(hostId);
    const container = list.find((c) => c.id === containerId);
    if (!container) throw new Error(`未找到容器 ${containerId}`);
    const count = Math.max(1, Math.min(tailLines, 6));
    const initial: string[] = [];
    for (let i = count; i > 0; i -= 1) {
      initial.push(`${runtime} | ${container.name} | log line ${i} from tail`);
    }
    return this.startMockLogStream(
      hostId,
      initial,
      (tick) => [
        `${container.name} | ${new Date().toISOString()} GET /health 200 ${(2 + Math.random() * 9).toFixed(1)}ms`,
        `${container.name} | ${new Date().toISOString()} worker tick=${tick} queue_depth=${tick % 7}`,
      ],
      onChunk,
    );
  }

  async wbStopLogStream(streamId: string): Promise<void> {
    const entry = this.logStreams.get(streamId);
    if (!entry) return;
    entry.stopped = true;
    if (entry.timer !== null) window.clearInterval(entry.timer);
    this.logStreams.delete(streamId);
  }

  async wbListNetwork(hostId: string, useSudo: boolean): Promise<NetworkListResult> {
    this.hostOrThrow(hostId);
    void useSudo;
    const items: NetworkSocketItem[] = [
      { proto: "tcp", state: "LISTEN", localAddr: "0.0.0.0:22", peerAddr: "0.0.0.0:*", process: "sshd(318)" },
      { proto: "tcp", state: "LISTEN", localAddr: "0.0.0.0:80", peerAddr: "0.0.0.0:*", process: "nginx(812)" },
      { proto: "tcp", state: "LISTEN", localAddr: "0.0.0.0:443", peerAddr: "0.0.0.0:*", process: "nginx(812)" },
      { proto: "tcp", state: "LISTEN", localAddr: "127.0.0.1:5432", peerAddr: "0.0.0.0:*", process: "postgres(1540)" },
      { proto: "tcp", state: "LISTEN", localAddr: "127.0.0.1:6379", peerAddr: "0.0.0.0:*", process: "redis-server(1712)" },
      { proto: "tcp6", state: "LISTEN", localAddr: "[::]:22", peerAddr: "[::]:*", process: "sshd(318)" },
      { proto: "tcp", state: "ESTAB", localAddr: "203.0.113.11:22", peerAddr: "198.51.100.44:51422", process: "sshd(3310)" },
      { proto: "tcp", state: "ESTAB", localAddr: "203.0.113.11:443", peerAddr: "192.0.2.88:49210", process: "nginx(812)" },
      { proto: "tcp", state: "ESTAB", localAddr: "127.0.0.1:5432", peerAddr: "127.0.0.1:41822", process: "postgres(1540)" },
      { proto: "udp", state: "UNCONN", localAddr: "0.0.0.0:68", peerAddr: "0.0.0.0:*", process: "dhclient(210)" },
      { proto: "udp", state: "UNCONN", localAddr: "127.0.0.53:53", peerAddr: "0.0.0.0:*", process: "systemd-resolve(412)" },
    ];
    return { hostId, collectedAt: nowMs(), items, warning: null };
  }

  async wbProbeEnv(hostId: string): Promise<EnvProbeResult> {
    this.hostOrThrow(hostId);
    const alpine = hostId === "h-3";
    const hasPostgres = hostId === "h-2" || hostId === "h-5";
    const hasMysql = hostId === "h-2";
    const hasPodman = hostId === "h-4";
    const hasDocker = hostId !== "h-3" && hostId !== "h-4";
    const hasCaddy = hostId === "h-4" || hostId === "h-5";
    const items: EnvServiceProbe[] = [
      { name: "nginx", installed: !alpine, active: !alpine && hostId !== "h-2", version: "1.27.2", detail: !alpine && hostId !== "h-2" ? "主进程 + 2 工作进程" : null },
      { name: "caddy", installed: hasCaddy, active: hasCaddy, version: hasCaddy ? "v2.8.4" : null, detail: hasCaddy ? "reverse_proxy config" : null },
      { name: "mysql", installed: hasMysql, active: false, version: hasMysql ? "8.0.39" : null, detail: hasMysql ? "installed, service stopped" : null },
      { name: "postgresql", installed: hasPostgres, active: hasPostgres, version: hasPostgres ? "16.4" : null, detail: hasPostgres ? "accepting connections on 5432" : null },
      { name: "redis", installed: !alpine, active: !alpine && hostId !== "h-2", version: !alpine ? "7.2.5" : null, detail: !alpine && hostId !== "h-2" ? "127.0.0.1:6379" : null },
      { name: "docker", installed: hasDocker, active: hasDocker, version: hasDocker ? "27.3.1" : null, detail: hasDocker ? "5 个容器" : null },
      { name: "podman", installed: hasPodman, active: hasPodman, version: hasPodman ? "5.2.1" : null, detail: hasPodman ? "5 个容器" : null },
      { name: "systemd", installed: !alpine, active: !alpine, version: !alpine ? "255" : null, detail: alpine ? "OpenRC / BusyBox init" : "systemd 255 (255.4-1ubuntu8)" },
    ];
    return {
      hostId,
      collectedAt: nowMs(),
      items,
      warning: alpine ? "未检测到 systemd，部分环境探测结果可能不完整。" : null,
    };
  }

  /* ================================================================== */
  /* Phase 2 — L3 SFTP                                                  */
  /* ================================================================== */

  private ensureMockDir(path: string) {
    const p = normalizeRemotePath(path);
    if (p === "/") {
      if (!this.sftpFs.has("/")) {
        this.sftpFs.set("/", { isDir: true, mode: 0o755, modifiedAt: nowMs() });
      }
      return;
    }
    this.ensureMockDir(parentRemotePath(p));
    if (!this.sftpFs.has(p)) {
      this.sftpFs.set(p, { isDir: true, mode: 0o755, modifiedAt: nowMs() });
    }
  }

  private writeMockFile(path: string, content: string | Uint8Array, mode = 0o644) {
    const p = normalizeRemotePath(path);
    this.ensureMockDir(parentRemotePath(p));
    const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
    this.sftpFs.set(p, { isDir: false, mode, modifiedAt: nowMs(), content: bytes });
  }

  private seedSftpFs() {
    this.sftpFs.clear();
    this.ensureMockDir("/");
    this.ensureMockDir("/etc");
    this.ensureMockDir("/etc/nginx");
    this.ensureMockDir("/etc/systemd/system");
    this.ensureMockDir("/etc/ssl");
    this.ensureMockDir("/root");
    this.ensureMockDir("/root/.ssh");
    this.ensureMockDir("/home");
    this.ensureMockDir("/var/log");
    this.ensureMockDir("/opt");
    this.ensureMockDir("/srv");
    this.ensureMockDir("/tmp");

    this.writeMockFile(
      "/etc/os-release",
      'PRETTY_NAME="Ubuntu 24.04.1 LTS"\nNAME="Ubuntu"\nVERSION_ID="24.04"\nID=ubuntu\n',
    );
    this.writeMockFile(
      "/etc/hosts",
      "127.0.0.1 localhost\n127.0.1.1 g0dshell-demo\n::1 localhost ip6-localhost\n",
    );
    this.writeMockFile(
      "/etc/nginx/nginx.conf",
      [
        "user www-data;",
        "worker_processes auto;",
        "",
        "events {",
        "    worker_connections 1024;",
        "}",
        "",
        "http {",
        "    include /etc/nginx/mime.types;",
        "    default_type application/octet-stream;",
        "    server {",
        "        listen 80;",
        "        server_name example.com;",
        "        location / {",
        "            proxy_pass http://127.0.0.1:3000;",
        "        }",
        "    }",
        "}",
        "",
      ].join("\n"),
    );
    this.writeMockFile(
      "/etc/systemd/system/g0dshell-demo.service",
      '[Unit]\nDescription=G0Dshell demo worker\nAfter=network.target\n\n[Service]\nExecStart=/usr/local/bin/demo-worker\nRestart=on-failure\n\n[Install]\nWantedBy=multi-user.target\n',
    );
    this.writeMockFile(
      "/root/.ssh/config",
      "Host internal-*\n    ForwardAgent no\n    StrictHostKeyChecking yes\n",
      0o600,
    );
    this.writeMockFile(
      "/var/log/g0dshell-demo.log",
      Array.from({ length: 40 }, (_, i) => 
        `2025-01-01T00:00:${String(i % 60).padStart(2, "0")}Z demo-worker: tick ${i} ok`,
      ).join("\n") + "\n",
    );

    for (const host of this.persisted.hosts) {
      const home = `/home/${host.username}`;
      this.ensureMockDir(home);
      this.writeMockFile(
        joinRemotePath(home, "README.md"),
        `# ${host.name}\n\nManaged by G0Dshell (host ${host.id}).\nUser: ${host.username}\n`,
      );
      this.writeMockFile(
        joinRemotePath(home, ".bashrc"),
        "export EDITOR=vim\nalias ll='ls -alF'\nalias ports='ss -tulpn'\n",
      );
      this.ensureMockDir(joinRemotePath(home, "deploy"));
      this.writeMockFile(
        joinRemotePath(home, "deploy/compose.yaml"),
        "services:\n  web:\n    image: nginx:1.27-alpine\n    ports:\n      - '80:80'\n  db:\n    image: postgres:16-alpine\n",
      );
    }
  }

  private mockNodeOrThrow(path: string): { path: string; node: MockFsNode } {
    const p = normalizeRemotePath(path);
    const node = this.sftpFs.get(p);
    if (!node) throw new Error(`文件或目录不存在：${p}`);
    return { path: p, node };
  }

  async sftpListDir(_hostId: string, path: string): Promise<SftpDirListing> {
    void _hostId;
    const { path: p, node } = this.mockNodeOrThrow(path);
    if (!node.isDir) throw new Error(`不是目录：${p}`);
    const entries: SftpEntry[] = [];
    for (const [entryPath, entryNode] of this.sftpFs.entries()) {
      if (entryPath === "/") continue;
      if (parentRemotePath(entryPath) !== p) continue;
      entries.push({
        name: remoteBaseName(entryPath),
        path: entryPath,
        isDir: entryNode.isDir,
        isSymlink: !!entryNode.isSymlink,
        size: entryNode.isDir ? 0 : entryNode.content?.length ?? 0,
        mode: entryNode.mode,
        modifiedAt: entryNode.modifiedAt,
      });
    }
    return { hostId: _hostId, path: p, entries };
  }

  async sftpMkdir(_hostId: string, path: string): Promise<void> {
    void _hostId;
    const p = normalizeRemotePath(path);
    if (p === "/") return;
    if (this.sftpFs.has(p)) throw new Error(`路径已存在：${p}`);
    const parent = this.mockNodeOrThrow(parentRemotePath(p)).node;
    if (!parent.isDir) throw new Error(`父路径不是目录：${parentRemotePath(p)}`);
    this.sftpFs.set(p, { isDir: true, mode: 0o755, modifiedAt: nowMs() });
  }

  async sftpRename(_hostId: string, oldPath: string, newPath: string): Promise<void> {
    void _hostId;
    const oldP = normalizeRemotePath(oldPath);
    const newP = normalizeRemotePath(newPath);
    if (oldP === "/" || newP === "/") throw new Error("不能重命名根目录。");
    if (oldP === newP) return;
    this.mockNodeOrThrow(oldP);
    if (this.sftpFs.has(newP)) throw new Error(`目标路径已存在：${newP}`);
    const newParent = this.mockNodeOrThrow(parentRemotePath(newP)).node;
    if (!newParent.isDir) throw new Error("目标父路径不是目录。");
    const prefix = `${oldP}/`;
    const moved: Array<[string, MockFsNode]> = [];
    for (const [key, value] of this.sftpFs.entries()) {
      if (key === oldP || key.startsWith(prefix)) {
        const suffix = key.slice(oldP.length);
        moved.push([`${newP}${suffix}`, { ...value, modifiedAt: nowMs() }]);
      }
    }
    for (const [key] of [...this.sftpFs.entries()]) {
      if (key === oldP || key.startsWith(prefix)) this.sftpFs.delete(key);
    }
    for (const [key, value] of moved) this.sftpFs.set(key, value);
  }

  async sftpDelete(_hostId: string, path: string, isDir: boolean): Promise<void> {
    void _hostId;
    void isDir;
    const p = normalizeRemotePath(path);
    if (p === "/") throw new Error("不能删除根目录。");
    this.mockNodeOrThrow(p);
    const prefix = `${p}/`;
    for (const key of [...this.sftpFs.keys()]) {
      if (key === p || key.startsWith(prefix)) this.sftpFs.delete(key);
    }
  }

  async sftpReadTextFile(_hostId: string, path: string): Promise<RemoteTextFile> {
    void _hostId;
    const { path: p, node } = this.mockNodeOrThrow(path);
    if (node.isDir) throw new Error(`无法编辑目录：${p}`);
    const bytes = node.content ?? new Uint8Array();
    const MAX = 2 * 1024 * 1024;
    if (bytes.length > MAX) {
      throw new Error(
        `文件大小为 ${(bytes.length / (1024 * 1024)).toFixed(2)} MiB，超过 2 MiB 的在线编辑上限。`,
      );
    }
    const content = new TextDecoder("utf-8").decode(bytes);
    return {
      path: p,
      content,
      sizeBytes: bytes.length,
      lineEnding: content.includes("\r\n") ? "crlf" : "lf",
      mode: node.mode,
    };
  }

  async sftpWriteTextFile(
    _hostId: string,
    path: string,
    content: string,
    lineEnding: LineEnding,
    mode: number,
  ): Promise<void> {
    void _hostId;
    const p = normalizeRemotePath(path);
    const normalized = content.replace(/\r\n/g, "\n");
    const finalText = lineEnding === "crlf" ? normalized.replace(/\n/g, "\r\n") : normalized;
    const bytes = new TextEncoder().encode(finalText);
    if (bytes.length > 2 * 1024 * 1024) {
      throw new Error("文件超过 2 MiB 的在线编辑上限。");
    }
    const parent = this.mockNodeOrThrow(parentRemotePath(p)).node;
    if (!parent.isDir) throw new Error(`父路径不是目录：${parentRemotePath(p)}`);
    this.sftpFs.set(p, {
      isDir: false,
      mode,
      modifiedAt: nowMs(),
      content: bytes,
    });
  }

  async sftpUploadBytes(_hostId: string, remotePath: string, dataB64: string): Promise<void> {
    void _hostId;
    const p = normalizeRemotePath(remotePath);
    const bytes = decodeBase64ToBytes(dataB64);
    const parent = this.mockNodeOrThrow(parentRemotePath(p)).node;
    if (!parent.isDir) throw new Error(`上传目标父路径不是目录：${parentRemotePath(p)}`);
    const existing = this.sftpFs.get(p);
    if (existing?.isDir) throw new Error(`无法用文件覆盖目录：${p}`);
    this.sftpFs.set(p, {
      isDir: false,
      mode: existing?.mode ?? 0o644,
      modifiedAt: nowMs(),
      content: bytes,
    });
  }

  async sftpDownloadBytes(_hostId: string, remotePath: string): Promise<string> {
    void _hostId;
    const { path: p, node } = this.mockNodeOrThrow(remotePath);
    if (node.isDir) throw new Error(`无法下载目录：${p}`);
    const bytes = node.content ?? new Uint8Array();
    if (bytes.length > 16 * 1024 * 1024) {
      throw new Error("文件超过 16 MiB 直接下载上限，请改用路径下载。");
    }
    return encodeBase64Bytes(bytes);
  }

  async sftpUploadFile(
    _hostId: string,
    localPath: string,
    remotePath: string,
    onProgress: (progress: TransferProgress) => void,
  ): Promise<TransferProgress> {
    void _hostId;
    const remote = normalizeRemotePath(remotePath);
    const parent = this.mockNodeOrThrow(parentRemotePath(remote)).node;
    if (!parent.isDir) throw new Error("上传目标父路径不是目录。");
    const transferId = `tr-${this.transferCounter++}`;
    const localName = basenameFromLocalPath(localPath) || remoteBaseName(remote);
    const payload = new TextEncoder().encode(
      `# mock upload placeholder for ${localPath}\n# target ${remote}\n`,
    );
    const totalBytes = Math.max(payload.length, 64 * 1024);
    let transferred = 0;
    const emit = (done: boolean, error: string | null = null) => {
      const progress: TransferProgress = {
        transferId,
        hostId: _hostId,
        direction: "upload",
        remotePath: remote,
        localName,
        transferredBytes: transferred,
        totalBytes,
        done,
        error,
      };
      onProgress({ ...progress });
      return progress;
    };
    return new Promise((resolve) => {
      const step = () => {
        transferred = Math.min(totalBytes, transferred + Math.ceil(totalBytes / 4));
        if (transferred >= totalBytes) {
          const existing = this.sftpFs.get(remote);
          this.sftpFs.set(remote, {
            isDir: false,
            mode: existing?.mode ?? 0o644,
            modifiedAt: nowMs(),
            content: payload,
          });
          resolve(emit(true));
          return;
        }
        emit(false);
        window.setTimeout(step, 110);
      };
      window.setTimeout(step, 60);
    });
  }

  async sftpDownloadFile(
    _hostId: string,
    remotePath: string,
    localPath: string,
    onProgress: (progress: TransferProgress) => void,
  ): Promise<TransferProgress> {
    void _hostId;
    const { path: remote, node } = this.mockNodeOrThrow(remotePath);
    if (node.isDir) throw new Error(`无法下载目录：${remote}`);
    const transferId = `tr-${this.transferCounter++}`;
    const localName = basenameFromLocalPath(localPath) || remoteBaseName(remote);
    const totalBytes = Math.max(node.content?.length ?? 0, 32 * 1024);
    let transferred = 0;
    const emit = (done: boolean) => {
      const progress: TransferProgress = {
        transferId,
        hostId: _hostId,
        direction: "download",
        remotePath: remote,
        localName,
        transferredBytes: transferred,
        totalBytes,
        done,
        error: null,
      };
      onProgress({ ...progress });
      return progress;
    };
    return new Promise((resolve) => {
      const step = () => {
        transferred = Math.min(totalBytes, transferred + Math.ceil(totalBytes / 4));
        if (transferred >= totalBytes) {
          resolve(emit(true));
          return;
        }
        emit(false);
        window.setTimeout(step, 90);
      };
      window.setTimeout(step, 50);
    });
  }

  /* ================================================================== */
  /* Phase 2 — Port forwarding presets                                  */
  /* ================================================================== */

  async listPortForwards(hostId?: string | null): Promise<PortForwardPreset[]> {
    const list = this.persisted.portForwards.filter((p) => !hostId || p.hostId === hostId);
    return list.map((p) => ({ ...p })).sort((a, b) => a.createdAt - b.createdAt);
  }

  async upsertPortForward(input: PortForwardInput): Promise<PortForwardPreset> {
    if (!input.name.trim()) throw new Error("请填写预设名称。");
    if (!Number.isInteger(input.localPort) || input.localPort < 1 || input.localPort > 65535) {
      throw new Error("本地端口必须在 1–65535 之间。");
    }
    if (!Number.isInteger(input.remotePort) || input.remotePort < 1 || input.remotePort > 65535) {
      throw new Error("远程端口必须在 1–65535 之间。");
    }
    if (input.id) {
      const idx = this.persisted.portForwards.findIndex((p) => p.id === input.id);
      if (idx >= 0) {
        const existing = this.persisted.portForwards[idx];
        const updated: PortForwardPreset = {
          ...existing,
          hostId: input.hostId,
          name: input.name.trim(),
          localHost: input.localHost.trim() || "127.0.0.1",
          localPort: input.localPort,
          remoteHost: input.remoteHost.trim() || "127.0.0.1",
          remotePort: input.remotePort,
          autoStart: !!input.autoStart,
        };
        this.persisted.portForwards[idx] = updated;
        this.persist();
        return { ...updated };
      }
    }
    const created: PortForwardPreset = {
      id: `pf-${Math.random().toString(36).slice(2, 10)}`,
      hostId: input.hostId,
      name: input.name.trim(),
      localHost: input.localHost.trim() || "127.0.0.1",
      localPort: input.localPort,
      remoteHost: input.remoteHost.trim() || "127.0.0.1",
      remotePort: input.remotePort,
      autoStart: !!input.autoStart,
      createdAt: nowMs(),
    };
    this.persisted.portForwards.push(created);
    this.persist();
    return { ...created };
  }

  async deletePortForward(presetId: string): Promise<void> {
    const existing = this.persisted.portForwards.find((p) => p.id === presetId);
    this.persisted.portForwards = this.persisted.portForwards.filter((p) => p.id !== presetId);
    this.persist();
    const state = this.portForwardStates.get(presetId);
    if (state || existing) {
      const next: PortForwardState = {
        presetId,
        hostId: existing?.hostId ?? state?.hostId ?? "",
        active: false,
        activeConnections: 0,
        errorMessage: null,
      };
      this.portForwardStates.delete(presetId);
      this.emit("forward:state", next);
    }
  }

  async startPortForward(presetId: string): Promise<PortForwardState> {
    const preset = this.persisted.portForwards.find((p) => p.id === presetId);
    if (!preset) throw new Error(`未找到端口转发预设 ${presetId}`);
    const state: PortForwardState = {
      presetId,
      hostId: preset.hostId,
      active: true,
      activeConnections: 1 + Math.floor(Math.random() * 3),
      errorMessage: null,
    };
    this.portForwardStates.set(presetId, state);
    this.emit("forward:state", { ...state });
    return { ...state };
  }

  async stopPortForward(presetId: string): Promise<void> {
    const preset = this.persisted.portForwards.find((p) => p.id === presetId);
    const prev = this.portForwardStates.get(presetId);
    const state: PortForwardState = {
      presetId,
      hostId: preset?.hostId ?? prev?.hostId ?? "",
      active: false,
      activeConnections: 0,
      errorMessage: null,
    };
    this.portForwardStates.set(presetId, state);
    this.emit("forward:state", { ...state });
  }

  async getPortForwardStates(): Promise<PortForwardState[]> {
    return [...this.portForwardStates.values()].map((s) => ({ ...s }));
  }

  /* ================================================================== */
  /* Phase 2 — Portable encrypted backup (mock crypto)                  */
  /* ================================================================== */

  private mockXorCrypt(
    input: Uint8Array,
    passphrase: string,
    salt: Uint8Array,
    nonce: Uint8Array,
  ): Uint8Array {
    const key = new TextEncoder().encode(passphrase);
    const out = new Uint8Array(input.length);
    for (let i = 0; i < input.length; i += 1) {
      const stream =
        key[i % key.length] ^
        salt[i % salt.length] ^
        nonce[i % nonce.length] ^
        ((i * 31 + 17) & 0xff);
      out[i] = input[i] ^ stream;
    }
    return out;
  }

  async exportEncryptedBackup(passphrase: string): Promise<string> {
    if (!passphrase || passphrase.length < 8) {
      throw new Error("备份口令至少需要 8 个字符。");
    }
    const payload = {
      hosts: this.persisted.hosts,
      knownHosts: this.persisted.knownHosts,
      portForwards: this.persisted.portForwards,
      snippets: this.persisted.snippets,
      settings: this.persisted.settings,
    };
    const plain = new TextEncoder().encode(JSON.stringify(payload));
    const salt = randomBytes(16);
    const nonce = randomBytes(12);
    const cipher = this.mockXorCrypt(plain, passphrase, salt, nonce);
    return JSON.stringify({
      format: "g0dshell-backup",
      version: 1,
      kdf: "argon2id",
      cipher: "aes-256-gcm",
      salt: encodeBase64Bytes(salt),
      nonce: encodeBase64Bytes(nonce),
      data: encodeBase64Bytes(cipher),
    });
  }

  async importEncryptedBackup(
    backupJson: string,
    passphrase: string,
    replaceExisting: boolean,
  ): Promise<BackupImportSummary> {
    if (!passphrase || passphrase.length < 8) {
      throw new Error("备份口令至少需要 8 个字符。");
    }
    let envelope: {
      format?: string;
      salt?: string;
      nonce?: string;
      data?: string;
    };
    try {
      envelope = JSON.parse(backupJson) as typeof envelope;
    } catch {
      throw new Error("备份文件不是合法的 JSON。");
    }
    if (
      envelope.format !== "g0dshell-backup" ||
      typeof envelope.salt !== "string" ||
      typeof envelope.nonce !== "string" ||
      typeof envelope.data !== "string"
    ) {
      throw new Error("不支持的备份文件格式。");
    }
    let payload: {
      hosts?: HostRecord[];
      knownHosts?: KnownHostRecord[];
      portForwards?: PortForwardPreset[];
      snippets?: SnippetRecord[];
      settings?: Partial<AppSettings>;
    };
    try {
      const salt = decodeBase64ToBytes(envelope.salt);
      const nonce = decodeBase64ToBytes(envelope.nonce);
      const cipher = decodeBase64ToBytes(envelope.data);
      const plain = this.mockXorCrypt(cipher, passphrase, salt, nonce);
      const text = new TextDecoder("utf-8", { fatal: true }).decode(plain);
      payload = JSON.parse(text) as typeof payload;
    } catch {
      throw new Error("口令不正确，或备份文件已损坏。");
    }

    const hostsIn = Array.isArray(payload.hosts) ? payload.hosts : [];
    const knownIn = Array.isArray(payload.knownHosts) ? payload.knownHosts : [];
    const forwardsIn = Array.isArray(payload.portForwards) ? payload.portForwards : [];
    const snippetsIn = Array.isArray(payload.snippets) ? payload.snippets : [];

    if (replaceExisting) {
      this.persisted.hosts = [];
      this.persisted.knownHosts = [];
      this.persisted.portForwards = [];
      this.persisted.snippets = [];
      this.connectionStates.clear();
      this.snapshots.clear();
      this.metrics.clear();
    }

    const t = nowMs();
    for (const host of hostsIn) {
      const idx = this.persisted.hosts.findIndex((h) => h.id === host.id);
      if (idx >= 0) this.persisted.hosts[idx] = { ...host, updatedAt: t };
      else this.persisted.hosts.push({ ...host });
      if (!this.connectionStates.has(host.id)) {
        this.connectionStates.set(host.id, {
          hostId: host.id,
          status: "disconnected",
          activeChannels: 0,
          rttMs: null,
          errorMessage: null,
          updatedAt: t,
        });
      }
      if (!this.snapshots.has(host.id)) {
        this.snapshots.set(host.id, this.makeSnapshot(host, t));
      }
    }

    for (const kh of knownIn) {
      this.persisted.knownHosts = [
        ...this.persisted.knownHosts.filter((k) => k.hostPort !== kh.hostPort),
        { ...kh },
      ];
    }

    for (const pf of forwardsIn) {
      const idx = this.persisted.portForwards.findIndex((p) => p.id === pf.id);
      if (idx >= 0) this.persisted.portForwards[idx] = { ...pf };
      else this.persisted.portForwards.push({ ...pf });
    }

    for (const sn of snippetsIn) {
      const idx = this.persisted.snippets.findIndex((s) => s.id === sn.id);
      if (idx >= 0) this.persisted.snippets[idx] = { ...sn };
      else this.persisted.snippets.push({ ...sn });
    }

    let settingsRestored = false;
    if (payload.settings && typeof payload.settings === "object") {
      this.persisted.settings = { ...DEFAULT_SETTINGS, ...payload.settings };
      settingsRestored = true;
    }

    this.persist();
    return {
      hostsImported: hostsIn.length,
      knownHostsImported: knownIn.length,
      portForwardsImported: forwardsIn.length,
      snippetsImported: snippetsIn.length,
      settingsRestored,
    };
  }
}

interface MockSpec {
  osInfo: string;
  kernel: string;
  uptime: string;
  cpuModel: string;
  cpuCores: number;
  cpuBase: number;
  memTotal: number;
  memUsedRatio: number;
  swapTotal: number;
  swapUsedRatio: number;
  diskTotal: number;
  diskUsedRatio: number;
  rxBase: number;
  txBase: number;
  load: number;
}

interface MockFsNode {
  isDir: boolean;
  mode: number;
  modifiedAt: number;
  content?: Uint8Array;
  isSymlink?: boolean;
}

function mockSpec(hostId: string): MockSpec {
  const table: Record<string, MockSpec> = {
    "h-1": {
      osInfo: "Ubuntu 24.04.1 LTS",
      kernel: "6.8.0-51-generic",
      uptime: "280 days, 16:00",
      cpuModel: "AMD EPYC 7763 64-Core",
      cpuCores: 2,
      cpuBase: 14,
      memTotal: Math.round(3.6 * 1024 ** 3),
      memUsedRatio: 0.31,
      swapTotal: 2 * 1024 ** 3,
      swapUsedRatio: 0.04,
      diskTotal: 60 * 1024 ** 3,
      diskUsedRatio: 0.41,
      rxBase: 1_240_000,
      txBase: 480_000,
      load: 0.12,
    },
    "h-2": {
      osInfo: "Debian GNU/Linux 12 (bookworm)",
      kernel: "6.1.0-28-amd64",
      uptime: "112 days, 9:41",
      cpuModel: "Intel Xeon E5-2680 v4",
      cpuCores: 2,
      cpuBase: 21,
      memTotal: 4 * 1024 ** 3,
      memUsedRatio: 0.54,
      swapTotal: 1 * 1024 ** 3,
      swapUsedRatio: 0.11,
      diskTotal: 60 * 1024 ** 3,
      diskUsedRatio: 0.48,
      rxBase: 3_800_000,
      txBase: 2_100_000,
      load: 0.38,
    },
    "h-3": {
      osInfo: "Alpine Linux 3.20",
      kernel: "6.6.44-0-lts",
      uptime: "41 days, 2:07",
      cpuModel: "Intel Celeron J4125",
      cpuCores: 2,
      cpuBase: 6,
      memTotal: 2 * 1024 ** 3,
      memUsedRatio: 0.42,
      swapTotal: 1 * 1024 ** 3,
      swapUsedRatio: 0.02,
      diskTotal: 40 * 1024 ** 3,
      diskUsedRatio: 0.55,
      rxBase: 220_000,
      txBase: 160_000,
      load: 0.19,
    },
    "h-4": {
      osInfo: "Ubuntu 22.04.5 LTS",
      kernel: "5.15.0-122-generic",
      uptime: "9 days, 17:55",
      cpuModel: "AMD Ryzen 9 7950X",
      cpuCores: 4,
      cpuBase: 32,
      memTotal: 8 * 1024 ** 3,
      memUsedRatio: 0.68,
      swapTotal: 2 * 1024 ** 3,
      swapUsedRatio: 0.27,
      diskTotal: 120 * 1024 ** 3,
      diskUsedRatio: 0.62,
      rxBase: 5_200_000,
      txBase: 4_100_000,
      load: 0.77,
    },
    "h-5": {
      osInfo: "Debian GNU/Linux 12 (bookworm)",
      kernel: "6.1.0-28-amd64",
      uptime: "365 days, 3:20",
      cpuModel: "Intel Xeon Platinum 8375C",
      cpuCores: 8,
      cpuBase: 24,
      memTotal: 32 * 1024 ** 3,
      memUsedRatio: 0.71,
      swapTotal: 4 * 1024 ** 3,
      swapUsedRatio: 0.08,
      diskTotal: 500 * 1024 ** 3,
      diskUsedRatio: 0.58,
      rxBase: 1_800_000,
      txBase: 900_000,
      load: 0.45,
    },
  };
  return (
    table[hostId] ?? {
      osInfo: "Ubuntu 24.04.1 LTS",
      kernel: "6.8.0-51-generic",
      uptime: "3 days, 1:10",
      cpuModel: "Intel Xeon Platinum 8375C",
      cpuCores: 2,
      cpuBase: 12,
      memTotal: 4 * 1024 ** 3,
      memUsedRatio: 0.44,
      swapTotal: 1 * 1024 ** 3,
      swapUsedRatio: 0.03,
      diskTotal: 60 * 1024 ** 3,
      diskUsedRatio: 0.32,
      rxBase: 640_000,
      txBase: 300_000,
      load: 0.27,
    }
  );
}

const mock = new DevMock();
