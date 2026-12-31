mod autostart;
mod commands;
mod themes;
mod tray;

use g0dshell_core::{
    ConnectionState, HostMetrics, TofuVerifyRequest,
    ssh::{Events, Pool},
    store::Store,
};
use std::{
    path::{Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
};
use tauri::{Emitter, Manager, RunEvent, WindowEvent};

struct Backend {
    db: Arc<Store>,
    pool: Arc<Pool>,
    themes: PathBuf,
    quitting: AtomicBool,
}

fn resolve_data_root(exe_dir: &Path) -> anyhow::Result<PathBuf> {
    if exe_dir.join("portable.flag").try_exists()? {
        return Ok(exe_dir.join("data"));
    }
    Ok(dirs::data_dir()
        .ok_or_else(|| anyhow::anyhow!("Missing application data folder"))?
        .join("G0Dshell"))
}

#[test]
fn standard_and_portable_data_roots() -> anyhow::Result<()> {
    let dir = tempfile::tempdir()?;
    let exe_dir = dir.path();
    assert_eq!(
        resolve_data_root(exe_dir)?,
        dirs::data_dir().unwrap().join("G0Dshell")
    );
    std::fs::write(exe_dir.join("portable.flag"), "")?;
    assert_eq!(resolve_data_root(exe_dir)?, exe_dir.join("data"));
    Ok(())
}

struct Bridge(tauri::AppHandle);

impl Events for Bridge {
    fn forward_state(&self, state: g0dshell_core::PortForwardState) {
        let _ = self.0.emit("forward:state", state);
    }
    fn metrics(&self, m: HostMetrics) {
        let _ = self.0.emit("metrics:update", m);
    }
    fn connection(&self, c: ConnectionState) {
        let _ = self.0.emit("connection:state", c);
    }
    fn tofu(&self, q: TofuVerifyRequest) {
        let _ = self.0.emit("tofu:verify", q);
    }
}

impl Backend {
    fn native_visibility(&self, visible: bool) {
        self.pool.scheduler.native_visibility(visible);
        if !self.pool.scheduler.is_visible() {
            let pool = self.pool.clone();
            tauri::async_runtime::spawn(async move {
                pool.stop_logs(None).await;
            });
        }
    }
}

fn sync_visibility(window: &tauri::Window, backend: &Backend) {
    backend.native_visibility(
        window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(true),
    );
}

fn hide_to_tray(window: &tauri::Window, backend: &Backend) {
    match window.hide() {
        Ok(()) => backend.native_visibility(false),
        Err(error) => eprintln!("Could not hide G0Dshell: {error}"),
    }
}

pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let exe = std::env::current_exe()?;
            let root = resolve_data_root(
                exe.parent()
                    .ok_or_else(|| anyhow::anyhow!("Missing executable directory"))?,
            )?;
            let themes = root.join("themes");
            std::fs::create_dir_all(&themes)?;
            let db = Arc::new(Store::open(root.join("g0dshell.sqlite3"))?);
            let pool = Pool::new(db.clone(), Arc::new(Bridge(app.handle().clone())))?;
            tauri::async_runtime::spawn(pool.scheduler.clone().periodic());
            app.manage(Backend {
                db,
                pool,
                themes,
                quitting: AtomicBool::new(false),
            });
            tray::install(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main"
                && let Some(state) = window.try_state::<Backend>()
            {
                match event {
                    WindowEvent::CloseRequested { api, .. }
                        if !state.quitting.load(Ordering::Acquire)
                            && state.pool.scheduler.minimize_to_tray() =>
                    {
                        api.prevent_close();
                        hide_to_tray(window, &state);
                    }
                    WindowEvent::Resized(_) | WindowEvent::Focused(_) => {
                        sync_visibility(window, &state)
                    }
                    WindowEvent::Destroyed => state.native_visibility(false),
                    _ => {}
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::list_hosts,
            commands::upsert_host,
            commands::delete_host,
            commands::import_ssh_config,
            commands::save_imported_hosts,
            commands::connect_host,
            commands::disconnect_host,
            commands::get_connection_states,
            commands::respond_tofu,
            commands::list_known_hosts,
            commands::delete_known_host,
            commands::probe_hosts_tcp,
            commands::get_host_snapshots,
            commands::get_latest_metrics,
            commands::set_visibility_state,
            commands::open_terminal,
            commands::write_terminal,
            commands::resize_terminal,
            commands::close_terminal,
            commands::get_settings,
            commands::update_settings,
            commands::list_external_themes,
            commands::import_external_theme,
            commands::get_themes_dir,
            commands::wb_poll_activity,
            commands::wb_list_processes,
            commands::wb_kill_process,
            commands::wb_list_services,
            commands::wb_service_action,
            commands::wb_stream_journal,
            commands::wb_list_containers,
            commands::wb_container_action,
            commands::wb_stream_container_logs,
            commands::wb_stop_log_stream,
            commands::wb_list_network,
            commands::wb_probe_env,
            commands::sftp_list_dir,
            commands::sftp_mkdir,
            commands::sftp_rename,
            commands::sftp_delete,
            commands::sftp_read_text_file,
            commands::sftp_write_text_file,
            commands::sftp_upload_file,
            commands::sftp_download_file,
            commands::sftp_upload_bytes,
            commands::sftp_download_bytes,
            commands::list_port_forwards,
            commands::upsert_port_forward,
            commands::delete_port_forward,
            commands::start_port_forward,
            commands::stop_port_forward,
            commands::get_port_forward_states,
            commands::export_encrypted_backup,
            commands::import_encrypted_backup,
            commands::list_snippets,
            commands::upsert_snippet,
            commands::delete_snippet,
            commands::get_workspace_layout,
            commands::save_workspace_layout,
            commands::delete_external_theme,
            commands::open_themes_dir,
            commands::get_autostart_enabled,
            commands::set_autostart_enabled
        ])
        .build(tauri::generate_context!())
        .expect("Failed to initialize G0Dshell")
        .run(|app, event| {
            let Some(backend) = app.try_state::<Backend>() else {
                return;
            };
            if matches!(event, RunEvent::ExitRequested { .. }) {
                backend.quitting.store(true, Ordering::Release);
            }
            if matches!(event, RunEvent::Exit) {
                backend.pool.scheduler.native_visibility(false);
                tauri::async_runtime::block_on(backend.pool.shutdown());
                if backend.pool.scheduler.flush().is_err() {
                    eprintln!("Could not persist host snapshots during shutdown");
                }
            }
        })
}
