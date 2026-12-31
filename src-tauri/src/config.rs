use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::fs;
use std::path::PathBuf;

const RUN_REG_PATH: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const RUN_VALUE_NAME: &str = "BritishShorthairDesktopCat";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatConfig {
    pub scale: f64,
    pub volume: u32,
    pub sassiness: u32,
    pub vibe_interval_sec: u32,
    pub always_on_top: bool,
    pub sound_enabled: bool,
    pub paused: bool,
    pub autonomous: bool,
    pub follow_cursor: bool,
    pub perch_on_windows: bool,
    pub ui_awareness: bool,
    pub vibe_reminder: bool,
    pub open_at_login: bool,
    pub bond: u32,
}

impl Default for CatConfig {
    fn default() -> Self {
        Self {
            scale: 1.0,
            volume: 85,
            sassiness: 50,
            vibe_interval_sec: 90,
            always_on_top: true,
            sound_enabled: true,
            paused: false,
            autonomous: true,
            follow_cursor: true,
            perch_on_windows: true,
            ui_awareness: true,
            vibe_reminder: true,
            open_at_login: false,
            bond: 55,
        }
    }
}

impl CatConfig {
    pub fn apply_json_patch(&mut self, patch: &Map<String, Value>) {
        if let Some(v) = patch.get("scale").and_then(Value::as_f64).filter(|n| n.is_finite()) {
            self.scale = (v.clamp(0.6, 1.75) * 100.0).round() / 100.0;
        }
        if let Some(v) = patch.get("volume").and_then(Value::as_f64).filter(|n| n.is_finite()) {
            self.volume = v.clamp(0.0, 100.0).round() as u32;
        }
        if let Some(v) = patch.get("sassiness").and_then(Value::as_f64).filter(|n| n.is_finite()) {
            self.sassiness = v.clamp(0.0, 100.0).round() as u32;
        }
        if let Some(v) = patch.get("vibeIntervalSec").and_then(Value::as_f64).filter(|n| n.is_finite()) {
            self.vibe_interval_sec = v.clamp(30.0, 240.0).round() as u32;
        }
        if let Some(v) = patch.get("bond").and_then(Value::as_f64).filter(|n| n.is_finite()) {
            self.bond = v.clamp(10.0, 100.0).round() as u32;
        }
        if let Some(v) = patch.get("alwaysOnTop").and_then(Value::as_bool) {
            self.always_on_top = v;
        }
        if let Some(v) = patch.get("soundEnabled").and_then(Value::as_bool) {
            self.sound_enabled = v;
        }
        if let Some(v) = patch.get("paused").and_then(Value::as_bool) {
            self.paused = v;
        }
        if let Some(v) = patch.get("autonomous").and_then(Value::as_bool) {
            self.autonomous = v;
        }
        if let Some(v) = patch.get("followCursor").and_then(Value::as_bool) {
            self.follow_cursor = v;
        }
        if let Some(v) = patch.get("perchOnWindows").and_then(Value::as_bool) {
            self.perch_on_windows = v;
        }
        if let Some(v) = patch.get("uiAwareness").and_then(Value::as_bool) {
            self.ui_awareness = v;
        }
        if let Some(v) = patch.get("vibeReminder").and_then(Value::as_bool) {
            self.vibe_reminder = v;
        }
        if let Some(v) = patch.get("openAtLogin").and_then(Value::as_bool) {
            self.open_at_login = v;
        }
    }
}

pub fn config_path() -> PathBuf {
    let base = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    // Shares config file path with previous Electron version so user settings & bond carry over seamlessly!
    base.join("british-shorthair-desktop-cat").join("cat-config.json")
}

pub fn load_config() -> CatConfig {
    let mut cfg = CatConfig::default();
    let path = config_path();
    if let Ok(raw) = fs::read_to_string(&path) {
        if let Ok(Value::Object(map)) = serde_json::from_str::<Value>(&raw) {
            cfg.apply_json_patch(&map);
        }
    }
    cfg.open_at_login = read_login_item();
    cfg
}

pub fn save_config_atomic(cfg: &CatConfig) {
    let path = config_path();
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let tmp = path.with_extension("json.tmp");
    if let Ok(json) = serde_json::to_string_pretty(cfg) {
        if fs::write(&tmp, json).is_ok() {
            let _ = fs::rename(&tmp, &path);
        } else {
            let _ = fs::remove_file(&tmp);
        }
    }
}

fn to_wide_null(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

pub fn read_login_item() -> bool {
    use windows::core::PCWSTR;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER, KEY_READ,
    };
    unsafe {
        let sub = to_wide_null(RUN_REG_PATH);
        let val = to_wide_null(RUN_VALUE_NAME);
        let mut hkey = HKEY::default();
        if RegOpenKeyExW(HKEY_CURRENT_USER, PCWSTR(sub.as_ptr()), 0, KEY_READ, &mut hkey).is_err() {
            return false;
        }
        let mut len: u32 = 0;
        let exists = RegQueryValueExW(hkey, PCWSTR(val.as_ptr()), None, None, None, Some(&mut len))
            .is_ok()
            && len > 2;
        let _ = RegCloseKey(hkey);
        exists
    }
}

pub fn apply_login_item(enabled: bool) {
    use windows::core::PCWSTR;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegDeleteValueW, RegOpenKeyExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER,
        KEY_WRITE, REG_SZ,
    };
    unsafe {
        let sub = to_wide_null(RUN_REG_PATH);
        let val = to_wide_null(RUN_VALUE_NAME);
        let mut hkey = HKEY::default();
        if RegOpenKeyExW(HKEY_CURRENT_USER, PCWSTR(sub.as_ptr()), 0, KEY_WRITE, &mut hkey).is_err() {
            return;
        }
        if enabled {
            if let Ok(exe) = std::env::current_exe() {
                let cmd = format!("\"{}\"", exe.to_string_lossy());
                let wide = to_wide_null(&cmd);
                let bytes =
                    std::slice::from_raw_parts(wide.as_ptr() as *const u8, wide.len() * 2);
                let _ = RegSetValueExW(hkey, PCWSTR(val.as_ptr()), 0, REG_SZ, Some(bytes));
            }
        } else {
            let _ = RegDeleteValueW(hkey, PCWSTR(val.as_ptr()));
        }
        let _ = RegCloseKey(hkey);
    }
}
