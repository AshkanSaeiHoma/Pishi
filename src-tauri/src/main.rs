#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod config;
mod ui_auto;
mod win_tracker;

use config::{apply_login_item, load_config, save_config_atomic, CatConfig};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::sync::atomic::{AtomicIsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::image::Image;
use tauri::menu::{
    CheckMenuItemBuilder, Menu, MenuBuilder, MenuItemBuilder, PredefinedMenuItem,
    SubmenuBuilder,
};
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use ui_auto::{start_ui_automation, UiAutoHandle};
use win_tracker::{query_display_layout, set_overlay_hwnd, set_tracker_scale, start_tracker};
use windows::Win32::Foundation::HWND;
use windows::Win32::UI::WindowsAndMessaging::{
    GetWindowLongPtrW, SetWindowLongPtrW, SetWindowPos, GWL_EXSTYLE, HWND_NOTOPMOST, HWND_TOPMOST,
    SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
    WS_EX_TRANSPARENT,
};

const STOP_TOYS_SHORTCUT: &str = "CommandOrControl+Alt+X";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CatStatus {
    #[serde(default = "default_state")]
    state: String,
    #[serde(default = "default_78")]
    energy: f64,
    #[serde(default = "default_80")]
    hunger: f64,
    #[serde(default = "default_76")]
    mood: f64,
    #[serde(default = "default_55")]
    bond: f64,
    #[serde(default = "default_18")]
    arousal: f64,
    #[serde(default = "default_phase")]
    phase_label: String,
    #[serde(default = "default_mood_label")]
    mood_label: String,
    #[serde(default)]
    laser_active: bool,
    #[serde(default)]
    ball_active: bool,
    #[serde(default)]
    paused: bool,
}

fn default_state() -> String { "sit".into() }
fn default_78() -> f64 { 78.0 }
fn default_80() -> f64 { 80.0 }
fn default_76() -> f64 { 76.0 }
fn default_55() -> f64 { 55.0 }
fn default_18() -> f64 { 18.0 }
fn default_phase() -> String { "آرام و تماشاگر".into() }
fn default_mood_label() -> String { "سرحال و مهربان".into() }

impl Default for CatStatus {
    fn default() -> Self {
        Self {
            state: default_state(),
            energy: 78.0,
            hunger: 80.0,
            mood: 76.0,
            bond: 55.0,
            arousal: 18.0,
            phase_label: default_phase(),
            mood_label: default_mood_label(),
            laser_active: false,
            ball_active: false,
            paused: false,
        }
    }
}

fn state_label_fa(state: &str) -> &'static str {
    match state {
        "idle" => "ایستاده",
        "walk" => "در حال راه رفتن",
        "run" => "در حال دویدن",
        "stretch" => "کش‌وقوس",
        "sit" => "نشسته",
        "groom" => "لیس زدن پنجه",
        "yawn" => "خمیازه کشیدن",
        "loaf" => "استراحت (لم‌داده)",
        "sleep" => "خوابیده",
        "sleep_curled" => "خواب جمع‌شده",
        "sniff" => "بو کشیدن",
        "eat" => "در حال غذا خوردن",
        "pounce" => "شکار و پرش بازیگوش",
        "belly" => "غلت روی شکم",
        "jump" => "در حال پرش روی پنجره",
        "pet" => "در حال ناز شدن (خُرخُر)",
        "swat" => "عصبی! پنجه زدن",
        "play_tap" => "بازی آرام با پنجه",
        "ledge_grab" => "آویزان از لبه پنجره",
        "picked" => "بلند شده",
        _ => "",
    }
}

#[derive(Clone, Serialize)]
struct CommandPayload<'a> {
    #[serde(rename = "type")]
    cmd_type: &'a str,
    value: Value,
}

#[derive(Serialize)]
struct DisplayInfoPayload {
    bounds: win_tracker::RectBox,
    #[serde(rename = "workArea")]
    work_area: win_tracker::RectBox,
    #[serde(rename = "scaleFactor")]
    scale_factor: f64,
    #[serde(rename = "taskbarTop")]
    taskbar_top: i32,
    #[serde(rename = "workLeft")]
    work_left: i32,
    #[serde(rename = "workRight")]
    work_right: i32,
    #[serde(rename = "workTop")]
    work_top: i32,
    monitors: Vec<win_tracker::MonitorInfo>,
    config: CatConfig,
}

#[derive(Serialize)]
struct SettingsStatePayload {
    config: CatConfig,
    status: CatStatus,
}

struct AppState {
    config: Mutex<CatConfig>,
    status: Mutex<CatStatus>,
    last_ignore: Mutex<bool>,
    escape_registered: Mutex<bool>,
    last_bond_saved: Mutex<Instant>,
    tray: Mutex<Option<TrayIcon>>,
    overlay_hwnd: Arc<AtomicIsize>,
    tracker: Mutex<Option<win_tracker::TrackerHandle>>,
    ui_auto: Mutex<Option<UiAutoHandle>>,
}

fn apply_overlay_win32_styles(hwnd_raw: isize, ignore_mouse: bool, always_on_top: bool) {
    if hwnd_raw == 0 {
        return;
    }
    unsafe {
        let hwnd = HWND(hwnd_raw as *mut _);
        let mut ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        ex |= (WS_EX_LAYERED.0 | WS_EX_TOOLWINDOW.0 | WS_EX_NOACTIVATE.0) as isize;
        if ignore_mouse {
            ex |= WS_EX_TRANSPARENT.0 as isize;
        } else {
            ex &= !(WS_EX_TRANSPARENT.0 as isize);
        }
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex);
        let z_insert = if always_on_top { HWND_TOPMOST } else { HWND_NOTOPMOST };
        let _ = SetWindowPos(hwnd, z_insert, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
    }
}

fn build_persian_menu(app: &AppHandle, cfg: &CatConfig, st: &CatStatus) -> tauri::Result<Menu<tauri::Wry>> {
    let header_1 = MenuItemBuilder::with_id(
        "hdr1",
        format!(
            "بریتیش شورت‌هیر • {} ({})",
            state_label_fa(&st.state),
            if st.phase_label.is_empty() { "آرام" } else { &st.phase_label }
        ),
    )
    .enabled(false)
    .build(app)?;

    let header_2 = MenuItemBuilder::with_id(
        "hdr2",
        format!(
            "انرژی: {}% | سیری: {}% | صمیمیت: {}%",
            st.energy.round() as i32,
            st.hunger.round() as i32,
            st.bond.round() as i32
        ),
    )
    .enabled(false)
    .build(app)?;

    let behaviors = SubmenuBuilder::with_id(app, "sub_behaviors", "رفتارها و بازی")
        .item(&MenuItemBuilder::with_id("act_walk", "راه برو").build(app)?)
        .item(&MenuItemBuilder::with_id("act_run", "بدو").build(app)?)
        .item(&MenuItemBuilder::with_id("cmd_zoomies", "زومیز! (کش‌وقوس و دویدن شاد)").build(app)?)
        .item(&MenuItemBuilder::with_id("act_pounce", "شکار و پرش بازیگوش").build(app)?)
        .item(&MenuItemBuilder::with_id("cmd_jumpWindow", "بپر روی پنجره باز").build(app)?)
        .item(&MenuItemBuilder::with_id("cmd_peekClose", "شیطنت کنار دکمه × (UI)").build(app)?)
        .item(&MenuItemBuilder::with_id("act_sniff", "بو کشیدن زمین").build(app)?)
        .item(&MenuItemBuilder::with_id("act_belly", "غلت روی شکم (دام شکم!)").build(app)?)
        .separator()
        .item(&MenuItemBuilder::with_id("act_idle", "بایست").build(app)?)
        .item(&MenuItemBuilder::with_id("act_stretch", "کش‌وقوس بده").build(app)?)
        .item(&MenuItemBuilder::with_id("act_sit", "بشین").build(app)?)
        .item(&MenuItemBuilder::with_id("act_groom", "پنجه لیس بزن").build(app)?)
        .item(&MenuItemBuilder::with_id("act_yawn", "خمیازه بکش").build(app)?)
        .item(&MenuItemBuilder::with_id("act_loaf", "استراحت لم‌داده").build(app)?)
        .item(&MenuItemBuilder::with_id("act_sleep_curled", "بخواب (جمع‌شده)").build(app)?)
        .separator()
        .item(&MenuItemBuilder::with_id("act_pet", "نازش کن (خُرخُر)").build(app)?)
        .item(&MenuItemBuilder::with_id("act_swat", "عصبیش کن (پنجه بزن!)").build(app)?)
        .item(&MenuItemBuilder::with_id("cmd_vibePlea", "بگو وایب کدینگ کافیه!").build(app)?)
        .build()?;

    let sizes = SubmenuBuilder::with_id(app, "sub_sizes", "اندازه گربه")
        .item(&CheckMenuItemBuilder::with_id("size_072", "کوچک").checked((cfg.scale - 0.72).abs() < 0.05).build(app)?)
        .item(&CheckMenuItemBuilder::with_id("size_100", "متوسط (پیشنهادی)").checked((cfg.scale - 1.0).abs() < 0.05).build(app)?)
        .item(&CheckMenuItemBuilder::with_id("size_132", "بزرگ").checked((cfg.scale - 1.32).abs() < 0.05).build(app)?)
        .item(&CheckMenuItemBuilder::with_id("size_168", "خیلی بزرگ").checked((cfg.scale - 1.68).abs() < 0.05).build(app)?)
        .build()?;

    let pause_label = if cfg.paused { "ادامه حرکت" } else { "توقف موقت" };

    MenuBuilder::new(app)
        .item(&header_1)
        .item(&header_2)
        .item(&PredefinedMenuItem::separator(app)?)
        .item(&MenuItemBuilder::with_id("cmd_feed", "غذا بده (کاسه غذا)").build(app)?)
        .item(&MenuItemBuilder::with_id("cmd_toggleLaser", "لیزر قرمز (روشن / خاموش)").build(app)?)
        .item(&MenuItemBuilder::with_id("cmd_toggleBall", "توپ کاموایی (بنداز / بردار)").build(app)?)
        .item(&MenuItemBuilder::with_id("open_settings", "تنظیمات و وضعیت...").build(app)?)
        .item(&PredefinedMenuItem::separator(app)?)
        .item(&behaviors)
        .item(&sizes)
        .item(&PredefinedMenuItem::separator(app)?)
        .item(&CheckMenuItemBuilder::with_id("tog_autonomous", "هوش مصنوعی خودکار").checked(cfg.autonomous).build(app)?)
        .item(&CheckMenuItemBuilder::with_id("tog_vibeReminder", "تذکر وایب کدینگ (Antigravity / Claude / Codex)").checked(cfg.vibe_reminder).build(app)?)
        .item(&CheckMenuItemBuilder::with_id("tog_perchOnWindows", "پریدن و نشستن روی پنجره‌های باز").checked(cfg.perch_on_windows).build(app)?)
        .item(&CheckMenuItemBuilder::with_id("tog_uiAwareness", "شناخت دکمه‌ها و تب‌های ویندوز (UI Automation)").checked(cfg.ui_awareness).build(app)?)
        .item(&CheckMenuItemBuilder::with_id("tog_followCursor", "دنبال کردن کنجکاو ماوس").checked(cfg.follow_cursor).build(app)?)
        .item(&CheckMenuItemBuilder::with_id("tog_alwaysOnTop", "همیشه روی همه پنجره‌ها").checked(cfg.always_on_top).build(app)?)
        .item(&CheckMenuItemBuilder::with_id("tog_soundEnabled", "صدای واقعی گربه").checked(cfg.sound_enabled).build(app)?)
        .item(&CheckMenuItemBuilder::with_id("tog_openAtLogin", "اجرای خودکار همراه با ویندوز").checked(cfg.open_at_login).build(app)?)
        .item(&PredefinedMenuItem::separator(app)?)
        .item(&MenuItemBuilder::with_id("tog_paused", pause_label).build(app)?)
        .item(&MenuItemBuilder::with_id("cmd_center", "آوردن به مرکز صفحه").build(app)?)
        .item(&PredefinedMenuItem::separator(app)?)
        .item(&MenuItemBuilder::with_id("app_quit", "خروج").build(app)?)
        .build()
}

fn send_cmd(app: &AppHandle, cmd_type: &str, value: Value) {
    let _ = app.emit_to("overlay", "cat-command", CommandPayload { cmd_type, value });
}

fn refresh_tray_menu(app: &AppHandle) {
    let state = app.state::<AppState>();
    let cfg = state.config.lock().unwrap().clone();
    let st = state.status.lock().unwrap().clone();
    let tray_opt = state.tray.lock().unwrap().clone();
    if let Some(tray) = tray_opt {
        if let Ok(menu) = build_persian_menu(app, &cfg, &st) {
            let _ = tray.set_menu(Some(menu));
        }
        let tip = format!(
            "بریتیش شورت‌هیر • {} ({})\nانرژی: {}% | سیری: {}% | صمیمیت: {}%",
            state_label_fa(&st.state),
            st.phase_label,
            st.energy.round() as i32,
            st.hunger.round() as i32,
            st.bond.round() as i32
        );
        let _ = tray.set_tooltip(Some(tip));
    }
}

fn update_config_patch(app: &AppHandle, patch: Map<String, Value>) {
    let state = app.state::<AppState>();
    let (cfg, prev_login, prev_top) = {
        let mut guard = state.config.lock().unwrap();
        let prev_login = guard.open_at_login;
        let prev_top = guard.always_on_top;
        guard.apply_json_patch(&patch);
        save_config_atomic(&guard);
        (guard.clone(), prev_login, prev_top)
    };

    set_tracker_scale(cfg.scale);
    if cfg.open_at_login != prev_login {
        apply_login_item(cfg.open_at_login);
    }
    if cfg.always_on_top != prev_top {
        let hwnd = state.overlay_hwnd.load(Ordering::Relaxed);
        let ignore = *state.last_ignore.lock().unwrap();
        apply_overlay_win32_styles(hwnd, ignore, cfg.always_on_top);
    }
    if let Ok(val) = serde_json::to_value(&cfg) {
        send_cmd(app, "setConfig", val.clone());
        let _ = app.emit_to("settings", "settings-config", val);
    }
    refresh_tray_menu(app);
}

fn sync_escape_shortcut(app: &AppHandle, active: bool) {
    let state = app.state::<AppState>();
    let mut reg = state.escape_registered.lock().unwrap();
    if active && !*reg {
        let app_clone = app.clone();
        let res = app.global_shortcut().on_shortcut(STOP_TOYS_SHORTCUT, move |_a, _s, ev| {
            if ev.state == ShortcutState::Pressed {
                send_cmd(&app_clone, "stopToys", Value::Null);
                sync_escape_shortcut(&app_clone, false);
            }
        });
        if res.is_ok() {
            *reg = true;
        }
    } else if !active && *reg {
        let _ = app.global_shortcut().unregister(STOP_TOYS_SHORTCUT);
        *reg = false;
    }
}

fn open_settings_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("settings") {
        let _ = win.show();
        let _ = win.set_focus();
        return;
    }
    let _ = WebviewWindowBuilder::new(app, "settings", WebviewUrl::App("src/settings.html".into()))
        .title("تنظیمات گربه بریتیش شورت‌هیر")
        .inner_size(452.0, 765.0)
        .resizable(false)
        .maximizable(false)
        .minimizable(true)
        .center()
        .build();
}

fn handle_menu_event(app: &AppHandle, id: &str) {
    if let Some(st) = id.strip_prefix("act_") {
        send_cmd(app, "setState", Value::String(st.to_string()));
        return;
    }
    match id {
        "cmd_feed" => send_cmd(app, "feed", Value::Null),
        "cmd_toggleLaser" => send_cmd(app, "toggleLaser", Value::Null),
        "cmd_toggleBall" => send_cmd(app, "toggleBall", Value::Null),
        "cmd_zoomies" => send_cmd(app, "zoomies", Value::Null),
        "cmd_jumpWindow" => send_cmd(app, "jumpWindow", Value::Null),
        "cmd_peekClose" => send_cmd(app, "peekClose", Value::Null),
        "cmd_vibePlea" => send_cmd(app, "vibePlea", Value::Null),
        "cmd_center" => send_cmd(app, "center", Value::Null),
        "open_settings" => open_settings_window(app),
        "size_072" | "size_100" | "size_132" | "size_168" => {
            let scale = match id {
                "size_072" => 0.72,
                "size_100" => 1.0,
                "size_132" => 1.32,
                _ => 1.68,
            };
            let mut m = Map::new();
            m.insert("scale".into(), Value::from(scale));
            update_config_patch(app, m);
        }
        "tog_autonomous" | "tog_vibeReminder" | "tog_perchOnWindows" | "tog_uiAwareness"
        | "tog_followCursor" | "tog_alwaysOnTop" | "tog_soundEnabled" | "tog_openAtLogin"
        | "tog_paused" => {
            let state = app.state::<AppState>();
            let cfg = state.config.lock().unwrap().clone();
            let (key, val) = match id {
                "tog_autonomous" => ("autonomous", !cfg.autonomous),
                "tog_vibeReminder" => ("vibeReminder", !cfg.vibe_reminder),
                "tog_perchOnWindows" => ("perchOnWindows", !cfg.perch_on_windows),
                "tog_uiAwareness" => ("uiAwareness", !cfg.ui_awareness),
                "tog_followCursor" => ("followCursor", !cfg.follow_cursor),
                "tog_alwaysOnTop" => ("alwaysOnTop", !cfg.always_on_top),
                "tog_soundEnabled" => ("soundEnabled", !cfg.sound_enabled),
                "tog_openAtLogin" => ("openAtLogin", !cfg.open_at_login),
                _ => ("paused", !cfg.paused),
            };
            let mut m = Map::new();
            m.insert(key.into(), Value::Bool(val));
            update_config_patch(app, m);
        }
        "app_quit" => {
            if let Some(t) = app.state::<AppState>().tracker.lock().unwrap().take() {
                t.stop();
            }
            if let Some(u) = app.state::<AppState>().ui_auto.lock().unwrap().take() {
                u.stop();
            }
            let _ = app.global_shortcut().unregister_all();
            app.exit(0);
        }
        _ => {}
    }
}

#[tauri::command]
fn get_display_info(state: State<'_, AppState>) -> DisplayInfoPayload {
    let hwnd = state.overlay_hwnd.load(Ordering::Relaxed);
    let layout = query_display_layout(if hwnd != 0 { Some(hwnd) } else { None });
    let cfg = state.config.lock().unwrap().clone();
    DisplayInfoPayload {
        bounds: layout.bounds,
        work_area: layout.work_area,
        scale_factor: layout.scale_factor,
        taskbar_top: layout.taskbar_top,
        work_left: layout.work_left,
        work_right: layout.work_right,
        work_top: layout.work_top,
        monitors: layout.monitors,
        config: cfg,
    }
}

#[tauri::command]
fn settings_get_state(state: State<'_, AppState>) -> SettingsStatePayload {
    SettingsStatePayload {
        config: state.config.lock().unwrap().clone(),
        status: state.status.lock().unwrap().clone(),
    }
}

#[tauri::command]
fn settings_update_config(app: AppHandle, patch: Map<String, Value>) {
    update_config_patch(&app, patch);
}

#[tauri::command]
fn settings_action(app: AppHandle, action: String) {
    match action.as_str() {
        "feed" => send_cmd(&app, "feed", Value::Null),
        "laser" => send_cmd(&app, "toggleLaser", Value::Null),
        "yarnBall" => send_cmd(&app, "toggleBall", Value::Null),
        "zoomies" => send_cmd(&app, "zoomies", Value::Null),
        "jumpWindow" => send_cmd(&app, "jumpWindow", Value::Null),
        "peekClose" => send_cmd(&app, "peekClose", Value::Null),
        "vibePlea" => send_cmd(&app, "vibePlea", Value::Null),
        "togglePause" | "pauseToggle" => {
            let paused = app.state::<AppState>().config.lock().unwrap().paused;
            let mut m = Map::new();
            m.insert("paused".into(), Value::Bool(!paused));
            update_config_patch(&app, m);
        }
        "resetDefaults" => {
            let def = CatConfig::default();
            if let Ok(Value::Object(map)) = serde_json::to_value(&def) {
                update_config_patch(&app, map);
            }
        }
        "center" => send_cmd(&app, "center", Value::Null),
        _ => {}
    }
}

#[tauri::command]
fn set_ignore_mouse(state: State<'_, AppState>, ignore: bool) {
    let mut last = state.last_ignore.lock().unwrap();
    if *last == ignore {
        return;
    }
    *last = ignore;
    let hwnd = state.overlay_hwnd.load(Ordering::Relaxed);
    let top = state.config.lock().unwrap().always_on_top;
    apply_overlay_win32_styles(hwnd, ignore, top);
}

#[tauri::command]
fn open_context_menu(app: AppHandle, window: WebviewWindow) {
    let state = app.state::<AppState>();
    let cfg = state.config.lock().unwrap().clone();
    let st = state.status.lock().unwrap().clone();
    if let Ok(menu) = build_persian_menu(&app, &cfg, &st) {
        let _ = window.popup_menu(&menu);
    }
}

#[tauri::command]
fn cat_state_changed(app: AppHandle, state: String) {
    {
        let st_state = app.state::<AppState>();
        let mut st = st_state.status.lock().unwrap();
        st.state = state;
    }
    refresh_tray_menu(&app);
}

#[tauri::command]
fn set_toys_active(app: AppHandle, active: bool) {
    sync_escape_shortcut(&app, active);
}

#[tauri::command]
fn cat_status_update(app: AppHandle, status: CatStatus) {
    let state = app.state::<AppState>();
    let mut save_needed = false;
    {
        let mut st = state.status.lock().unwrap();
        *st = status.clone();
    }
    {
        let mut cfg = state.config.lock().unwrap();
        let mut last_t = state.last_bond_saved.lock().unwrap();
        let bond_round = status.bond.round().clamp(10.0, 100.0) as u32;
        if bond_round.abs_diff(cfg.bond) >= 2 && last_t.elapsed() > Duration::from_secs(15) {
            cfg.bond = bond_round;
            save_config_atomic(&cfg);
            *last_t = Instant::now();
            save_needed = true;
        }
    }
    let _ = app.emit_to("settings", "settings-status", &status);
    if save_needed {
        refresh_tray_menu(&app);
    } else {
        let tray_opt = state.tray.lock().unwrap().clone();
        if let Some(tray) = tray_opt {
            let tip = format!(
                "بریتیش شورت‌هیر • {} ({})\nانرژی: {}% | سیری: {}% | صمیمیت: {}%",
                state_label_fa(&status.state),
                status.phase_label,
                status.energy.round() as i32,
                status.hunger.round() as i32,
                status.bond.round() as i32
            );
            let _ = tray.set_tooltip(Some(tip));
        }
    }
}

fn main() {
    let initial_cfg = load_config();
    set_tracker_scale(initial_cfg.scale);

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            open_settings_window(app);
        }))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(AppState {
            config: Mutex::new(initial_cfg.clone()),
            status: Mutex::new(CatStatus::default()),
            last_ignore: Mutex::new(true),
            escape_registered: Mutex::new(false),
            last_bond_saved: Mutex::new(Instant::now()),
            tray: Mutex::new(None),
            overlay_hwnd: Arc::new(AtomicIsize::new(0)),
            tracker: Mutex::new(None),
            ui_auto: Mutex::new(None),
        })
        .invoke_handler(tauri::generate_handler![
            get_display_info,
            settings_get_state,
            settings_update_config,
            settings_action,
            set_ignore_mouse,
            open_context_menu,
            cat_state_changed,
            set_toys_active,
            cat_status_update,
        ])
        .setup(move |app| {
            let app_handle = app.handle().clone();
            let layout = query_display_layout(None);

            // Create unified multi-monitor transparent overlay window
            let overlay = WebviewWindowBuilder::new(
                app,
                "overlay",
                WebviewUrl::App("src/index.html".into()),
            )
            .title("British Shorthair Desktop Cat")
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .skip_taskbar(true)
            .always_on_top(initial_cfg.always_on_top)
            .resizable(false)
            .focusable(false)
            .focused(false)
            .build()?;

            let _ = overlay.set_position(PhysicalPosition::new(
                layout.phys_bounds.x,
                layout.phys_bounds.y,
            ));
            let _ = overlay.set_size(PhysicalSize::new(
                layout.phys_bounds.width.max(320) as u32,
                layout.phys_bounds.height.max(240) as u32,
            ));

            if let Ok(hwnd) = overlay.hwnd() {
                let raw = hwnd.0 as isize;
                app.state::<AppState>().overlay_hwnd.store(raw, Ordering::Relaxed);
                set_overlay_hwnd(raw);
                apply_overlay_win32_styles(raw, true, initial_cfg.always_on_top);
            }

            // Keep overlay on top reliably if alwaysOnTop is enabled
            let app_top = app_handle.clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(Duration::from_secs(5));
                let state = app_top.state::<AppState>();
                let top = state.config.lock().unwrap().always_on_top;
                let ignore = *state.last_ignore.lock().unwrap();
                let hwnd = state.overlay_hwnd.load(Ordering::Relaxed);
                if top && hwnd != 0 {
                    apply_overlay_win32_styles(hwnd, ignore, true);
                }
            });

            // Build native System Tray with Persian menu
            let st_snapshot = app.state::<AppState>().status.lock().unwrap().clone();
            let menu = build_persian_menu(&app_handle, &initial_cfg, &st_snapshot)?;
            let tray_icon_img = Image::from_bytes(include_bytes!("../icons/icon.png"))?;
            let tray = TrayIconBuilder::new()
                .icon(tray_icon_img)
                .menu(&menu)
                .tooltip("گربه بریتیش شورت‌هیر دسکتاپ")
                .show_menu_on_left_click(false)
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::DoubleClick {
                        button: MouseButton::Left,
                        ..
                    } = event
                    {
                        open_settings_window(tray.app_handle());
                    } else if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        // Keep left-click lightweight; double-click opens settings
                    }
                })
                .build(app)?;
            *app.state::<AppState>().tray.lock().unwrap() = Some(tray);

            // Global menu event listener for overlay right-click popup_menu too
            let app_menu = app_handle.clone();
            app.on_menu_event(move |_app, ev| {
                handle_menu_event(&app_menu, ev.id().as_ref());
            });

            // Start native WinEventHook + Cursor tracker (zero PowerShell!)
            let own_pid = std::process::id();
            let app_w = app_handle.clone();
            let app_c = app_handle.clone();
            let handle = start_tracker(
                own_pid,
                move |ledges, ai| {
                    let _ = app_w.emit_to("overlay", "window-ledges", ledges);
                    let _ = app_w.emit_to("overlay", "ai-app-status", ai);
                },
                move |pt| {
                    let _ = app_c.emit_to("overlay", "cursor-move", pt);
                },
            );
            *app.state::<AppState>().tracker.lock().unwrap() = Some(handle);

            // Start non-blocking Windows UI Automation scanner thread (close/min/max, tabs, taskbar icons!)
            let app_ui = app_handle.clone();
            let ov_arc = Arc::clone(&app.state::<AppState>().overlay_hwnd);
            let ui_handle = start_ui_automation(own_pid, ov_arc, move |targets| {
                let _ = app_ui.emit_to("overlay", "ui-targets", targets);
            });
            *app.state::<AppState>().ui_auto.lock().unwrap() = Some(ui_handle);

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            // Keep app running in tray if Settings window closes!
            if let tauri::RunEvent::ExitRequested { api, code, .. } = event {
                if code.is_none() && app.get_webview_window("overlay").is_some() {
                    api.prevent_exit();
                }
            }
        });
}
