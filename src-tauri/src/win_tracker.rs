// Native Windows UI Edge & Cursor Tracker (Zero PowerShell!)
// - Real-time SetWinEventHook (WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS)
// - Coalesced ~60 Hz emission during active window drags, ~0% CPU when idle
// - Per-window DWM extended bounds, cloaked filtering, and DWMWA_CAPTION_BUTTON_BOUNDS
// - True Z-order top-edge occlusion solver -> walkable visible segments [[l, r], ...]
// - Per-window exponentially smoothed drag velocity (vx, vy) in overlay DIP/s
// - Cached PID -> process image name AI-editor detection
// - Event-driven GetCursorPos thread (emits only when cursor actually moves!)

use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::ffi::OsString;
use std::os::windows::ffi::OsStringExt;
use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU32, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use windows::core::PWSTR;
use windows::Win32::Foundation::{BOOL, HWND, LPARAM, POINT, RECT};
use windows::Win32::Graphics::Dwm::{
    DwmGetWindowAttribute, DWMWA_CAPTION_BUTTON_BOUNDS, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS,
};
use windows::Win32::Graphics::Gdi::{
    EnumDisplayMonitors, GetMonitorInfoW, HDC, HMONITOR, MONITORINFOEXW,
};
use windows::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows::Win32::UI::Accessibility::{SetWinEventHook, UnhookWinEvent, HWINEVENTHOOK};
use windows::Win32::UI::HiDpi::{GetDpiForMonitor, GetDpiForWindow, MDT_EFFECTIVE_DPI};
use windows::Win32::UI::WindowsAndMessaging::{
    DispatchMessageW, EnumWindows, GetClassNameW, GetCursorPos, GetForegroundWindow, GetMessageW,
    GetWindowLongPtrW, GetWindowRect, GetWindowTextW, GetWindowThreadProcessId, IsIconic,
    IsWindowVisible, KillTimer, PostThreadMessageW, SetTimer, TranslateMessage,
    EVENT_OBJECT_DESTROY, EVENT_OBJECT_HIDE, EVENT_OBJECT_LOCATIONCHANGE, EVENT_OBJECT_NAMECHANGE,
    EVENT_OBJECT_SHOW, EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_MINIMIZEEND,
    EVENT_SYSTEM_MINIMIZESTART, EVENT_SYSTEM_MOVESIZEEND, EVENT_SYSTEM_MOVESIZESTART, GWL_EXSTYLE,
    MSG, OBJID_WINDOW, WINEVENT_OUTOFCONTEXT, WINEVENT_SKIPOWNPROCESS, WM_QUIT, WM_TIMER,
    WS_EX_TOOLWINDOW,
};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RectBox {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorInfo {
    pub id: usize,
    pub primary: bool,
    pub left: i32,
    pub right: i32,
    pub top: i32,
    pub taskbar_top: i32,
    pub scale_factor: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayLayout {
    pub bounds: RectBox,         // overlay DIP logical bounds
    pub phys_bounds: RectBox,    // physical desktop virtual screen bounds
    pub work_area: RectBox,      // primary work area in DIP
    pub scale_factor: f64,       // overlay window DPI scale factor
    pub taskbar_top: i32,
    pub work_left: i32,
    pub work_right: i32,
    pub work_top: i32,
    pub monitors: Vec<MonitorInfo>,
}

#[derive(Debug, Clone, Serialize)]
pub struct CaptionButtonRect {
    pub l: i32,
    pub t: i32,
    pub r: i32,
    pub b: i32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowLedge {
    pub id: String,
    pub l: i32,
    pub r: i32,
    pub t: i32,
    pub b: i32,
    pub z: usize,
    pub fg: bool,
    pub vx: i32,
    pub vy: i32,
    pub segments: Vec<[i32; 2]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub caption_buttons: Option<CaptionButtonRect>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AiAppStatus {
    pub app: Option<String>,
    pub fg: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct CursorPoint {
    pub x: i32,
    pub y: i32,
}

#[derive(Clone)]
struct RawMonitor {
    id: usize,
    primary: bool,
    rc_monitor: RECT,
    rc_work: RECT,
    scale: f64,
}

unsafe extern "system" fn enum_monitor_proc(
    hmon: HMONITOR,
    _hdc: HDC,
    _rect: *mut RECT,
    lparam: LPARAM,
) -> BOOL {
    let out = &mut *(lparam.0 as *mut Vec<RawMonitor>);
    let mut info = MONITORINFOEXW::default();
    info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
    if GetMonitorInfoW(hmon, &mut info.monitorInfo as *mut _ as *mut _).as_bool() {
        let mut dpi_x: u32 = 96;
        let mut dpi_y: u32 = 96;
        let _ = GetDpiForMonitor(hmon, MDT_EFFECTIVE_DPI, &mut dpi_x, &mut dpi_y);
        let scale = (dpi_x.max(96) as f64) / 96.0;
        let primary = (info.monitorInfo.dwFlags & 1) != 0;
        out.push(RawMonitor {
            id: hmon.0 as usize,
            primary,
            rc_monitor: info.monitorInfo.rcMonitor,
            rc_work: info.monitorInfo.rcWork,
            scale,
        });
    }
    BOOL(1)
}

pub fn query_display_layout(overlay_hwnd: Option<isize>) -> DisplayLayout {
    let mut raw: Vec<RawMonitor> = Vec::new();
    unsafe {
        let _ = EnumDisplayMonitors(
            HDC::default(),
            None,
            Some(enum_monitor_proc),
            LPARAM(&mut raw as *mut Vec<RawMonitor> as isize),
        );
    }
    if raw.is_empty() {
        raw.push(RawMonitor {
            id: 0,
            primary: true,
            rc_monitor: RECT { left: 0, top: 0, right: 1920, bottom: 1080 },
            rc_work: RECT { left: 0, top: 0, right: 1920, bottom: 1032 },
            scale: 1.0,
        });
    }

    let mut min_x = i32::MAX;
    let mut min_y = i32::MAX;
    let mut max_x = i32::MIN;
    let mut max_y = i32::MIN;
    for m in &raw {
        min_x = min_x.min(m.rc_monitor.left);
        min_y = min_y.min(m.rc_monitor.top);
        max_x = max_x.max(m.rc_monitor.right);
        max_y = max_y.max(m.rc_monitor.bottom);
    }

    let primary = raw.iter().find(|m| m.primary).unwrap_or(&raw[0]);
    let overlay_scale = overlay_hwnd
        .and_then(|h| {
            if h == 0 {
                return None;
            }
            let dpi = unsafe { GetDpiForWindow(HWND(h as *mut _)) };
            if dpi >= 72 { Some(dpi as f64 / 96.0) } else { None }
        })
        .unwrap_or(primary.scale);

    let to_dip_x = |px: i32| ((px - min_x) as f64 / overlay_scale).round() as i32;
    let to_dip_y = |py: i32| ((py - min_y) as f64 / overlay_scale).round() as i32;

    let monitors: Vec<MonitorInfo> = raw
        .iter()
        .map(|m| MonitorInfo {
            id: m.id,
            primary: m.primary,
            left: to_dip_x(m.rc_work.left),
            right: to_dip_x(m.rc_work.right),
            top: to_dip_y(m.rc_work.top),
            taskbar_top: to_dip_y(m.rc_work.bottom),
            scale_factor: m.scale,
        })
        .collect();

    let prim_mon = monitors.iter().find(|m| m.primary).unwrap_or(&monitors[0]).clone();
    let width_dip = ((max_x - min_x) as f64 / overlay_scale).round() as i32;
    let height_dip = ((max_y - min_y) as f64 / overlay_scale).round() as i32;

    DisplayLayout {
        bounds: RectBox {
            x: (min_x as f64 / overlay_scale).round() as i32,
            y: (min_y as f64 / overlay_scale).round() as i32,
            width: width_dip,
            height: height_dip,
        },
        phys_bounds: RectBox {
            x: min_x,
            y: min_y,
            width: max_x - min_x,
            height: max_y - min_y,
        },
        work_area: RectBox {
            x: prim_mon.left,
            y: prim_mon.top,
            width: prim_mon.right - prim_mon.left,
            height: prim_mon.taskbar_top - prim_mon.top,
        },
        scale_factor: overlay_scale,
        taskbar_top: prim_mon.taskbar_top,
        work_left: prim_mon.left,
        work_right: prim_mon.right,
        work_top: prim_mon.top,
        monitors,
    }
}

pub fn get_cursor_dip(layout: &DisplayLayout) -> Option<CursorPoint> {
    let mut pt = POINT::default();
    if unsafe { GetCursorPos(&mut pt) }.is_ok() {
        let sf = layout.scale_factor.max(0.5);
        return Some(CursorPoint {
            x: ((pt.x - layout.phys_bounds.x) as f64 / sf).round() as i32,
            y: ((pt.y - layout.phys_bounds.y) as f64 / sf).round() as i32,
        });
    }
    None
}

// ---------- Occlusion & Velocity ----------

#[derive(Clone, Copy)]
struct DipRect {
    l: i32,
    t: i32,
    r: i32,
    b: i32,
}

fn subtract_interval(mut segs: Vec<[i32; 2]>, cut_l: i32, cut_r: i32) -> Vec<[i32; 2]> {
    let mut next = Vec::with_capacity(segs.len() + 1);
    for [l, r] in segs.drain(..) {
        if cut_r <= l || cut_l >= r {
            next.push([l, r]);
        } else {
            if cut_l > l {
                next.push([l, cut_l]);
            }
            if cut_r < r {
                next.push([cut_r, r]);
            }
        }
    }
    next
}

fn visible_top_segments(rect: DipRect, occluders: &[DipRect]) -> Vec<[i32; 2]> {
    let mut segs = vec![[rect.l, rect.r]];
    for occ in occluders {
        // Occluder hides our top edge line if it spans across y = rect.t
        if occ.t <= rect.t + 6 && occ.b >= rect.t - 4 {
            segs = subtract_interval(segs, occ.l, occ.r);
            if segs.is_empty() {
                break;
            }
        }
    }
    segs.into_iter().filter(|[l, r]| *r - *l >= 52).collect()
}

struct PrevWin {
    l: i32,
    t: i32,
    vx: f64,
    vy: f64,
    at: Instant,
}

struct PidEntry {
    name: String,
    at: Instant,
}

const SKIP_CLASSES: &[&str] = &[
    "Progman",
    "WorkerW",
    "Shell_TrayWnd",
    "Shell_SecondaryTrayWnd",
    "Windows.UI.Core.CoreWindow",
    "NotifyIconOverflowWindow",
    "MultitaskingViewFrame",
    "ForegroundStaging",
    "Windows.UI.Input.InputSite.WindowClass",
    "XamlExplorerHostIslandWindow",
];

const AI_PROCS: &[&str] = &[
    "antigravity",
    "claude",
    "codex",
    "cursor",
    "windsurf",
    "code",
    "code - insiders",
    "zed",
    "trae",
    "kiro",
    "opencode",
    "aider",
];

const AI_TITLE_KEYWORDS: &[&str] = &[
    "antigravity",
    "claude code",
    "claude",
    "codex",
    "cursor",
    "windsurf",
    "visual studio code",
    "copilot",
    "opencode",
    "aider",
    "trae",
    "kiro",
    "chatgpt",
];

fn match_ai_app(proc_name: &str, title: &str) -> Option<String> {
    let pn = proc_name.to_lowercase();
    if AI_PROCS.contains(&pn.as_str()) {
        return Some(pn);
    }
    let tl = title.to_lowercase();
    for kw in AI_TITLE_KEYWORDS {
        if tl.contains(kw) {
            return Some((*kw).to_string());
        }
    }
    None
}

fn read_process_name(pid: u32, cache: &mut HashMap<u32, PidEntry>) -> String {
    let now = Instant::now();
    if let Some(entry) = cache.get(&pid) {
        if now.duration_since(entry.at) < Duration::from_secs(15) {
            return entry.name.clone();
        }
    }
    let mut name = String::new();
    unsafe {
        if let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) {
            let mut buf = [0u16; 512];
            let mut len = buf.len() as u32;
            if QueryFullProcessImageNameW(
                handle,
                PROCESS_NAME_WIN32,
                PWSTR(buf.as_mut_ptr()),
                &mut len,
            )
            .is_ok()
                && len > 0
            {
                let os = OsString::from_wide(&buf[..len as usize]);
                if let Some(stem) = std::path::Path::new(&os).file_stem() {
                    name = stem.to_string_lossy().to_string();
                }
            }
            let _ = windows::Win32::Foundation::CloseHandle(handle);
        }
    }
    if cache.len() > 256 {
        cache.clear();
    }
    cache.insert(pid, PidEntry { name: name.clone(), at: now });
    name
}

struct EnumCtx<'a> {
    exclude_pid: u32,
    fg: HWND,
    layout: &'a DisplayLayout,
    scale_setting: f64,
    prev_wins: &'a mut HashMap<isize, PrevWin>,
    pid_cache: &'a mut HashMap<u32, PidEntry>,
    occluders: Vec<DipRect>,
    seen_ids: HashSet<isize>,
    ledges: Vec<WindowLedge>,
    z_order: usize,
    ai_app: Option<String>,
    ai_fg: bool,
    now: Instant,
}

unsafe extern "system" fn enum_windows_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
    let ctx = &mut *(lparam.0 as *mut EnumCtx<'_>);
    if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
        return BOOL(1);
    }

    let mut pid: u32 = 0;
    GetWindowThreadProcessId(hwnd, Some(&mut pid));
    if ctx.exclude_pid != 0 && pid == ctx.exclude_pid {
        return BOOL(1);
    }

    let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
    if (ex_style & (WS_EX_TOOLWINDOW.0 as isize)) != 0 {
        return BOOL(1);
    }

    let mut cloaked: i32 = 0;
    let _ = DwmGetWindowAttribute(
        hwnd,
        DWMWA_CLOAKED,
        &mut cloaked as *mut _ as *mut _,
        std::mem::size_of::<i32>() as u32,
    );
    if cloaked != 0 {
        return BOOL(1);
    }

    let mut cls_buf = [0u16; 128];
    let cls_len = GetClassNameW(hwnd, &mut cls_buf);
    if cls_len > 0 {
        let cls = String::from_utf16_lossy(&cls_buf[..cls_len as usize]);
        if SKIP_CLASSES.contains(&cls.as_str()) {
            return BOOL(1);
        }
    }

    let mut title_buf = [0u16; 256];
    let title_len = GetWindowTextW(hwnd, &mut title_buf);
    let title = if title_len > 0 {
        String::from_utf16_lossy(&title_buf[..title_len as usize])
    } else {
        String::new()
    };

    let proc_name = read_process_name(pid, ctx.pid_cache);
    let is_fg = hwnd == ctx.fg;
    if let Some(matched) = match_ai_app(&proc_name, &title) {
        if is_fg {
            ctx.ai_app = Some(matched);
            ctx.ai_fg = true;
        } else if ctx.ai_app.is_none() {
            ctx.ai_app = Some(matched);
        }
    }

    let mut r = RECT::default();
    let hr = DwmGetWindowAttribute(
        hwnd,
        DWMWA_EXTENDED_FRAME_BOUNDS,
        &mut r as *mut _ as *mut _,
        std::mem::size_of::<RECT>() as u32,
    );
    if hr.is_err() && GetWindowRect(hwnd, &mut r).is_err() {
        return BOOL(1);
    }

    let sf = ctx.layout.scale_factor.max(0.5);
    let raw_l = ((r.left - ctx.layout.phys_bounds.x) as f64 / sf).round() as i32;
    let raw_r = ((r.right - ctx.layout.phys_bounds.x) as f64 / sf).round() as i32;
    let t = ((r.top - ctx.layout.phys_bounds.y) as f64 / sf).round() as i32;
    let b = ((r.bottom - ctx.layout.phys_bounds.y) as f64 / sf).round() as i32;
    let l = raw_l.max(0);
    let rr = raw_r.min(ctx.layout.bounds.width);

    if rr - l < 180 || b - t < 90 {
        return BOOL(1);
    }

    let dip_rect = DipRect { l, t, r: rr, b };
    // Compute visible unoccluded spans of this window's top edge BEFORE adding it to occluders!
    let segments = visible_top_segments(dip_rect, &ctx.occluders);
    // Any visible window still occludes windows behind it even if its own top edge is hidden/too high
    ctx.occluders.push(dip_rect);

    let key = hwnd.0 as isize;
    ctx.seen_ids.insert(key);
    let (vx, vy) = if let Some(prev) = ctx.prev_wins.get_mut(&key) {
        let dt = ctx.now.duration_since(prev.at).as_secs_f64();
        if dt >= 0.005 && dt <= 0.22 {
            let inst_vx = (l - prev.l) as f64 / dt;
            let inst_vy = (t - prev.t) as f64 / dt;
            prev.vx = prev.vx * 0.35 + inst_vx * 0.65;
            prev.vy = prev.vy * 0.35 + inst_vy * 0.65;
        } else {
            prev.vx = 0.0;
            prev.vy = 0.0;
        }
        prev.l = l;
        prev.t = t;
        prev.at = ctx.now;
        (prev.vx, prev.vy)
    } else {
        ctx.prev_wins.insert(key, PrevWin { l, t, vx: 0.0, vy: 0.0, at: ctx.now });
        (0.0, 0.0)
    };

    if rr - l < 240 || b - t < 110 || segments.is_empty() {
        return BOOL(1);
    }

    let cx = (l + rr) / 2;
    let cy = (t + b) / 2;
    let mon = ctx
        .layout
        .monitors
        .iter()
        .find(|m| cx >= m.left && cx <= m.right && cy >= m.top && cy <= m.taskbar_top)
        .or_else(|| ctx.layout.monitors.iter().find(|m| cx >= m.left && cx <= m.right))
        .unwrap_or(&ctx.layout.monitors[0]);

    let min_top_y = (165.0 * ctx.scale_setting).round() as i32;
    if t < mon.top + min_top_y || t > mon.taskbar_top - (75.0 * ctx.scale_setting).round() as i32 {
        return BOOL(1);
    }

    // Read real DWM caption button bounds (Minimize / Maximize / Close) relative to window!
    let mut cb_raw = RECT::default();
    let caption_buttons = if DwmGetWindowAttribute(
        hwnd,
        DWMWA_CAPTION_BUTTON_BOUNDS,
        &mut cb_raw as *mut _ as *mut _,
        std::mem::size_of::<RECT>() as u32,
    )
    .is_ok()
        && cb_raw.right > cb_raw.left
        && cb_raw.bottom > cb_raw.top
    {
        let cb_l = raw_l + ((cb_raw.left as f64) / sf).round() as i32;
        let cb_r = raw_l + ((cb_raw.right as f64) / sf).round() as i32;
        let cb_t = t + ((cb_raw.top as f64) / sf).round() as i32;
        let cb_b = t + ((cb_raw.bottom as f64) / sf).round() as i32;
        if cb_r > l && cb_l < rr {
            Some(CaptionButtonRect {
                l: cb_l.max(l),
                t: cb_t.max(t),
                r: cb_r.min(rr),
                b: cb_b.min(b),
            })
        } else {
            None
        }
    } else {
        None
    };

    ctx.ledges.push(WindowLedge {
        id: key.to_string(),
        l,
        r: rr,
        t,
        b,
        z: ctx.z_order,
        fg: is_fg,
        vx: vx.round() as i32,
        vy: vy.round() as i32,
        segments,
        caption_buttons,
    });
    ctx.z_order += 1;
    BOOL(1)
}

// ---------- Hook Thread State ----------

static DIRTY_FLAG: AtomicBool = AtomicBool::new(true);
static HOOK_THREAD_ID: AtomicU32 = AtomicU32::new(0);
static OVERLAY_HWND_ATOMIC: AtomicIsize = AtomicIsize::new(0);
static CAT_SCALE_BITS: AtomicU32 = AtomicU32::new(0); // f32 bits

pub fn set_overlay_hwnd(hwnd: isize) {
    OVERLAY_HWND_ATOMIC.store(hwnd, Ordering::Relaxed);
}

pub fn set_tracker_scale(scale: f64) {
    CAT_SCALE_BITS.store((scale as f32).to_bits(), Ordering::Relaxed);
}

fn current_tracker_scale() -> f64 {
    let bits = CAT_SCALE_BITS.load(Ordering::Relaxed);
    let f = f32::from_bits(bits);
    if f.is_finite() && f >= 0.5 && f <= 2.0 { f as f64 } else { 1.0 }
}

unsafe extern "system" fn win_event_proc(
    _hook: HWINEVENTHOOK,
    event: u32,
    _hwnd: HWND,
    id_object: i32,
    id_child: i32,
    _event_thread: u32,
    _event_time: u32,
) {
    if matches!(
        event,
        EVENT_OBJECT_LOCATIONCHANGE
            | EVENT_OBJECT_NAMECHANGE
            | EVENT_OBJECT_SHOW
            | EVENT_OBJECT_HIDE
            | EVENT_OBJECT_DESTROY
    ) && (id_object != OBJID_WINDOW.0 || id_child != 0)
    {
        return;
    }
    DIRTY_FLAG.store(true, Ordering::Release);
}

pub struct TrackerHandle {
    stop_flag: Arc<AtomicBool>,
}

impl TrackerHandle {
    pub fn stop(&self) {
        self.stop_flag.store(true, Ordering::Relaxed);
        let tid = HOOK_THREAD_ID.load(Ordering::Relaxed);
        if tid != 0 {
            unsafe {
                let _ = PostThreadMessageW(
                    tid,
                    WM_QUIT,
                    windows::Win32::Foundation::WPARAM(0),
                    LPARAM(0),
                );
            }
        }
    }
}

pub fn start_tracker<FL, FC>(
    exclude_pid: u32,
    on_windows: FL,
    on_cursor: FC,
) -> TrackerHandle
where
    FL: Fn(Vec<WindowLedge>, AiAppStatus) + Send + Sync + 'static,
    FC: Fn(CursorPoint) + Send + Sync + 'static,
{
    let stop_flag = Arc::new(AtomicBool::new(false));
    let on_windows = Arc::new(on_windows);
    let on_cursor = Arc::new(on_cursor);
    let layout_cache: Arc<Mutex<DisplayLayout>> = Arc::new(Mutex::new(query_display_layout(None)));
    static LAST_DISPLAY_CHECK: OnceLock<Mutex<Instant>> = OnceLock::new();
    let _ = LAST_DISPLAY_CHECK.set(Mutex::new(Instant::now()));

    // 1) WinEventHook thread: 16ms timer coalesces drags to ~60Hz, zero full scans when idle!
    {
        let on_windows = Arc::clone(&on_windows);
        let layout_cache = Arc::clone(&layout_cache);
        let stop_flag = Arc::clone(&stop_flag);
        std::thread::Builder::new()
            .name("win-edge-hook".into())
            .spawn(move || unsafe {
                let tid = windows::Win32::System::Threading::GetCurrentThreadId();
                HOOK_THREAD_ID.store(tid, Ordering::Relaxed);

                let flags = WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS;
                let hooks = [
                    SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, None, Some(win_event_proc), 0, 0, flags),
                    SetWinEventHook(EVENT_SYSTEM_MOVESIZESTART, EVENT_SYSTEM_MOVESIZEEND, None, Some(win_event_proc), 0, 0, flags),
                    SetWinEventHook(EVENT_SYSTEM_MINIMIZESTART, EVENT_SYSTEM_MINIMIZEEND, None, Some(win_event_proc), 0, 0, flags),
                    SetWinEventHook(EVENT_OBJECT_DESTROY, EVENT_OBJECT_HIDE, None, Some(win_event_proc), 0, 0, flags),
                    SetWinEventHook(EVENT_OBJECT_LOCATIONCHANGE, EVENT_OBJECT_NAMECHANGE, None, Some(win_event_proc), 0, 0, flags),
                ];

                let timer_id = SetTimer(HWND::default(), 1, 16, None);
                let mut prev_wins: HashMap<isize, PrevWin> = HashMap::new();
                let mut pid_cache: HashMap<u32, PidEntry> = HashMap::new();
                let mut last_emit = Instant::now() - Duration::from_secs(10);
                let mut last_json = String::new();
                let mut msg = MSG::default();

                // Immediate first scan
                DIRTY_FLAG.store(true, Ordering::Release);

                while !stop_flag.load(Ordering::Relaxed) {
                    let res = GetMessageW(&mut msg, HWND::default(), 0, 0);
                    if res.0 <= 0 {
                        break;
                    }
                    if msg.message == WM_TIMER {
                        let dirty = DIRTY_FLAG.swap(false, Ordering::AcqRel);
                        let stale_heartbeat = last_emit.elapsed() >= Duration::from_millis(1800);
                        if !dirty && !stale_heartbeat {
                            continue;
                        }
                        if let Ok(mut lc) = layout_cache.lock() {
                            if let Some(m) = LAST_DISPLAY_CHECK.get() {
                                if let Ok(mut last_t) = m.lock() {
                                    if last_t.elapsed() > Duration::from_secs(2) {
                                        let h = OVERLAY_HWND_ATOMIC.load(Ordering::Relaxed);
                                        *lc = query_display_layout(if h != 0 { Some(h) } else { None });
                                        *last_t = Instant::now();
                                    }
                                }
                            }
                            let layout = lc.clone();
                            drop(lc);

                            let now = Instant::now();
                            let fg = GetForegroundWindow();
                            let mut ctx = EnumCtx {
                                exclude_pid,
                                fg,
                                layout: &layout,
                                scale_setting: current_tracker_scale(),
                                prev_wins: &mut prev_wins,
                                pid_cache: &mut pid_cache,
                                occluders: Vec::new(),
                                seen_ids: HashSet::new(),
                                ledges: Vec::new(),
                                z_order: 0,
                                ai_app: None,
                                ai_fg: false,
                                now,
                            };
                            let _ = EnumWindows(
                                Some(enum_windows_proc),
                                LPARAM(&mut ctx as *mut EnumCtx<'_> as isize),
                            );
                            ctx.prev_wins.retain(|k, _| ctx.seen_ids.contains(k));

                            // Skip identical idle heartbeat emits to keep IPC quiet
                            if let Ok(sig) = serde_json::to_string(&(&ctx.ledges, &ctx.ai_app, ctx.ai_fg)) {
                                if dirty || sig != last_json {
                                    last_json = sig;
                                    last_emit = now;
                                    on_windows(
                                        ctx.ledges,
                                        AiAppStatus { app: ctx.ai_app, fg: ctx.ai_fg },
                                    );
                                } else {
                                    last_emit = now;
                                }
                            }
                        }
                        continue;
                    }
                    let _ = TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }

                if timer_id != 0 {
                    let _ = KillTimer(HWND::default(), timer_id);
                }
                for hook in hooks {
                    if !hook.is_invalid() {
                        let _ = UnhookWinEvent(hook);
                    }
                }
            })
            .ok();
    }

    // 2) Lightweight cursor thread (~60Hz, emits ONLY when cursor actually moves!)
    {
        let stop_flag = Arc::clone(&stop_flag);
        let layout_cache = Arc::clone(&layout_cache);
        std::thread::Builder::new()
            .name("win-cursor-poller".into())
            .spawn(move || {
                let mut last = CursorPoint { x: i32::MIN, y: i32::MIN };
                while !stop_flag.load(Ordering::Relaxed) {
                    if let Ok(lc) = layout_cache.lock() {
                        if let Some(pt) = get_cursor_dip(&lc) {
                            if pt.x != last.x || pt.y != last.y {
                                last = pt.clone();
                                drop(lc);
                                on_cursor(pt);
                            }
                        }
                    }
                    std::thread::sleep(Duration::from_millis(16));
                }
            })
            .ok();
    }

    TrackerHandle { stop_flag }
}
