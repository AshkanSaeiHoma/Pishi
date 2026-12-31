param(
    [int]$ExcludePid = 0,
    [int]$PollMs = 750,
    [switch]$Once
)

$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;

public static class WinLedge {
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool IsIconic(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll")]
    public static extern IntPtr GetWindowLongPtr(IntPtr hWnd, int nIndex);

    [DllImport("dwmapi.dll")]
    public static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out RECT pvAttribute, int cbAttribute);

    [DllImport("dwmapi.dll")]
    public static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out int pvAttribute, int cbAttribute);

    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    private const int GWL_EXSTYLE = -20;
    private const long WS_EX_TOOLWINDOW = 0x00000080L;
    private const int DWMWA_EXTENDED_FRAME_BOUNDS = 9;
    private const int DWMWA_CLOAKED = 14;

    private static readonly HashSet<string> SkipClasses = new HashSet<string> {
        "Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd",
        "Windows.UI.Core.CoreWindow", "NotifyIconOverflowWindow",
        "MultitaskingViewFrame", "ForegroundStaging"
    };

    private static readonly Regex AiProcRegex = new Regex(
        @"^(antigravity|claude|codex|cursor|windsurf|code|code - insiders|zed|trae|kiro|opencode|aider)$",
        RegexOptions.IgnoreCase | RegexOptions.Compiled
    );

    private static readonly Regex AiTitleRegex = new Regex(
        @"(\b(antigravity|claude(\s+code)?|codex|cursor|windsurf|visual studio code|copilot|opencode|aider|trae|kiro|zed)\b|^chatgpt(\s|$)|[-\u2013\u2014|\u2022\u00B7]\s*chatgpt\s*$)",
        RegexOptions.IgnoreCase | RegexOptions.Compiled
    );

    private class PidCacheEntry {
        public string Name;
        public long TickMs;
    }

    private const int PidCacheTtlMs = 15000;
    private const int FullProcScanIntervalMs = 12000;
    private static readonly Dictionary<uint, PidCacheEntry> PidCache = new Dictionary<uint, PidCacheEntry>();
    private static long LastFullProcScanTick = 0;
    private static string CachedBgAiApp = null;

    private static long NowMs() {
        return DateTime.UtcNow.Ticks / TimeSpan.TicksPerMillisecond;
    }

    private static string GetProcessNameCached(uint pid) {
        long now = NowMs();
        PidCacheEntry entry;
        if (PidCache.TryGetValue(pid, out entry) && (now - entry.TickMs) < PidCacheTtlMs) {
            return entry.Name;
        }
        string procName = "";
        try {
            using (var p = Process.GetProcessById((int)pid)) {
                procName = p.ProcessName ?? "";
            }
        } catch {}
        if (PidCache.Count > 256) PidCache.Clear();
        PidCache[pid] = new PidCacheEntry { Name = procName, TickMs = now };
        return procName;
    }

    private static string MatchAiApp(string procName, string title) {
        if (!string.IsNullOrEmpty(procName) && AiProcRegex.IsMatch(procName)) {
            return procName.ToLowerInvariant();
        }
        if (!string.IsNullOrEmpty(title)) {
            var m = AiTitleRegex.Match(title);
            if (m.Success) return m.Value.ToLowerInvariant();
        }
        return null;
    }

    private static string JsonStr(string s) {
        if (string.IsNullOrEmpty(s)) return "null";
        var sb = new StringBuilder(s.Length + 2);
        sb.Append('"');
        foreach (char ch in s) {
            switch (ch) {
                case '\\': sb.Append("\\\\"); break;
                case '"': sb.Append("\\\""); break;
                case '\b': sb.Append("\\b"); break;
                case '\f': sb.Append("\\f"); break;
                case '\n': sb.Append("\\n"); break;
                case '\r': sb.Append("\\r"); break;
                case '\t': sb.Append("\\t"); break;
                default:
                    if (ch < 0x20) sb.AppendFormat("\\u{0:x4}", (int)ch);
                    else sb.Append(ch);
                    break;
            }
        }
        sb.Append('"');
        return sb.ToString();
    }

    public static string GetWindowsJson(int excludePid) {
        IntPtr fg = GetForegroundWindow();
        var sb = new StringBuilder();
        sb.Append("{\"ledges\":[");
        bool first = true;
        int zOrder = 0;
        string aiApp = null;
        bool aiFg = false;

        EnumWindows((hWnd, lParam) => {
            if (!IsWindowVisible(hWnd) || IsIconic(hWnd)) return true;

            uint pid;
            GetWindowThreadProcessId(hWnd, out pid);
            if (excludePid != 0 && (int)pid == excludePid) return true;

            long exStyle = GetWindowLongPtr(hWnd, GWL_EXSTYLE).ToInt64();
            if ((exStyle & WS_EX_TOOLWINDOW) != 0) return true;

            int cloaked = 0;
            DwmGetWindowAttribute(hWnd, DWMWA_CLOAKED, out cloaked, Marshal.SizeOf(typeof(int)));
            if (cloaked != 0) return true;

            var cls = new StringBuilder(128);
            GetClassName(hWnd, cls, cls.Capacity);
            if (SkipClasses.Contains(cls.ToString())) return true;

            bool isFg = (hWnd == fg);

            // Detect Antigravity / Claude / Codex / AI coding editors via cached process name & window title
            string procName = GetProcessNameCached(pid);

            var titleSb = new StringBuilder(256);
            GetWindowText(hWnd, titleSb, titleSb.Capacity);
            string title = titleSb.ToString();

            string matched = MatchAiApp(procName, title);
            if (matched != null) {
                if (isFg) {
                    aiApp = matched;
                    aiFg = true;
                } else if (aiApp == null) {
                    aiApp = matched;
                }
            }

            RECT r;
            int hr = DwmGetWindowAttribute(hWnd, DWMWA_EXTENDED_FRAME_BOUNDS, out r, Marshal.SizeOf(typeof(RECT)));
            if (hr != 0) GetWindowRect(hWnd, out r);

            int w = r.Right - r.Left;
            int h = r.Bottom - r.Top;
            if (w < 240 || h < 120) return true;

            if (!first) sb.Append(',');
            first = false;
            sb.AppendFormat("{{\"id\":\"{0}\",\"l\":{1},\"t\":{2},\"r\":{3},\"b\":{4},\"z\":{5},\"fg\":{6}}}",
                hWnd.ToInt64(), r.Left, r.Top, r.Right, r.Bottom, zOrder, isFg ? "true" : "false");
            zOrder++;
            return true;
        }, IntPtr.Zero);

        // Rate-limited fallback scan of background desktop AI-coding apps (every 12s instead of every tick!)
        if (aiApp == null) {
            long now = NowMs();
            if (LastFullProcScanTick == 0 || (now - LastFullProcScanTick) >= FullProcScanIntervalMs) {
                LastFullProcScanTick = now;
                CachedBgAiApp = null;
                try {
                    foreach (var p in Process.GetProcesses()) {
                        try {
                            string pn = p.ProcessName ?? "";
                            if (AiProcRegex.IsMatch(pn) && !string.IsNullOrEmpty(p.MainWindowTitle)) {
                                CachedBgAiApp = pn.ToLowerInvariant();
                                break;
                            }
                        } catch {} finally { p.Dispose(); }
                    }
                } catch {}
            }
            aiApp = CachedBgAiApp;
        } else {
            CachedBgAiApp = aiApp;
        }

        sb.Append("],\"aiApp\":");
        sb.Append(JsonStr(aiApp));
        sb.Append(",\"aiFg\":");
        sb.Append(aiFg ? "true" : "false");
        sb.Append('}');
        return sb.ToString();
    }
}
"@

if ($Once) {
    [Console]::WriteLine([WinLedge]::GetWindowsJson($ExcludePid))
    exit 0
}

$sleepMs = [Math]::Max(250, [Math]::Min(5000, $PollMs))
while ($true) {
    try {
        [Console]::WriteLine([WinLedge]::GetWindowsJson($ExcludePid))
        [Console]::Out.Flush()
    } catch {}
    Start-Sleep -Milliseconds $sleepMs
}
