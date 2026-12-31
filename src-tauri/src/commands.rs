use super::{
    Backend, autostart,
    themes::{self, ExternalThemeEntry},
};
use g0dshell_core::{collector::tcp_probe, ssh::config_import, *};
use tauri::{State, ipc::Channel};

type ApiResult<T> = Result<T, String>;
fn ipc<T>(result: anyhow::Result<T>) -> ApiResult<T> {
    result.map_err(|e| e.to_string())
}

#[tauri::command]
pub fn list_hosts(state: State<'_, Backend>) -> ApiResult<Vec<HostRecord>> {
    ipc(state.db.hosts())
}

#[tauri::command]
pub async fn upsert_host(state: State<'_, Backend>, input: HostInput) -> ApiResult<HostRecord> {
    let id = input.id.clone();
    let record = ipc(state.db.save(vec![input]))?.remove(0);
    if let Some(id) = id {
        ipc(state.pool.disconnect(&id).await)?;
    }
    Ok(record)
}

#[tauri::command]
pub async fn delete_host(state: State<'_, Backend>, host_id: String) -> ApiResult<()> {
    ipc(state.pool.delete(&host_id).await)
}

#[tauri::command]
pub async fn import_ssh_config() -> ApiResult<Vec<SshConfigCandidate>> {
    ipc(config_import::import())
}

#[tauri::command]
pub async fn save_imported_hosts(
    state: State<'_, Backend>,
    candidates: Vec<HostInput>,
) -> ApiResult<Vec<HostRecord>> {
    let edited: Vec<_> = candidates.iter().filter_map(|h| h.id.clone()).collect();
    let saved = ipc(state.db.save(candidates))?;
    for id in edited {
        ipc(state.pool.disconnect(&id).await)?;
    }
    Ok(saved)
}

#[tauri::command]
pub async fn connect_host(
    state: State<'_, Backend>,
    host_id: String,
) -> ApiResult<ConnectionState> {
    ipc(state.pool.connect(&host_id).await)
}

#[tauri::command]
pub async fn disconnect_host(state: State<'_, Backend>, host_id: String) -> ApiResult<()> {
    ipc(state.pool.disconnect(&host_id).await)
}

#[tauri::command]
pub fn get_connection_states(state: State<'_, Backend>) -> Vec<ConnectionState> {
    state.pool.states()
}

#[tauri::command]
pub fn respond_tofu(
    state: State<'_, Backend>,
    host_id: String,
    host_port: String,
    accept: bool,
    key_type: String,
    fingerprint: String,
    public_key_b64: String,
) -> ApiResult<()> {
    let request = TofuVerifyRequest {
        host_id,
        host_port,
        key_type,
        fingerprint,
        public_key_b64,
        mismatch: false,
        previous_fingerprint: None,
    };
    ipc(state.pool.respond(&request, accept))
}

#[tauri::command]
pub fn list_known_hosts(state: State<'_, Backend>) -> ApiResult<Vec<KnownHostRecord>> {
    ipc(state.db.known_hosts())
}

#[tauri::command]
pub fn delete_known_host(state: State<'_, Backend>, host_port: String) -> ApiResult<()> {
    ipc(state.db.forget(&host_port))
}

#[tauri::command]
pub async fn probe_hosts_tcp(
    state: State<'_, Backend>,
    host_ids: Vec<String>,
) -> ApiResult<Vec<TcpProbeResult>> {
    let hosts = ipc(host_ids.iter().map(|id| state.db.host(id)).collect())?;
    ipc(tcp_probe::probe_hosts(hosts).await)
}

#[tauri::command]
pub fn get_host_snapshots(state: State<'_, Backend>) -> ApiResult<Vec<HostSnapshot>> {
    ipc(state.db.snapshots())
}

#[tauri::command]
pub fn get_latest_metrics(state: State<'_, Backend>) -> Vec<HostMetrics> {
    state.pool.scheduler.latest()
}

#[tauri::command]
pub fn set_visibility_state(
    state: State<'_, Backend>,
    window: tauri::Window,
    visible: bool,
    active_view: String,
    active_host_id: Option<String>,
) {
    state
        .pool
        .scheduler
        .visibility(visible, active_view, active_host_id);
    super::sync_visibility(&window, &state);
}

#[tauri::command]
pub async fn open_terminal(
    state: State<'_, Backend>,
    host_id: String,
    cols: u32,
    rows: u32,
    on_output: Channel<PtyOutputChunk>,
) -> ApiResult<TerminalSessionInfo> {
    ipc(state
        .pool
        .open_terminal(&host_id, cols, rows, move |chunk| {
            on_output.send(chunk).is_ok()
        })
        .await)
}

#[tauri::command]
pub async fn write_terminal(
    state: State<'_, Backend>,
    session_id: String,
    data_b64: String,
) -> ApiResult<()> {
    ipc(state.pool.terminals.write(&session_id, &data_b64).await)
}

#[tauri::command]
pub async fn resize_terminal(
    state: State<'_, Backend>,
    session_id: String,
    cols: u32,
    rows: u32,
) -> ApiResult<()> {
    ipc(state.pool.terminals.resize(&session_id, cols, rows).await)
}

#[tauri::command]
pub async fn close_terminal(state: State<'_, Backend>, session_id: String) -> ApiResult<()> {
    ipc(state.pool.terminals.close(&session_id).await)
}

fn persist_settings(state: &Backend, settings: &AppSettings) -> ApiResult<()> {
    ipc(state.db.update_settings(settings))?;
    state.pool.scheduler.settings(settings.clone());
    Ok(())
}

// A portable copy or imported backup may refer to a different installation.
fn sync_autostart(state: &Backend, enabled: bool) -> ApiResult<AppSettings> {
    let mut settings = ipc(state.db.settings())?;
    if settings.autostart != enabled {
        settings.autostart = enabled;
        persist_settings(state, &settings)?;
    }
    Ok(settings)
}

fn current_settings(state: &Backend) -> ApiResult<AppSettings> {
    match autostart::enabled() {
        Ok(enabled) => sync_autostart(state, enabled),
        Err(error) => {
            eprintln!("Could not read Windows autostart: {error}");
            ipc(state.db.settings())
        }
    }
}

#[tauri::command]
pub fn get_settings(state: State<'_, Backend>) -> ApiResult<AppSettings> {
    current_settings(&state)
}

#[tauri::command]
pub fn update_settings(
    state: State<'_, Backend>,
    mut settings: AppSettings,
) -> ApiResult<AppSettings> {
    let previous = ipc(state.db.settings())?.autostart;
    persist_settings(&state, &settings)?;
    if previous != settings.autostart
        && let Err(error) = autostart::set_enabled(settings.autostart)
    {
        eprintln!("Could not change Windows autostart: {error}");
        settings.autostart = autostart::enabled().unwrap_or(previous);
        persist_settings(&state, &settings)?;
    }
    Ok(settings)
}

#[tauri::command]
pub fn get_autostart_enabled(state: State<'_, Backend>) -> ApiResult<bool> {
    let enabled = ipc(autostart::enabled())?;
    sync_autostart(&state, enabled)?;
    Ok(enabled)
}

#[tauri::command]
pub fn set_autostart_enabled(state: State<'_, Backend>, enabled: bool) -> ApiResult<bool> {
    let mut settings = ipc(state.db.settings())?;
    settings.autostart = ipc(autostart::set_enabled(enabled))?;
    persist_settings(&state, &settings)?;
    Ok(settings.autostart)
}

#[tauri::command]
pub fn list_snippets(state: State<'_, Backend>) -> ApiResult<Vec<SnippetRecord>> {
    ipc(state.db.list_snippets())
}

#[tauri::command]
pub fn upsert_snippet(state: State<'_, Backend>, input: SnippetInput) -> ApiResult<SnippetRecord> {
    ipc(state.db.upsert_snippet(input))
}

#[tauri::command]
pub fn delete_snippet(state: State<'_, Backend>, snippet_id: String) -> ApiResult<()> {
    ipc(state.db.delete_snippet(&snippet_id))
}

#[tauri::command]
pub fn get_workspace_layout(state: State<'_, Backend>) -> ApiResult<Option<WorkspaceLayout>> {
    ipc(state.db.get_workspace_layout())
}

#[tauri::command]
pub fn save_workspace_layout(state: State<'_, Backend>, layout: WorkspaceLayout) -> ApiResult<()> {
    ipc(state.db.save_workspace_layout(&layout))
}

#[tauri::command]
pub async fn delete_external_theme(state: State<'_, Backend>, file_name: String) -> ApiResult<()> {
    ipc(themes::delete_external_theme(&state.themes, &file_name))
}

#[tauri::command]
pub async fn open_themes_dir(state: State<'_, Backend>) -> ApiResult<()> {
    ipc(themes::open_themes_dir(&state.themes))
}

#[tauri::command]
pub async fn list_external_themes(state: State<'_, Backend>) -> ApiResult<Vec<ExternalThemeEntry>> {
    ipc(themes::list(&state.themes))
}

#[tauri::command]
pub async fn import_external_theme(
    state: State<'_, Backend>,
    file_name: String,
    json_content: String,
) -> ApiResult<ExternalThemeEntry> {
    ipc(themes::import(&state.themes, file_name, json_content))
}

#[tauri::command]
pub fn get_themes_dir(state: State<'_, Backend>) -> String {
    state.themes.to_string_lossy().into_owned()
}

#[tauri::command]
pub async fn wb_poll_activity(
    state: State<'_, Backend>,
    host_id: String,
) -> ApiResult<ActivitySample> {
    ipc(state.pool.wb_poll_activity(&host_id).await)
}

#[tauri::command]
pub async fn wb_list_processes(
    state: State<'_, Backend>,
    host_id: String,
) -> ApiResult<ProcessListResult> {
    ipc(state.pool.wb_list_processes(&host_id).await)
}

#[tauri::command]
pub async fn wb_kill_process(
    state: State<'_, Backend>,
    host_id: String,
    pid: u32,
    force: bool,
    use_sudo: bool,
) -> ApiResult<()> {
    ipc(state
        .pool
        .wb_kill_process(&host_id, pid, force, use_sudo)
        .await)
}

#[tauri::command]
pub async fn wb_list_services(
    state: State<'_, Backend>,
    host_id: String,
) -> ApiResult<ServiceListResult> {
    ipc(state.pool.wb_list_services(&host_id).await)
}

#[tauri::command]
pub async fn wb_service_action(
    state: State<'_, Backend>,
    host_id: String,
    unit: String,
    action: ServiceAction,
    use_sudo: bool,
) -> ApiResult<()> {
    ipc(state
        .pool
        .wb_service_action(&host_id, &unit, action, use_sudo)
        .await)
}

// A hide event can arrive while SSH is still opening the channel, before
// stop_logs can see it in the stream registry.
async fn check_log_visibility(state: &Backend, stream: LogStreamInfo) -> ApiResult<LogStreamInfo> {
    if !state.pool.scheduler.is_visible() {
        ipc(state.pool.wb_stop_log_stream(&stream.stream_id).await)?;
        return Err("Log stream cancelled while the window is hidden".into());
    }
    Ok(stream)
}

#[tauri::command]
pub async fn wb_stream_journal(
    state: State<'_, Backend>,
    host_id: String,
    unit: String,
    tail_lines: u32,
    use_sudo: bool,
    on_chunk: Channel<LogStreamChunk>,
) -> ApiResult<LogStreamInfo> {
    let stream = ipc(state
        .pool
        .wb_stream_journal(&host_id, &unit, tail_lines, use_sudo, move |v| {
            on_chunk.send(v).is_ok()
        })
        .await)?;
    check_log_visibility(&state, stream).await
}

#[tauri::command]
pub async fn wb_list_containers(
    state: State<'_, Backend>,
    host_id: String,
    use_sudo: bool,
) -> ApiResult<ContainerListResult> {
    ipc(state.pool.wb_list_containers(&host_id, use_sudo).await)
}

#[tauri::command]
pub async fn wb_container_action(
    state: State<'_, Backend>,
    host_id: String,
    runtime: String,
    container_id: String,
    action: ContainerAction,
    use_sudo: bool,
) -> ApiResult<()> {
    ipc(state
        .pool
        .wb_container_action(&host_id, &runtime, &container_id, action, use_sudo)
        .await)
}

#[tauri::command]
pub async fn wb_stream_container_logs(
    state: State<'_, Backend>,
    host_id: String,
    runtime: String,
    container_id: String,
    tail_lines: u32,
    use_sudo: bool,
    on_chunk: Channel<LogStreamChunk>,
) -> ApiResult<LogStreamInfo> {
    let stream = ipc(state
        .pool
        .wb_stream_container_logs(
            &host_id,
            &runtime,
            &container_id,
            tail_lines,
            use_sudo,
            move |v| on_chunk.send(v).is_ok(),
        )
        .await)?;
    check_log_visibility(&state, stream).await
}

#[tauri::command]
pub async fn wb_stop_log_stream(state: State<'_, Backend>, stream_id: String) -> ApiResult<()> {
    ipc(state.pool.wb_stop_log_stream(&stream_id).await)
}

#[tauri::command]
pub async fn wb_list_network(
    state: State<'_, Backend>,
    host_id: String,
    use_sudo: bool,
) -> ApiResult<NetworkListResult> {
    ipc(state.pool.wb_list_network(&host_id, use_sudo).await)
}

#[tauri::command]
pub async fn wb_probe_env(state: State<'_, Backend>, host_id: String) -> ApiResult<EnvProbeResult> {
    ipc(state.pool.wb_probe_env(&host_id).await)
}

#[tauri::command]
pub async fn sftp_list_dir(
    state: State<'_, Backend>,
    host_id: String,
    path: String,
) -> ApiResult<SftpDirListing> {
    ipc(state.pool.sftp_list_dir(&host_id, &path).await)
}

#[tauri::command]
pub async fn sftp_mkdir(state: State<'_, Backend>, host_id: String, path: String) -> ApiResult<()> {
    ipc(state.pool.sftp_mkdir(&host_id, &path).await)
}

#[tauri::command]
pub async fn sftp_rename(
    state: State<'_, Backend>,
    host_id: String,
    old_path: String,
    new_path: String,
) -> ApiResult<()> {
    ipc(state.pool.sftp_rename(&host_id, &old_path, &new_path).await)
}

#[tauri::command]
pub async fn sftp_delete(
    state: State<'_, Backend>,
    host_id: String,
    path: String,
    is_dir: bool,
) -> ApiResult<()> {
    ipc(state.pool.sftp_delete(&host_id, &path, is_dir).await)
}

#[tauri::command]
pub async fn sftp_read_text_file(
    state: State<'_, Backend>,
    host_id: String,
    path: String,
) -> ApiResult<RemoteTextFile> {
    ipc(state.pool.sftp_read_text_file(&host_id, &path).await)
}

#[tauri::command]
pub async fn sftp_write_text_file(
    state: State<'_, Backend>,
    host_id: String,
    path: String,
    content: String,
    line_ending: LineEnding,
    mode: u32,
) -> ApiResult<()> {
    ipc(state
        .pool
        .sftp_write_text_file(&host_id, &path, &content, line_ending, mode)
        .await)
}

#[tauri::command]
pub async fn sftp_upload_file(
    state: State<'_, Backend>,
    host_id: String,
    local_path: String,
    remote_path: String,
    on_progress: Channel<TransferProgress>,
) -> ApiResult<TransferProgress> {
    ipc(state
        .pool
        .sftp_upload_file(&host_id, &local_path, &remote_path, move |v| {
            on_progress.send(v).is_ok()
        })
        .await)
}

#[tauri::command]
pub async fn sftp_download_file(
    state: State<'_, Backend>,
    host_id: String,
    remote_path: String,
    local_path: String,
    on_progress: Channel<TransferProgress>,
) -> ApiResult<TransferProgress> {
    ipc(state
        .pool
        .sftp_download_file(&host_id, &remote_path, &local_path, move |v| {
            on_progress.send(v).is_ok()
        })
        .await)
}

#[tauri::command]
pub async fn sftp_upload_bytes(
    state: State<'_, Backend>,
    host_id: String,
    remote_path: String,
    data_b64: String,
) -> ApiResult<()> {
    ipc(state
        .pool
        .sftp_upload_bytes(&host_id, &remote_path, &data_b64)
        .await)
}

#[tauri::command]
pub async fn sftp_download_bytes(
    state: State<'_, Backend>,
    host_id: String,
    remote_path: String,
) -> ApiResult<String> {
    ipc(state.pool.sftp_download_bytes(&host_id, &remote_path).await)
}

#[tauri::command]
pub async fn list_port_forwards(
    state: State<'_, Backend>,
    host_id: Option<String>,
) -> ApiResult<Vec<PortForwardPreset>> {
    ipc(state.db.list_port_forwards(host_id.as_deref()))
}

#[tauri::command]
pub async fn upsert_port_forward(
    state: State<'_, Backend>,
    input: PortForwardInput,
) -> ApiResult<PortForwardPreset> {
    ipc(state.pool.upsert_port_forward(input).await)
}

#[tauri::command]
pub async fn delete_port_forward(state: State<'_, Backend>, preset_id: String) -> ApiResult<()> {
    ipc(state.pool.delete_port_forward(&preset_id).await)
}

#[tauri::command]
pub async fn start_port_forward(
    state: State<'_, Backend>,
    preset_id: String,
) -> ApiResult<PortForwardState> {
    ipc(state.pool.start_port_forward(&preset_id).await)
}

#[tauri::command]
pub async fn stop_port_forward(state: State<'_, Backend>, preset_id: String) -> ApiResult<()> {
    ipc(state.pool.stop_port_forward(&preset_id).await)
}

#[tauri::command]
pub async fn get_port_forward_states(
    state: State<'_, Backend>,
) -> ApiResult<Vec<PortForwardState>> {
    Ok(state.pool.get_port_forward_states())
}

#[tauri::command]
pub async fn export_encrypted_backup(
    state: State<'_, Backend>,
    passphrase: String,
) -> ApiResult<String> {
    let db = state.db.clone();
    ipc(
        tauri::async_runtime::spawn_blocking(move || db.export_encrypted_backup(passphrase))
            .await
            .map_err(|e| e.to_string())?,
    )
}

#[tauri::command]
pub async fn import_encrypted_backup(
    state: State<'_, Backend>,
    backup_json: String,
    passphrase: String,
    replace_existing: bool,
) -> ApiResult<BackupImportSummary> {
    let db = state.db.clone();
    let summary = ipc(tauri::async_runtime::spawn_blocking(move || {
        db.import_encrypted_backup(backup_json, passphrase, replace_existing)
    })
    .await
    .map_err(|e| e.to_string())?)?;
    if replace_existing {
        state.pool.shutdown().await;
    }
    state.pool.scheduler.settings(current_settings(&state)?);
    Ok(summary)
}
