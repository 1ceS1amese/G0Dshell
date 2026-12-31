use super::{Backend, hide_to_tray, sync_visibility};
use std::sync::atomic::Ordering;
use tauri::{
    App, AppHandle, Manager,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};

fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        if let Err(error) = window.show().and_then(|_| window.set_focus()) {
            eprintln!("Could not restore G0Dshell: {error}");
        }
        sync_visibility(&window.as_ref().window(), &app.state::<Backend>());
    }
}

pub fn install(app: &App) -> anyhow::Result<()> {
    let show_item = MenuItem::with_id(app, "show", "显示 G0Dshell", true, None::<&str>)?;
    let hide_item = MenuItem::with_id(app, "hide", "隐藏到托盘", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show_item, &hide_item, &separator, &quit])?;
    let icon = app
        .default_window_icon()
        .ok_or_else(|| anyhow::anyhow!("Missing tray icon"))?;
    TrayIconBuilder::new()
        .icon(icon.clone())
        .tooltip("G0Dshell")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show(app),
            "hide" => {
                if let Some(window) = app.get_webview_window("main") {
                    hide_to_tray(&window.as_ref().window(), &app.state::<Backend>());
                }
            }
            "quit" => {
                app.state::<Backend>()
                    .quitting
                    .store(true, Ordering::Release);
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                }
            ) {
                show(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}
