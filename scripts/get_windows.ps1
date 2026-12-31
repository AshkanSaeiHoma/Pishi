param(
    [int]$ExcludePid = 0,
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
        @"\b(antigravity|claude(\s+code)?|codex|cursor|windsurf|visual studio code|chatgpt|copilot|opencode|aider|trae|kiro|zed)\b",
        RegexOptions.IgnoreCase | RegexOptions.Compiled
    );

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
        return "\"" + s.Replace("\\", "\\\\").Replace("\"", "\\\"") + "\"";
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

            // Detect Antigravity / Claude / Codex / AI coding editors via process name & window title
            string procName = "";
            try {
                using (var p = Process.GetProcessById((int)pid)) {
                    procName = p.ProcessName ?? "";
                }
            } catch {}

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

        // Also check running desktop AI-coding apps directly (covers Antigravity, Claude, Codex,
        // Cursor, Windsurf, VS Code even when temporarily minimized, hidden, or on another desktop!)
        if (aiApp == null) {
            try {
                foreach (var p in Process.GetProcesses()) {
                    try {
                        string pn = p.ProcessName ?? "";
                        if (AiProcRegex.IsMatch(pn) && !string.IsNullOrEmpty(p.MainWindowTitle)) {
                            aiApp = pn.ToLowerInvariant();
                            break;
                        }
                    } catch {} finally { p.Dispose(); }
                }
            } catch {}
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

while ($true) {
    [Console]::WriteLine([WinLedge]::GetWindowsJson($ExcludePid))
    [Console]::Out.Flush()
    Start-Sleep -Milliseconds 650
}
