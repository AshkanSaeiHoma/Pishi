// Non-blocking Windows UI Automation scanner (IUIAutomation on a dedicated MTA thread).
// Spatially prunes subtrees to ONLY the foreground window's top title/tab strip (<= 145px)
// and the primary Windows taskbar (Shell_TrayWnd), with strict timeouts & node budgets so
// even huge Chrome / VS Code / Antigravity windows never stall rendering or hook events.

use serde::Serialize;
use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use crate::win_tracker::{query_display_layout, DisplayLayout};
use windows::core::{Interface, PCWSTR};
use windows::Win32::Foundation::{HWND, RECT};
use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CAPTION_BUTTON_BOUNDS, DWMWA_EXTENDED_FRAME_BOUNDS};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED,
};
use windows::Win32::UI::Accessibility::{
    CUIAutomation, IUIAutomation, IUIAutomation2, IUIAutomationElement, IUIAutomationTreeWalker,
    UIA_ButtonControlTypeId, UIA_TabItemControlTypeId,
};
use windows::Win32::UI::WindowsAndMessaging::{
    FindWindowW, GetForegroundWindow, GetWindowRect, GetWindowThreadProcessId, IsIconic,
    IsWindowVisible,
};

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct UiElementTarget {
    pub kind: String, // "close" | "maximize" | "minimize" | "tab" | "taskbar_item"
    pub l: i32,
    pub t: i32,
    pub r: i32,
    pub b: i32,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub name: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UiTargetsPayload {
    pub hwnd: String,
    pub fg: bool,
    pub buttons: Vec<UiElementTarget>,
    pub tabs: Vec<UiElementTarget>,
    pub taskbar: Vec<UiElementTarget>,
}

pub struct UiAutoHandle {
    stop_flag: Arc<AtomicBool>,
}

impl UiAutoHandle {
    pub fn stop(&self) {
        self.stop_flag.store(true, Ordering::Relaxed);
    }
}

fn to_wide_null(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn phys_to_dip(r: RECT, layout: &DisplayLayout) -> (i32, i32, i32, i32) {
    let sf = layout.scale_factor.max(0.5);
    let l = ((r.left - layout.phys_bounds.x) as f64 / sf).round() as i32;
    let t = ((r.top - layout.phys_bounds.y) as f64 / sf).round() as i32;
    let rr = ((r.right - layout.phys_bounds.x) as f64 / sf).round() as i32;
    let b = ((r.bottom - layout.phys_bounds.y) as f64 / sf).round() as i32;
    (l, t, rr, b)
}

fn classify_caption_button(name: &str, auto_id: &str) -> Option<&'static str> {
    let n = name.to_lowercase();
    let id = auto_id.to_lowercase();
    if id.contains("close") || n == "close" || n.starts_with("close ") || n.contains("بستن") {
        return Some("close");
    }
    if id.contains("minimize") || n == "minimize" || n.starts_with("minimize ") || n.contains("کوچک") {
        return Some("minimize");
    }
    if id.contains("maximize")
        || id.contains("restore")
        || n == "maximize"
        || n == "restore"
        || n.starts_with("maximize ")
        || n.starts_with("restore ")
        || n.contains("بزرگ")
    {
        return Some("maximize");
    }
    None
}

fn clean_label(s: String, max_chars: usize) -> String {
    let trimmed = s.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let mut out = String::new();
    for (i, ch) in trimmed.chars().enumerate() {
        if i >= max_chars {
            out.push('…');
            break;
        }
        out.push(ch);
    }
    out
}

unsafe fn walk_pruned(
    walker: &IUIAutomationTreeWalker,
    el: &IUIAutomationElement,
    depth: u8,
    max_depth: u8,
    zone_top: i32,
    zone_bottom: i32,
    zone_left: i32,
    zone_right: i32,
    visited: &mut usize,
    max_nodes: usize,
    out: &mut impl FnMut(i32, RECT, String, String),
) {
    if depth > max_depth || *visited >= max_nodes {
        return;
    }
    let mut child = match walker.GetFirstChildElement(el) {
        Ok(c) => c,
        Err(_) => return,
    };
    loop {
        if *visited >= max_nodes {
            break;
        }
        *visited += 1;

        let offscreen = child.CurrentIsOffscreen().map(|b| b.as_bool()).unwrap_or(false);
        if !offscreen {
            let rect = child.CurrentBoundingRectangle().unwrap_or_default();
            let valid_size = rect.right > rect.left && rect.bottom > rect.top;
            // Spatial pruning: skip entire subtrees outside our target strip!
            let intersects = !valid_size
                || (rect.bottom >= zone_top
                    && rect.top <= zone_bottom
                    && rect.right >= zone_left
                    && rect.left <= zone_right);

            if intersects {
                let ctype = child.CurrentControlType().map(|c| c.0).unwrap_or(0);
                if valid_size && (ctype == UIA_ButtonControlTypeId.0 || ctype == UIA_TabItemControlTypeId.0) {
                    let name = child.CurrentName().map(|b| b.to_string()).unwrap_or_default();
                    let auto_id = child.CurrentAutomationId().map(|b| b.to_string()).unwrap_or_default();
                    out(ctype, rect, name, auto_id);
                }
                if depth < max_depth {
                    walk_pruned(
                        walker,
                        &child,
                        depth + 1,
                        max_depth,
                        zone_top,
                        zone_bottom,
                        zone_left,
                        zone_right,
                        visited,
                        max_nodes,
                        out,
                    );
                }
            }
        }

        match walker.GetNextSiblingElement(&child) {
            Ok(next) => child = next,
            Err(_) => break,
        }
    }
}

unsafe fn scan_foreground_ui(
    uia: &IUIAutomation,
    walker: &IUIAutomationTreeWalker,
    hwnd: HWND,
    layout: &DisplayLayout,
) -> (Vec<UiElementTarget>, Vec<UiElementTarget>) {
    let mut buttons: Vec<UiElementTarget> = Vec::new();
    let mut tabs: Vec<UiElementTarget> = Vec::new();

    let mut wr = RECT::default();
    if DwmGetWindowAttribute(
        hwnd,
        DWMWA_EXTENDED_FRAME_BOUNDS,
        &mut wr as *mut _ as *mut _,
        std::mem::size_of::<RECT>() as u32,
    )
    .is_err()
        && GetWindowRect(hwnd, &mut wr).is_err()
    {
        return (buttons, tabs);
    }
    if wr.right - wr.left < 220 || wr.bottom - wr.top < 110 {
        return (buttons, tabs);
    }

    let strip_h_phys = (145.0 * layout.scale_factor).round() as i32;
    let zone_top = wr.top - 4;
    let zone_bottom = (wr.top + strip_h_phys).min(wr.bottom);

    if let Ok(root) = uia.ElementFromHandle(hwnd) {
        let mut visited = 0usize;
        walk_pruned(
            walker,
            &root,
            0,
            6,
            zone_top,
            zone_bottom,
            wr.left - 4,
            wr.right + 4,
            &mut visited,
            210,
            &mut |ctype, rect, name, auto_id| {
                let (l, t, r, b) = phys_to_dip(rect, layout);
                let w = r - l;
                let h = b - t;
                if w < 14 || h < 12 {
                    return;
                }
                if ctype == UIA_ButtonControlTypeId.0 && w <= 76 && h <= 54 {
                    if let Some(kind) = classify_caption_button(&name, &auto_id) {
                        // Prefer topmost matching caption button and avoid duplicates
                        if !buttons.iter().any(|x| x.kind == kind) {
                            buttons.push(UiElementTarget {
                                kind: kind.to_string(),
                                l,
                                t,
                                r,
                                b,
                                name: clean_label(name, 22),
                            });
                        }
                    }
                } else if ctype == UIA_TabItemControlTypeId.0 && w >= 42 && w <= 360 && h <= 56 && tabs.len() < 16 {
                    tabs.push(UiElementTarget {
                        kind: "tab".to_string(),
                        l,
                        t,
                        r,
                        b,
                        name: clean_label(name, 28),
                    });
                }
            },
        );
    }

    // Fallback synthesis for custom-drawn windows that hide caption buttons from UIA:
    // split DWMWA_CAPTION_BUTTON_BOUNDS cleanly into min / max / close thirds!
    if !buttons.iter().any(|b| b.kind == "close") {
        let mut cb_raw = RECT::default();
        if DwmGetWindowAttribute(
            hwnd,
            DWMWA_CAPTION_BUTTON_BOUNDS,
            &mut cb_raw as *mut _ as *mut _,
            std::mem::size_of::<RECT>() as u32,
        )
        .is_ok()
            && cb_raw.right > cb_raw.left
            && cb_raw.bottom > cb_raw.top
        {
            let abs = RECT {
                left: wr.left + cb_raw.left,
                top: wr.top + cb_raw.top,
                right: wr.left + cb_raw.right,
                bottom: wr.top + cb_raw.bottom,
            };
            let (l, t, r, b) = phys_to_dip(abs, layout);
            let total_w = r - l;
            if total_w >= 84 && total_w <= 220 {
                let third = total_w / 3;
                buttons.push(UiElementTarget {
                    kind: "minimize".into(),
                    l,
                    t,
                    r: l + third,
                    b,
                    name: "Minimize".into(),
                });
                buttons.push(UiElementTarget {
                    kind: "maximize".into(),
                    l: l + third,
                    t,
                    r: l + third * 2,
                    b,
                    name: "Maximize".into(),
                });
                buttons.push(UiElementTarget {
                    kind: "close".into(),
                    l: l + third * 2,
                    t,
                    r,
                    b,
                    name: "Close".into(),
                });
            } else if total_w >= 24 {
                buttons.push(UiElementTarget {
                    kind: "close".into(),
                    l: (r - 46).max(l),
                    t,
                    r,
                    b,
                    name: "Close".into(),
                });
            }
        }
    }

    tabs.sort_by_key(|x| x.l);
    (buttons, tabs)
}

unsafe fn scan_taskbar_ui(
    uia: &IUIAutomation,
    walker: &IUIAutomationTreeWalker,
    layout: &DisplayLayout,
) -> Vec<UiElementTarget> {
    let mut items: Vec<UiElementTarget> = Vec::new();
    let cls = to_wide_null("Shell_TrayWnd");
    let hwnd = match FindWindowW(PCWSTR(cls.as_ptr()), None) {
        Ok(h) if !h.0.is_null() => h,
        _ => return items,
    };
    let mut tr = RECT::default();
    if GetWindowRect(hwnd, &mut tr).is_err() || tr.right <= tr.left || tr.bottom <= tr.top {
        return items;
    }
    let root = match uia.ElementFromHandle(hwnd) {
        Ok(el) => el,
        Err(_) => return items,
    };
    let mut visited = 0usize;
    walk_pruned(
        walker,
        &root,
        0,
        5,
        tr.top - 2,
        tr.bottom + 2,
        tr.left - 2,
        tr.right + 2,
        &mut visited,
        130,
        &mut |ctype, rect, name, _auto_id| {
            if ctype != UIA_ButtonControlTypeId.0 || items.len() >= 24 {
                return;
            }
            let (l, t, r, b) = phys_to_dip(rect, layout);
            let w = r - l;
            let h = b - t;
            // Filter strictly to typical taskbar app/icon buttons
            if w >= 26 && w <= 190 && h >= 24 && h <= 64 {
                items.push(UiElementTarget {
                    kind: "taskbar_item".to_string(),
                    l,
                    t,
                    r,
                    b,
                    name: clean_label(name, 26),
                });
            }
        },
    );
    items.sort_by_key(|x| x.l);
    items
}

pub fn start_ui_automation<F>(
    exclude_pid: u32,
    overlay_hwnd: Arc<AtomicIsize>,
    on_targets: F,
) -> UiAutoHandle
where
    F: Fn(UiTargetsPayload) + Send + Sync + 'static,
{
    let stop_flag = Arc::new(AtomicBool::new(false));
    let stop_clone = Arc::clone(&stop_flag);

    std::thread::Builder::new()
        .name("win-ui-automation".into())
        .spawn(move || unsafe {
            let hr_com = CoInitializeEx(None, COINIT_MULTITHREADED);
            let uia: IUIAutomation = match CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER) {
                Ok(u) => u,
                Err(_) => {
                    if hr_com.is_ok() {
                        CoUninitialize();
                    }
                    return;
                }
            };
            // Keep UIA responsive even if a foreground app is temporarily hung
            if let Ok(uia2) = uia.cast::<IUIAutomation2>() {
                let _ = uia2.SetConnectionTimeout(450);
                let _ = uia2.SetTransactionTimeout(450);
            }
            let walker = match uia.ControlViewWalker() {
                Ok(w) => w,
                Err(_) => {
                    if hr_com.is_ok() {
                        CoUninitialize();
                    }
                    return;
                }
            };

            let mut last_payload: Option<UiTargetsPayload> = None;
            let mut last_taskbar: Vec<UiElementTarget> = Vec::new();
            let mut last_taskbar_scan = Instant::now() - Duration::from_secs(30);
            let mut last_fg_key: (isize, i32, i32, i32, i32) = (0, 0, 0, 0, 0);
            let mut last_fg_scan = Instant::now() - Duration::from_secs(30);

            while !stop_clone.load(Ordering::Relaxed) {
                let ov_raw = overlay_hwnd.load(Ordering::Relaxed);
                let layout = query_display_layout(if ov_raw != 0 { Some(ov_raw) } else { None });

                if last_taskbar_scan.elapsed() >= Duration::from_secs(6) {
                    last_taskbar = scan_taskbar_ui(&uia, &walker, &layout);
                    last_taskbar_scan = Instant::now();
                }

                let fg = GetForegroundWindow();
                let mut fg_pid: u32 = 0;
                if !fg.0.is_null() {
                    GetWindowThreadProcessId(fg, Some(&mut fg_pid));
                }

                let mut fg_valid = !fg.0.is_null()
                    && fg_pid != exclude_pid
                    && IsWindowVisible(fg).as_bool()
                    && !IsIconic(fg).as_bool();

                let mut fg_rect = RECT::default();
                if fg_valid && GetWindowRect(fg, &mut fg_rect).is_err() {
                    fg_valid = false;
                }

                let cur_key = if fg_valid {
                    (fg.0 as isize, fg_rect.left, fg_rect.top, fg_rect.right, fg_rect.bottom)
                } else {
                    (0, 0, 0, 0, 0)
                };

                let changed = cur_key != last_fg_key;
                let periodic_refresh = last_fg_scan.elapsed() >= Duration::from_millis(2200);

                if changed || periodic_refresh {
                    last_fg_key = cur_key;
                    last_fg_scan = Instant::now();
                    let (buttons, tabs) = if fg_valid {
                        scan_foreground_ui(&uia, &walker, fg, &layout)
                    } else {
                        (Vec::new(), Vec::new())
                    };
                    let payload = UiTargetsPayload {
                        hwnd: if fg_valid { (fg.0 as isize).to_string() } else { String::new() },
                        fg: fg_valid,
                        buttons,
                        tabs,
                        taskbar: last_taskbar.clone(),
                    };
                    if last_payload.as_ref() != Some(&payload) {
                        last_payload = Some(payload.clone());
                        on_targets(payload);
                    }
                }

                std::thread::sleep(Duration::from_millis(380));
            }

            if hr_com.is_ok() {
                CoUninitialize();
            }
        })
        .ok();

    UiAutoHandle { stop_flag }
}
