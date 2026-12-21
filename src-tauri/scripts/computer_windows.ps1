# MIT License
#
# Copyright (c) Stably AI / Orca Contributors
# Adapted from https://github.com/stablyai/orca (native/computer-use-windows/runtime.ps1)
#
# Permission is hereby granted, free of charge, to any person obtaining a copy
# of this software and associated documentation files (the "Software"), to deal
# in the Software without restriction, including without limitation the rights
# to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
# copies of the Software, and to permit persons to whom the Software is
# furnished to do so, subject to the following conditions:
#
# The above copyright notice and this permission notice shall be included in all
# copies or substantial portions of the Software.
#
# THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
# IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
# FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
# AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
# LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
# OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
# SOFTWARE.

param(
    [switch]$Serve
)

$ErrorActionPreference = "Stop"
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms

# 精简版 Win32 / UIA 辅助类：启用 Per-Monitor V2 DPI 感知，确保截图、窗口矩形、鼠标坐标 1:1 物理像素一致
Add-Type -ReferencedAssemblies @("System.Drawing.dll") -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;

public static class GwrDesktopWin32 {
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct POINT {
        public int X;
        public int Y;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct INPUT {
        public uint type;
        public INPUTUNION u;
    }

    [StructLayout(LayoutKind.Explicit)]
    public struct INPUTUNION {
        [FieldOffset(0)] public MOUSEINPUT mi;
        [FieldOffset(0)] public KEYBDINPUT ki;
        [FieldOffset(0)] public HARDWAREINPUT hi;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct MOUSEINPUT {
        public int dx;
        public int dy;
        public uint mouseData;
        public uint dwFlags;
        public uint time;
        public UIntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct KEYBDINPUT {
        public ushort wVk;
        public ushort wScan;
        public uint dwFlags;
        public uint time;
        public UIntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct HARDWAREINPUT {
        public uint uMsg;
        public ushort wParamL;
        public ushort wParamH;
    }

    public const uint INPUT_MOUSE = 0;
    public const uint INPUT_KEYBOARD = 1;
    public const uint KEYEVENTF_KEYUP = 0x0002;
    public const uint KEYEVENTF_UNICODE = 0x0004;
    public const uint MOUSEEVENTF_MOVE = 0x0001;
    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP = 0x0004;
    public const uint MOUSEEVENTF_WHEEL = 0x0800;

    [DllImport("user32.dll")]
    public static extern bool SetProcessDpiAwarenessContext(IntPtr value);

    [DllImport("user32.dll")]
    public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr dpiContext);

    [DllImport("user32.dll")]
    public static extern uint GetDpiForWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern bool IsWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool IsIconic(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool IsWindowEnabled(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern IntPtr GetWindow(IntPtr hWnd, uint uCmd);

    [DllImport("user32.dll")]
    public static extern IntPtr GetAncestor(IntPtr hWnd, uint gaFlags);

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetWindowTextLength(IntPtr hWnd);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int maxCount);

    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);

    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool BringWindowToTop(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    public static extern int GetWindowLong(IntPtr hWnd, int nIndex);

    [DllImport("user32.dll")]
    public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);

    [DllImport("kernel32.dll")]
    public static extern uint GetCurrentThreadId();

    [DllImport("user32.dll")]
    public static extern bool SetCursorPos(int X, int Y);

    [DllImport("user32.dll")]
    public static extern bool GetCursorPos(out POINT lpPoint);

    [DllImport("user32.dll")]
    public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

    [DllImport("user32.dll")]
    public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);

    [DllImport("user32.dll")]
    public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam, uint fuFlags, uint uTimeout, out IntPtr lpdwResult);

    [DllImport("dwmapi.dll")]
    public static extern int DwmGetWindowAttribute(IntPtr hWnd, uint dwAttribute, out uint pvAttribute, int cbAttribute);

    [DllImport("gdi32.dll")]
    public static extern bool BitBlt(IntPtr hdcDest, int nXDest, int nYDest, int nWidth, int nHeight, IntPtr hdcSrc, int nXSrc, int nYSrc, int dwRop);

    [DllImport("user32.dll")]
    public static extern IntPtr GetDC(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);

    public static void Initialize() {
        try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { }
    }

    public static string GetTitle(IntPtr hWnd) {
        int len = GetWindowTextLength(hWnd);
        if (len <= 0) return "";
        var sb = new StringBuilder(len + 1);
        GetWindowText(hWnd, sb, sb.Capacity);
        return sb.ToString();
    }

    public static bool IsCloaked(IntPtr hWnd) {
        try {
            uint cloaked = 0;
            return DwmGetWindowAttribute(hWnd, 14, out cloaked, Marshal.SizeOf(typeof(uint))) == 0 && cloaked != 0;
        } catch {
            return false;
        }
    }

    public static bool IsHung(IntPtr hWnd, uint timeoutMs) {
        IntPtr ignored;
        return SendMessageTimeout(hWnd, 0x0000, IntPtr.Zero, IntPtr.Zero, 0x0002, timeoutMs, out ignored) == IntPtr.Zero;
    }

    public static uint GetDpiSafe(IntPtr hWnd) {
        try {
            uint dpi = GetDpiForWindow(hWnd);
            return dpi > 0 ? dpi : 96;
        } catch {
            return 96;
        }
    }

    public static List<IntPtr> ListTopLevelWindows(int filterPid) {
        var result = new List<IntPtr>();
        EnumWindows((hWnd, lParam) => {
            if (!IsWindowVisible(hWnd) || IsCloaked(hWnd)) return true;
            uint pid;
            GetWindowThreadProcessId(hWnd, out pid);
            if (filterPid > 0 && pid != (uint)filterPid) return true;
            if (GetWindow(hWnd, 4) != IntPtr.Zero && filterPid <= 0) return true;
            RECT r;
            if (!GetWindowRect(hWnd, out r)) return true;
            int w = r.Right - r.Left;
            int h = r.Bottom - r.Top;
            if (!IsIconic(hWnd) && (w < 40 || h < 30)) return true;
            result.Add(hWnd);
            return true;
        }, IntPtr.Zero);
        return result;
    }

    public static List<IntPtr> FindOwnedDialogs(IntPtr ownerHwnd, uint ownerPid) {
        var result = new List<IntPtr>();
        EnumWindows((hWnd, lParam) => {
            if (hWnd == ownerHwnd || !IsWindowVisible(hWnd) || IsCloaked(hWnd)) return true;
            uint pid;
            GetWindowThreadProcessId(hWnd, out pid);
            if (pid != ownerPid) return true;
            IntPtr owner = GetWindow(hWnd, 4);
            if (owner == ownerHwnd) {
                result.Add(hWnd);
            }
            return true;
        }, IntPtr.Zero);
        return result;
    }

    public static IntPtr FindMainWindowForProcess(uint targetPid) {
        IntPtr best = IntPtr.Zero;
        long bestArea = -1;
        EnumWindows((hWnd, lParam) => {
            if (!IsWindowVisible(hWnd) || IsCloaked(hWnd)) return true;
            uint pid;
            GetWindowThreadProcessId(hWnd, out pid);
            if (pid != targetPid) return true;
            if (GetWindow(hWnd, 4) != IntPtr.Zero) return true;
            RECT r;
            if (!GetWindowRect(hWnd, out r)) return true;
            long w = Math.Max(0, r.Right - r.Left);
            long h = Math.Max(0, r.Bottom - r.Top);
            long area = w * h;
            if (area > bestArea) {
                bestArea = area;
                best = hWnd;
            }
            return true;
        }, IntPtr.Zero);
        return best;
    }

    public static IntPtr FindHiddenMainWindowForProcess(uint targetPid) {
        IntPtr best = IntPtr.Zero;
        long bestScore = -1;
        EnumWindows((hWnd, lParam) => {
            uint pid;
            GetWindowThreadProcessId(hWnd, out pid);
            if (pid != targetPid) return true;
            if (GetWindow(hWnd, 4) != IntPtr.Zero) return true;
            int exStyle = GetWindowLong(hWnd, -20); // GWL_EXSTYLE
            if ((exStyle & 0x00000080) != 0) return true; // skip WS_EX_TOOLWINDOW
            RECT r;
            long w = 0, h = 0;
            if (GetWindowRect(hWnd, out r)) {
                w = Math.Max(0, r.Right - r.Left);
                h = Math.Max(0, r.Bottom - r.Top);
            }
            string title = GetTitle(hWnd);
            bool matchesName = title.IndexOf("钉钉", StringComparison.OrdinalIgnoreCase) >= 0
                || title.IndexOf("DingTalk", StringComparison.OrdinalIgnoreCase) >= 0;
            if (!matchesName && (w < 200 || h < 150)) return true;
            long score = (matchesName ? 100000000L : 0L) + (w * h);
            if (score > bestScore) {
                bestScore = score;
                best = hWnd;
            }
            return true;
        }, IntPtr.Zero);
        return best;
    }

    public static bool RestoreAndShow(IntPtr hWnd) {
        if (hWnd == IntPtr.Zero) return false;
        ShowWindow(hWnd, 9); // SW_RESTORE
        ShowWindow(hWnd, 5); // SW_SHOW
        return BringToFront(hWnd);
    }

    public static bool IsForegroundOwnedBy(IntPtr targetHwnd, uint targetPid) {
        IntPtr fg = GetForegroundWindow();
        if (fg == IntPtr.Zero) return false;
        if (fg == targetHwnd) return true;
        uint fgPid;
        GetWindowThreadProcessId(fg, out fgPid);
        if (fgPid == targetPid) return true;
        IntPtr rootOwner = GetAncestor(fg, 3);
        if (rootOwner == targetHwnd) return true;
        return false;
    }

    public static bool BringToFront(IntPtr hWnd) {
        if (IsIconic(hWnd)) {
            ShowWindow(hWnd, 9); // SW_RESTORE
        }
        IntPtr fg = GetForegroundWindow();
        if (fg == hWnd) return true;
        uint ignoredPid;
        uint fgThread = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, out ignoredPid) : 0;
        uint targetThread = GetWindowThreadProcessId(hWnd, out ignoredPid);
        uint curThread = GetCurrentThreadId();
        bool a1 = false, a2 = false;
        try {
            if (fgThread != 0 && fgThread != curThread) a1 = AttachThreadInput(curThread, fgThread, true);
            if (targetThread != 0 && targetThread != curThread) a2 = AttachThreadInput(curThread, targetThread, true);
            BringWindowToTop(hWnd);
            SetForegroundWindow(hWnd);
        } finally {
            if (a2) AttachThreadInput(curThread, targetThread, false);
            if (a1) AttachThreadInput(curThread, fgThread, false);
        }
        return GetForegroundWindow() == hWnd;
    }

    // 采样检查截屏是否为纯色或大面积纯黑（Chromium/Electron 弹出悬浮层或 Toast 时 PrintWindow 常只绘出小浮层、背景全黑）
    private static bool IsMostlyBlankBitmap(Bitmap bmp) {
        int stepX = Math.Max(1, bmp.Width / 24);
        int stepY = Math.Max(1, bmp.Height / 24);
        int first = bmp.GetPixel(0, 0).ToArgb();
        int total = 0;
        int same = 0;
        for (int y = 0; y < bmp.Height; y += stepY) {
            for (int x = 0; x < bmp.Width; x += stepX) {
                total++;
                if (bmp.GetPixel(x, y).ToArgb() == first) same++;
            }
        }
        return total > 0 && (same * 100 / total) >= 92;
    }

    public static Bitmap CaptureWindow(IntPtr hWnd, int width, int height, uint timeoutMs) {
        if (width <= 0 || height <= 0) return null;
        if (IsHung(hWnd, timeoutMs)) return null;
        IntPtr prevDpi = SetThreadDpiAwarenessContext(new IntPtr(-4));
        try {
            Bitmap bmp = new Bitmap(width, height, PixelFormat.Format32bppArgb);
            bool ok = false;
            using (Graphics g = Graphics.FromImage(bmp)) {
                IntPtr hdc = g.GetHdc();
                try {
                    ok = PrintWindow(hWnd, hdc, 2); // PW_RENDERFULLCONTENT
                } finally {
                    g.ReleaseHdc(hdc);
                }
            }
            if (ok && !IsMostlyBlankBitmap(bmp)) {
                return bmp;
            }
            bmp.Dispose();
            return null;
        } finally {
            if (prevDpi != IntPtr.Zero) SetThreadDpiAwarenessContext(prevDpi);
        }
    }

    public static Bitmap CaptureScreenRegion(int x, int y, int width, int height) {
        if (width <= 0 || height <= 0) return null;
        IntPtr prevDpi = SetThreadDpiAwarenessContext(new IntPtr(-4));
        try {
            Bitmap bmp = new Bitmap(width, height, PixelFormat.Format32bppArgb);
            using (Graphics g = Graphics.FromImage(bmp)) {
                IntPtr hdcDest = g.GetHdc();
                IntPtr hdcSrc = GetDC(IntPtr.Zero);
                try {
                    BitBlt(hdcDest, 0, 0, width, height, hdcSrc, x, y, 0x00CC0020 | 0x40000000); // SRCCOPY | CAPTUREBLT
                } finally {
                    ReleaseDC(IntPtr.Zero, hdcSrc);
                    g.ReleaseHdc(hdcDest);
                }
            }
            return bmp;
        } finally {
            if (prevDpi != IntPtr.Zero) SetThreadDpiAwarenessContext(prevDpi);
        }
    }

    public static void SendLeftClick(int screenX, int screenY) {
        SetCursorPos(screenX, screenY);
        INPUT[] inputs = new INPUT[2];
        inputs[0].type = INPUT_MOUSE;
        inputs[0].u.mi.dwFlags = MOUSEEVENTF_LEFTDOWN;
        inputs[1].type = INPUT_MOUSE;
        inputs[1].u.mi.dwFlags = MOUSEEVENTF_LEFTUP;
        SendInput(1, new INPUT[] { inputs[0] }, Marshal.SizeOf(typeof(INPUT)));
        System.Threading.Thread.Sleep(25);
        SendInput(1, new INPUT[] { inputs[1] }, Marshal.SizeOf(typeof(INPUT)));
    }

    public static void SendLeftDrag(int startX, int startY, int endX, int endY, int steps, int durationMs) {
        int safeSteps = Math.Max(4, Math.Min(40, steps));
        int stepDelay = Math.Max(8, durationMs / safeSteps);
        SetCursorPos(startX, startY);
        INPUT[] move = new INPUT[1];
        move[0].type = INPUT_MOUSE;
        move[0].u.mi.dwFlags = MOUSEEVENTF_MOVE;
        move[0].u.mi.dx = 1;
        move[0].u.mi.dy = 0;
        SendInput(1, move, Marshal.SizeOf(typeof(INPUT)));
        SetCursorPos(startX, startY);
        System.Threading.Thread.Sleep(35);

        INPUT[] down = new INPUT[1];
        down[0].type = INPUT_MOUSE;
        down[0].u.mi.dwFlags = MOUSEEVENTF_LEFTDOWN;
        SendInput(1, down, Marshal.SizeOf(typeof(INPUT)));
        System.Threading.Thread.Sleep(45);

        for (int i = 1; i <= safeSteps; i++) {
            int cx = startX + (int)Math.Round((endX - startX) * (i / (double)safeSteps));
            int cy = startY + (int)Math.Round((endY - startY) * (i / (double)safeSteps));
            SetCursorPos(cx, cy);
            SendInput(1, move, Marshal.SizeOf(typeof(INPUT)));
            SetCursorPos(cx, cy);
            System.Threading.Thread.Sleep(stepDelay);
        }
        System.Threading.Thread.Sleep(45);
        INPUT[] up = new INPUT[1];
        up[0].type = INPUT_MOUSE;
        up[0].u.mi.dwFlags = MOUSEEVENTF_LEFTUP;
        SendInput(1, up, Marshal.SizeOf(typeof(INPUT)));
        System.Threading.Thread.Sleep(45);
    }

    public static void SendMouseWheel(int screenX, int screenY, int deltaY) {
        SetCursorPos(screenX, screenY);
        INPUT[] move = new INPUT[1];
        move[0].type = INPUT_MOUSE;
        move[0].u.mi.dwFlags = MOUSEEVENTF_MOVE;
        move[0].u.mi.dx = 1;
        move[0].u.mi.dy = 0;
        SendInput(1, move, Marshal.SizeOf(typeof(INPUT)));
        SetCursorPos(screenX, screenY);
        System.Threading.Thread.Sleep(45);
        INPUT[] inputs = new INPUT[1];
        inputs[0].type = INPUT_MOUSE;
        inputs[0].u.mi.dwFlags = MOUSEEVENTF_WHEEL;
        inputs[0].u.mi.mouseData = unchecked((uint)deltaY);
        SendInput(1, inputs, Marshal.SizeOf(typeof(INPUT)));
    }

    public static void SendKeyCombo(ushort vk, bool ctrl, bool shift, bool alt) {
        var list = new List<INPUT>();
        if (ctrl) list.Add(MakeKey(0x11, 0, 0));
        if (shift) list.Add(MakeKey(0x10, 0, 0));
        if (alt) list.Add(MakeKey(0x12, 0, 0));
        list.Add(MakeKey(vk, 0, 0));
        list.Add(MakeKey(vk, 0, KEYEVENTF_KEYUP));
        if (alt) list.Add(MakeKey(0x12, 0, KEYEVENTF_KEYUP));
        if (shift) list.Add(MakeKey(0x10, 0, KEYEVENTF_KEYUP));
        if (ctrl) list.Add(MakeKey(0x11, 0, KEYEVENTF_KEYUP));
        SendInput((uint)list.Count, list.ToArray(), Marshal.SizeOf(typeof(INPUT)));
    }

    public static void SendUnicodeString(string text) {
        if (string.IsNullOrEmpty(text)) return;
        var list = new List<INPUT>(text.Length * 2);
        for (int i = 0; i < text.Length; i++) {
            char ch = text[i];
            if (ch == '\r') {
                if (i + 1 < text.Length && text[i + 1] == '\n') i++;
                list.Add(MakeKey(0x0D, 0, 0));
                list.Add(MakeKey(0x0D, 0, KEYEVENTF_KEYUP));
            } else if (ch == '\n') {
                list.Add(MakeKey(0x0D, 0, 0));
                list.Add(MakeKey(0x0D, 0, KEYEVENTF_KEYUP));
            } else {
                list.Add(MakeKey(0, ch, KEYEVENTF_UNICODE));
                list.Add(MakeKey(0, ch, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP));
            }
        }
        if (list.Count > 0) {
            SendInput((uint)list.Count, list.ToArray(), Marshal.SizeOf(typeof(INPUT)));
        }
    }

    private static INPUT MakeKey(ushort vk, ushort scan, uint flags) {
        INPUT input = new INPUT();
        input.type = INPUT_KEYBOARD;
        input.u.ki.wVk = vk;
        input.u.ki.wScan = scan;
        input.u.ki.dwFlags = flags;
        return input;
    }
}

// DeftHand / GPT 风格非抢占式分层穿透视觉反馈浮层（四周流光边框 + 顶部灵动岛状态胶囊 + 点击准星波纹）
// 使用 WDA_EXCLUDEFROMCAPTURE (0x11) 对屏幕截图与本地 OCR 100% 自动隐形，鼠标键盘 100% 穿透不抢钉钉焦点。
public static class GwrOverlayHud {
    [StructLayout(LayoutKind.Sequential)] public struct POINT { public int x, y; }
    [StructLayout(LayoutKind.Sequential)] public struct SIZE { public int cx, cy; }
    [StructLayout(LayoutKind.Sequential, Pack = 1)]
    public struct BLENDFUNCTION {
        public byte BlendOp;
        public byte BlendFlags;
        public byte SourceConstantAlpha;
        public byte AlphaFormat;
    }

    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern IntPtr CreateWindowEx(int exStyle, string cls, string title, uint style, int x, int y, int w, int h, IntPtr parent, IntPtr menu, IntPtr inst, IntPtr param);
    [DllImport("user32.dll")] private static extern bool DestroyWindow(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr hWnd, int cmd);
    [DllImport("user32.dll")] private static extern bool IsWindow(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
    [DllImport("user32.dll")] private static extern bool SetWindowDisplayAffinity(IntPtr hWnd, uint affinity);
    [DllImport("user32.dll")] private static extern bool UpdateLayeredWindow(IntPtr hwnd, IntPtr hdcDst, ref POINT pptDst, ref SIZE psize, IntPtr hdcSrc, ref POINT pptSrc, int crKey, ref BLENDFUNCTION pblend, int dwFlags);
    [DllImport("user32.dll")] private static extern IntPtr GetDC(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);
    [DllImport("gdi32.dll")] private static extern IntPtr CreateCompatibleDC(IntPtr hDC);
    [DllImport("gdi32.dll")] private static extern bool DeleteDC(IntPtr hdc);
    [DllImport("gdi32.dll")] private static extern IntPtr SelectObject(IntPtr hDC, IntPtr hObject);
    [DllImport("gdi32.dll")] private static extern bool DeleteObject(IntPtr hObject);

    private static IntPtr _hwnd = IntPtr.Zero;
    private static bool _excludedFromCapture = false;
    private static int _lastLeft, _lastTop, _lastWidth, _lastHeight;
    private static string _lastText = "";
    private static string _lastTone = "normal";

    public static bool IsExcludedFromCapture { get { return _excludedFromCapture; } }
    public static bool IsActive { get { return _hwnd != IntPtr.Zero && IsWindow(_hwnd); } }

    public static void TemporarilyHideForCapture() {
        if (IsActive && !_excludedFromCapture) {
            ShowWindow(_hwnd, 0);
        }
    }

    public static void RestoreAfterCapture() {
        if (IsActive && !_excludedFromCapture) {
            ShowWindow(_hwnd, 4);
        }
    }

    public static void Hide() {
        if (_hwnd != IntPtr.Zero) {
            try { DestroyWindow(_hwnd); } catch { }
            _hwnd = IntPtr.Zero;
            _excludedFromCapture = false;
        }
    }

    private static GraphicsPath CreateRoundRect(float x, float y, float w, float h, float r) {
        var path = new GraphicsPath();
        float d = r * 2f;
        if (d > w) d = w;
        if (d > h) d = h;
        path.AddArc(x, y, d, d, 180, 90);
        path.AddArc(x + w - d, y, d, d, 270, 90);
        path.AddArc(x + w - d, y + h - d, d, d, 0, 90);
        path.AddArc(x, y + h - d, d, d, 90, 90);
        path.CloseFigure();
        return path;
    }

    public static void Render(int left, int top, int width, int height, string text, string tone, int markerLocalX, int markerLocalY) {
        if (width < 120 || height < 100) return;
        _lastLeft = left; _lastTop = top; _lastWidth = width; _lastHeight = height;
        if (!string.IsNullOrEmpty(text)) _lastText = text;
        if (!string.IsNullOrEmpty(tone)) _lastTone = tone;

        const int WS_EX_LAYERED = 0x00080000;
        const int WS_EX_TRANSPARENT = 0x00000020;
        const int WS_EX_TOPMOST = 0x00000008;
        const int WS_EX_TOOLWINDOW = 0x00000080;
        const int WS_EX_NOACTIVATE = 0x08000000;
        const uint WS_POPUP = 0x80000000;

        if (_hwnd == IntPtr.Zero || !IsWindow(_hwnd)) {
            _hwnd = CreateWindowEx(
                WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
                "STATIC", "GwrDingTalkHud", WS_POPUP,
                left, top, width, height,
                IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero
            );
            if (_hwnd == IntPtr.Zero) return;
            try { _excludedFromCapture = SetWindowDisplayAffinity(_hwnd, 0x00000011); } catch { _excludedFromCapture = false; }
        }

        Color primary = Color.FromArgb(99, 102, 241);
        Color secondary = Color.FromArgb(236, 72, 153);
        if (_lastTone == "success") {
            primary = Color.FromArgb(16, 185, 129);
            secondary = Color.FromArgb(52, 211, 153);
        } else if (_lastTone == "error") {
            primary = Color.FromArgb(239, 68, 68);
            secondary = Color.FromArgb(248, 113, 113);
        }

        using (var bmp = new Bitmap(width, height, PixelFormat.Format32bppPArgb))
        using (var g = Graphics.FromImage(bmp)) {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;

            float[] widths = new float[] { 14f, 9f, 5f, 2.2f };
            int[] alphas = new int[] { 20, 38, 76, 215 };
            for (int i = 0; i < widths.Length; i++) {
                float sw = widths[i];
                float inset = sw / 2f + 1f;
                Color c1 = Color.FromArgb(alphas[i], primary);
                Color c2 = Color.FromArgb(alphas[i], secondary);
                using (var layerBrush = new LinearGradientBrush(new Rectangle(0, 0, width, height), c1, c2, 35f))
                using (var pen = new Pen(layerBrush, sw))
                using (var borderPath = CreateRoundRect(inset, inset, width - inset * 2f, height - inset * 2f, 10f)) {
                    g.DrawPath(pen, borderPath);
                }
            }

            string display = string.IsNullOrEmpty(_lastText) ? "AI 周报助手正在自动填表..." : _lastText;
            using (var font = new Font("Microsoft YaHei UI", 10.5f, FontStyle.Bold)) {
                SizeF textSz = g.MeasureString(display, font);
                float pillW = Math.Min(width - 48f, Math.Max(260f, textSz.Width + 52f));
                float pillH = Math.Max(36f, textSz.Height + 14f);
                float pillX = (width - pillW) / 2f;
                float pillY = 14f;

                using (var shadowPath = CreateRoundRect(pillX, pillY + 2f, pillW, pillH, pillH / 2f))
                using (var shadowBr = new SolidBrush(Color.FromArgb(70, 0, 0, 0))) {
                    g.FillPath(shadowBr, shadowPath);
                }
                using (var pillPath = CreateRoundRect(pillX, pillY, pillW, pillH, pillH / 2f))
                using (var pillBg = new SolidBrush(Color.FromArgb(232, 18, 20, 28)))
                using (var pillBorder = new Pen(Color.FromArgb(150, primary), 1.4f)) {
                    g.FillPath(pillBg, pillPath);
                    g.DrawPath(pillBorder, pillPath);
                }

                float dotR = 5f;
                float dotX = pillX + 16f;
                float dotY = pillY + pillH / 2f - dotR;
                using (var glowDotBr = new SolidBrush(Color.FromArgb(80, primary))) {
                    g.FillEllipse(glowDotBr, dotX - 3f, dotY - 3f, (dotR + 3f) * 2f, (dotR + 3f) * 2f);
                }
                using (var dotBr = new SolidBrush(primary)) {
                    g.FillEllipse(dotBr, dotX, dotY, dotR * 2f, dotR * 2f);
                }

                using (var textBr = new SolidBrush(Color.FromArgb(248, 255, 255, 255))) {
                    var textRect = new RectangleF(dotX + 16f, pillY + (pillH - textSz.Height) / 2f, pillW - 40f, textSz.Height + 2f);
                    var sf = new StringFormat { Trimming = StringTrimming.EllipsisCharacter, FormatFlags = StringFormatFlags.NoWrap };
                    g.DrawString(display, font, textBr, textRect, sf);
                }
            }

            if (markerLocalX >= 0 && markerLocalY >= 0 && markerLocalX < width && markerLocalY < height) {
                using (var outerFill = new SolidBrush(Color.FromArgb(55, 236, 72, 153)))
                using (var outerPen = new Pen(Color.FromArgb(220, 236, 72, 153), 2.2f))
                using (var innerBr = new SolidBrush(Color.FromArgb(240, 255, 255, 255)))
                using (var coreBr = new SolidBrush(Color.FromArgb(245, 239, 68, 68))) {
                    g.FillEllipse(outerFill, markerLocalX - 20f, markerLocalY - 20f, 40f, 40f);
                    g.DrawEllipse(outerPen, markerLocalX - 20f, markerLocalY - 20f, 40f, 40f);
                    g.FillEllipse(innerBr, markerLocalX - 6f, markerLocalY - 6f, 12f, 12f);
                    g.FillEllipse(coreBr, markerLocalX - 4f, markerLocalY - 4f, 8f, 8f);
                }
            }

            IntPtr screenDc = GetDC(IntPtr.Zero);
            IntPtr memDc = CreateCompatibleDC(screenDc);
            IntPtr hBmp = bmp.GetHbitmap(Color.FromArgb(0));
            IntPtr old = SelectObject(memDc, hBmp);
            try {
                POINT ptDst = new POINT { x = left, y = top };
                SIZE sz = new SIZE { cx = width, cy = height };
                POINT ptSrc = new POINT { x = 0, y = 0 };
                BLENDFUNCTION blend = new BLENDFUNCTION { BlendOp = 0, BlendFlags = 0, SourceConstantAlpha = 255, AlphaFormat = 1 };
                UpdateLayeredWindow(_hwnd, screenDc, ref ptDst, ref sz, memDc, ref ptSrc, 0, ref blend, 2);
                ShowWindow(_hwnd, 4);
                SetWindowPos(_hwnd, new IntPtr(-1), left, top, width, height, 0x0010 | 0x0040);
            } finally {
                SelectObject(memDc, old);
                DeleteObject(hBmp);
                DeleteDC(memDc);
                ReleaseDC(IntPtr.Zero, screenDc);
            }
        }
    }

    public static void PulseMarker(int markerLocalX, int markerLocalY) {
        if (!IsActive) return;
        Render(_lastLeft, _lastTop, _lastWidth, _lastHeight, _lastText, _lastTone, markerLocalX, markerLocalY);
    }
}
"@

[GwrDesktopWin32]::Initialize()
try {
    [Windows.Automation.ClientSettings]::RegisterClientSideProviders(
        [Windows.Automation.UIAutomationClientSideProviders]::ClientSideProviderDescriptionTable
    )
} catch {}

# 缓存最近一次读取的 UIA 元素，供 click_element 按 index 快速调用
$script:ElementCache = @{}

# 延迟初始化的 WinRT 离线 OCR 引擎（Windows 10/11 原生内置，零外部依赖）
$script:WinRtOcrInitDone = $false
$script:WinRtOcrAvailable = $false
$script:WinRtOcrEngine = $null
$script:WinRtAsTaskGeneric = $null

function Initialize-WinRtOcr {
    if ($script:WinRtOcrInitDone) { return $script:WinRtOcrAvailable }
    $script:WinRtOcrInitDone = $true
    try {
        Add-Type -AssemblyName System.Runtime.WindowsRuntime
        [void][Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]
        [void][Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType=WindowsRuntime]
        [void][Windows.Graphics.Imaging.SoftwareBitmap, Windows.Foundation, ContentType=WindowsRuntime]
        [void][Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Foundation, ContentType=WindowsRuntime]
        [void][Windows.Storage.Streams.DataWriter, Windows.Foundation, ContentType=WindowsRuntime]
        [void][Windows.Globalization.Language, Windows.Foundation, ContentType=WindowsRuntime]

        $asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
            $_.Name -eq "AsTask" -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -like "IAsyncOperation*"
        }) | Select-Object -First 1
        if ($null -eq $asTask) { return $false }
        $script:WinRtAsTaskGeneric = $asTask

        # 优先简体中文识别器（内置拉丁字母与数字），回退到用户系统语言
        $engine = $null
        try {
            $zhLang = [Windows.Globalization.Language]::new("zh-Hans-CN")
            if ([Windows.Media.Ocr.OcrEngine]::IsLanguageSupported($zhLang)) {
                $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($zhLang)
            }
        } catch {}
        if ($null -eq $engine) {
            $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
        }
        if ($null -eq $engine) {
            $langs = @([Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages)
            if ($langs.Count -gt 0) {
                $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($langs[0])
            }
        }
        if ($null -ne $engine) {
            $script:WinRtOcrEngine = $engine
            $script:WinRtOcrAvailable = $true
        }
    } catch {
        $script:WinRtOcrAvailable = $false
    }
    return $script:WinRtOcrAvailable
}

function Await-WinRtAsync($AsyncOp, $ResultType) {
    $task = $script:WinRtAsTaskGeneric.MakeGenericMethod($ResultType).Invoke($null, @($AsyncOp))
    $task.Wait()
    return $task.Result
}

function Join-OcrWordGroup($Words) {
    if ($null -eq $Words -or $Words.Count -eq 0) { return "" }
    $sb = New-Object System.Text.StringBuilder
    $prevAscii = $false
    for ($i = 0; $i -lt $Words.Count; $i++) {
        $t = ([string]$Words[$i].Text).Trim()
        if ([string]::IsNullOrEmpty($t)) { continue }
        $startsAscii = $t -match '^[A-Za-z0-9]'
        $endsAscii = $t -match '[A-Za-z0-9]$'
        if ($sb.Length -gt 0 -and $prevAscii -and $startsAscii) {
            [void]$sb.Append(' ')
        }
        [void]$sb.Append($t)
        $prevAscii = $endsAscii
    }
    return $sb.ToString().Trim()
}

function Invoke-WinRtOcr([System.Drawing.Bitmap]$Bitmap, [int]$MaxElements = 180) {
    if (-not (Initialize-WinRtOcr)) { return @() }
    $ms = $null
    $ras = $null
    $writer = $null
    $sbmp = $null
    try {
        # 对桌面界面（长边 <= 2200px）用 2.0x 高质量双三次放大喂给 WinRT OCR，
        # 实测钉钉表格细字「删除」「请输入」「0-100」等识别率提升至接近 100%，随后坐标精确还原。
        $origW = [int][Math]::Max(1, $Bitmap.Width)
        $origH = [int][Math]::Max(1, $Bitmap.Height)
        $longEdge = [double][Math]::Max($origW, $origH)
        $scale = if ($longEdge -le 2200) { 2.0 } elseif ($longEdge -gt 2800) { 2600.0 / $longEdge } else { 1.25 }
        $ocrBmp = $Bitmap
        $resized = $null
        if ([Math]::Abs($scale - 1.0) -gt 0.01) {
            $rw = [int][Math]::Max(1, [Math]::Round($origW * $scale))
            $rh = [int][Math]::Max(1, [Math]::Round($origH * $scale))
            $resized = New-Object System.Drawing.Bitmap $rw, $rh
            $g = [System.Drawing.Graphics]::FromImage($resized)
            try {
                $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
                $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
                $destRect = New-Object System.Drawing.Rectangle 0, 0, $rw, $rh
                $srcRect = New-Object System.Drawing.Rectangle 0, 0, $origW, $origH
                $g.DrawImage($Bitmap, $destRect, $srcRect, [System.Drawing.GraphicsUnit]::Pixel)
            } finally {
                $g.Dispose()
            }
            $ocrBmp = $resized
        }
        try {
            $ms = New-Object System.IO.MemoryStream
            $ocrBmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
            $bytes = $ms.ToArray()
        } finally {
            if ($null -ne $resized) { $resized.Dispose() }
        }

        $ras = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
        $writer = New-Object Windows.Storage.Streams.DataWriter($ras.GetOutputStreamAt(0))
        $writer.WriteBytes($bytes)
        [void](Await-WinRtAsync ($writer.StoreAsync()) ([UInt32]))
        $writer.Dispose()
        $writer = $null

        $decoder = Await-WinRtAsync ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($ras)) ([Windows.Graphics.Imaging.BitmapDecoder])
        $sbmp = Await-WinRtAsync ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
        $ocrRes = Await-WinRtAsync ($script:WinRtOcrEngine.RecognizeAsync($sbmp)) ([Windows.Media.Ocr.OcrResult])

        $invScale = 1.0 / $scale
        $results = New-Object System.Collections.Generic.List[object]

        foreach ($line in $ocrRes.Lines) {
            $words = @($line.Words)
            if ($words.Count -eq 0) { continue }
            # 按水平间隙把同行跨表格列（例如「1 | 请输入 | 0-100 | 删除」）切分成独立可点击单元格块
            $sortedWords = @($words | Sort-Object { $_.BoundingRect.X })
            $groups = New-Object System.Collections.Generic.List[object]
            $curGroup = New-Object System.Collections.Generic.List[object]
            $curGroup.Add($sortedWords[0])
            for ($wi = 1; $wi -lt $sortedWords.Count; $wi++) {
                $prevW = $sortedWords[$wi - 1]
                $currW = $sortedWords[$wi]
                $prevRight = $prevW.BoundingRect.X + $prevW.BoundingRect.Width
                $gap = $currW.BoundingRect.X - $prevRight
                $refHeight = [Math]::Max($prevW.BoundingRect.Height, $currW.BoundingRect.Height)
                $splitThreshold = [Math]::Max(24.0, $refHeight * 1.45)
                if ($gap -gt $splitThreshold) {
                    $groups.Add($curGroup)
                    $curGroup = New-Object System.Collections.Generic.List[object]
                }
                $curGroup.Add($currW)
            }
            $groups.Add($curGroup)

            foreach ($grp in $groups) {
                $text = Join-OcrWordGroup $grp
                if ([string]::IsNullOrWhiteSpace($text)) { continue }
                $minX = [double]::PositiveInfinity
                $minY = [double]::PositiveInfinity
                $maxX = [double]::NegativeInfinity
                $maxY = [double]::NegativeInfinity
                foreach ($w in $grp) {
                    $r = $w.BoundingRect
                    if ($r.X -lt $minX) { $minX = $r.X }
                    if ($r.Y -lt $minY) { $minY = $r.Y }
                    if (($r.X + $r.Width) -gt $maxX) { $maxX = $r.X + $r.Width }
                    if (($r.Y + $r.Height) -gt $maxY) { $maxY = $r.Y + $r.Height }
                }
                $left = [int][Math]::Max(0, [Math]::Round($minX * $invScale))
                $top = [int][Math]::Max(0, [Math]::Round($minY * $invScale))
                $right = [int][Math]::Min($origW, [Math]::Round($maxX * $invScale))
                $bottom = [int][Math]::Min($origH, [Math]::Round($maxY * $invScale))
                if (($right - $left) -lt 4 -or ($bottom - $top) -lt 4) { continue }
                $results.Add([pscustomobject]@{
                    source      = "ocr"
                    label       = $text
                    value       = ""
                    controlType = "OcrText"
                    clickable   = $true
                    editable    = $false
                    focused     = $false
                    isDialog    = $false
                    isEnabled   = $true
                    uiaIndex    = $null
                    states      = @()
                    bounds      = [pscustomobject]@{ left = $left; top = $top; right = $right; bottom = $bottom }
                    center      = [pscustomobject]@{
                        localX = [int][Math]::Round(($left + $right) / 2.0)
                        localY = [int][Math]::Round(($top + $bottom) / 2.0)
                    }
                })
                if ($results.Count -ge $MaxElements) { break }
            }
            if ($results.Count -ge $MaxElements) { break }
        }
        return @($results.ToArray())
    } catch {
        return @()
    } finally {
        if ($null -ne $writer) { try { $writer.Dispose() } catch {} }
        if ($null -ne $sbmp) { try { $sbmp.Dispose() } catch {} }
        if ($null -ne $ras) { try { $ras.Dispose() } catch {} }
        if ($null -ne $ms) { try { $ms.Dispose() } catch {} }
    }
}

# 像素级几何+局部 2.8x 超分 OCR 双重定位钉钉表单右侧 3 格纯白悬浮工具条（第 2 格即「清除草稿 / 导入上篇」）
function Inspect-DingTalkFloatingToolbar([System.Drawing.Bitmap]$Bitmap) {
    $w = $Bitmap.Width
    $h = $Bitmap.Height
    if ($w -lt 600 -or $h -lt 400) { return $null }

    $xScanLeft = [int]($w * 0.56)
    $xScanRight = [Math]::Min([int]($w * 0.98), $w - 24)
    $yScanStart = [int]($h * 0.13)
    $yScanEnd = [int]($h * 0.44)

    # 从右向左扫描浅灰背景区，第一个遇到的独立纯白圆角卡片（宽 42..115px、高 120..260px）100% 即为 3 格悬浮工具卡片！
    $cardRight = -1
    $cardLeft = -1
    for ($x = $xScanRight; $x -ge $xScanLeft; $x -= 2) {
        $whiteRun = 0
        for ($y = $yScanStart; $y -lt $yScanEnd; $y += 3) {
            $c = $Bitmap.GetPixel($x, $y)
            if ($c.R -ge 254 -and $c.G -ge 254 -and $c.B -ge 254) { $whiteRun++ }
        }
        if ($whiteRun -ge 25) {
            if ($cardRight -lt 0) { $cardRight = $x }
            $cardLeft = $x
        } elseif ($cardRight -gt 0 -and ($cardRight - $cardLeft) -ge 36) {
            # 遇到卡片左侧的灰色沟槽即停止，绝不跨入左侧主表单白纸
            break
        } elseif ($cardRight -gt 0) {
            # 极窄噪点重置继续往左找
            $cardRight = -1
            $cardLeft = -1
        }
    }

    if ($cardRight -lt 0 -or $cardLeft -lt 0) { return $null }
    $minX = $cardLeft
    $maxX = $cardRight

    # 在 [minX..maxX] 内精确测量卡片上下纯白边界
    $midSampleX = [int](($minX + $maxX) / 2)
    $minY = 99999; $maxY = -1
    for ($y = $yScanStart; $y -lt $yScanEnd; $y += 2) {
        $rowWhite = 0
        for ($sx = $minX + 6; $sx -le $maxX - 6; $sx += 6) {
            $c = $Bitmap.GetPixel($sx, $y)
            if ($c.R -ge 254 -and $c.G -ge 254 -and $c.B -ge 254) { $rowWhite++ }
        }
        if ($rowWhite -ge 3) {
            if ($y -lt $minY) { $minY = $y }
            if ($y -gt $maxY) { $maxY = $y }
        }
    }

    $cardW = $maxX - $minX
    $cardH = $maxY - $minY
    if ($cardW -lt 36 -or $cardW -gt 130 -or $cardH -lt 110 -or $cardH -gt 280) { return $null }

    $midX = [int][Math]::Round(($minX + $maxX) / 2.0)
    $midY = [int][Math]::Round(($minY + $maxY) / 2.0)

    $cardText = ""
    if (Initialize-WinRtOcr) {
        $pad = 6
        $cx = [Math]::Max(0, $minX - $pad)
        $cy = [Math]::Max(0, $minY - $pad)
        $cw = [Math]::Min($w - $cx, $cardW + $pad * 2)
        $ch = [Math]::Min($h - $cy, $cardH + $pad * 2)
        $scale = 2.8
        $ow = [int][Math]::Max(1, [Math]::Round($cw * $scale))
        $oh = [int][Math]::Max(1, [Math]::Round($ch * $scale))
        $cropBmp = New-Object System.Drawing.Bitmap $ow, $oh
        $g = [System.Drawing.Graphics]::FromImage($cropBmp)
        $ms = $null; $ras = $null; $writer = $null; $sbmp = $null
        try {
            $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
            $destR = New-Object System.Drawing.Rectangle 0, 0, $ow, $oh
            $srcR = New-Object System.Drawing.Rectangle $cx, $cy, $cw, $ch
            $g.DrawImage($Bitmap, $destR, $srcR, [System.Drawing.GraphicsUnit]::Pixel)
            $ms = New-Object System.IO.MemoryStream
            $cropBmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
            $bytes = $ms.ToArray()
            $ras = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
            $writer = New-Object Windows.Storage.Streams.DataWriter($ras.GetOutputStreamAt(0))
            $writer.WriteBytes($bytes)
            [void](Await-WinRtAsync ($writer.StoreAsync()) ([UInt32]))
            $writer.Dispose(); $writer = $null
            $decoder = Await-WinRtAsync ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($ras)) ([Windows.Graphics.Imaging.BitmapDecoder])
            $sbmp = Await-WinRtAsync ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
            $ocrRes = Await-WinRtAsync ($script:WinRtOcrEngine.RecognizeAsync($sbmp)) ([Windows.Media.Ocr.OcrResult])
            $cardText = ($ocrRes.Text -replace '\s+', '')
        } catch {} finally {
            if ($null -ne $writer) { try { $writer.Dispose() } catch {} }
            if ($null -ne $sbmp) { try { $sbmp.Dispose() } catch {} }
            if ($null -ne $ras) { try { $ras.Dispose() } catch {} }
            if ($null -ne $ms) { try { $ms.Dispose() } catch {} }
            $g.Dispose()
            $cropBmp.Dispose()
        }
    }

    $hasClear = $cardText -match '清|除|草|稿'
    $hasImport = (-not $hasClear) -and ($cardText -match '导|入|上|篇')
    # 必须识别出悬浮工具栏专属关键字才返回，彻底杜绝只读列表预览页右侧白边假阳性
    if ((-not $hasClear) -and (-not $hasImport) -and ($cardText -notmatch '工作|回顾|模板|二维')) {
        return $null
    }
    return [pscustomobject]@{
        cardBounds     = [pscustomobject]@{ left = $minX; top = $minY; right = $maxX; bottom = $maxY }
        middlePoint    = [pscustomobject]@{ localX = $midX; localY = $midY }
        text           = $cardText
        hasClearDraft  = [bool]$hasClear
        hasImportPrev  = [bool]$hasImport
    }
}

function Op-UpdateHud($Op) {
    $w = Resolve-OpWindow $Op
    if ($w.info.isMinimized -or $w.info.width -le 0 -or $w.info.height -le 0) {
        return [pscustomobject]@{ ok = $true; shown = $false }
    }
    $text = if ($null -ne $Op.text) { [string]$Op.text } else { "" }
    $tone = if ($null -ne $Op.tone) { [string]$Op.tone } else { "normal" }
    $mx = if ($null -ne $Op.markerLocalX) { [int][Math]::Round([double]$Op.markerLocalX) } else { -1 }
    $my = if ($null -ne $Op.markerLocalY) { [int][Math]::Round([double]$Op.markerLocalY) } else { -1 }
    [GwrOverlayHud]::Render($w.info.left, $w.info.top, $w.info.width, $w.info.height, $text, $tone, $mx, $my)
    return [pscustomobject]@{ ok = $true; shown = $true; excludedFromCapture = [GwrOverlayHud]::IsExcludedFromCapture }
}

function Op-HideHud {
    [GwrOverlayHud]::Hide()
    return [pscustomobject]@{ ok = $true }
}

function Annotate-AndEncodeBitmapJpeg([System.Drawing.Bitmap]$Source, $Elements, [int]$MaxEdge, [int]$Quality) {
    $origW = [int][Math]::Max(1, $Source.Width)
    $origH = [int][Math]::Max(1, $Source.Height)
    $longEdge = [double][Math]::Max($origW, $origH)
    $scale = if ($MaxEdge -gt 0 -and $longEdge -gt $MaxEdge) { $MaxEdge / $longEdge } else { 1.0 }
    $outW = [int][Math]::Max(1, [Math]::Round($origW * $scale))
    $outH = [int][Math]::Max(1, [Math]::Round($origH * $scale))

    $canvasBmp = New-Object System.Drawing.Bitmap $outW, $outH
    $g = [System.Drawing.Graphics]::FromImage($canvasBmp)
    $pen = $null
    $bgBrush = $null
    $textBrush = $null
    $font = $null
    try {
        $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBilinear
        $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
        $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
        $destRect = New-Object System.Drawing.Rectangle 0, 0, $outW, $outH
        $srcRect = New-Object System.Drawing.Rectangle 0, 0, $origW, $origH
        $g.DrawImage($Source, $destRect, $srcRect, [System.Drawing.GraphicsUnit]::Pixel)

        if ($null -ne $Elements -and @($Elements).Count -gt 0) {
            $pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(230, 220, 38, 38)), 2.0
            $bgBrush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(230, 220, 38, 38))
            $textBrush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::White)
            $font = New-Object System.Drawing.Font ("Segoe UI", 9.5, [System.Drawing.FontStyle]::Bold)

            foreach ($el in @($Elements)) {
                $b = $el.bounds
                if ($null -eq $b) { continue }
                $rx = [float]($b.left * $scale)
                $ry = [float]($b.top * $scale)
                $rw = [float][Math]::Max(6.0, ($b.right - $b.left) * $scale)
                $rh = [float][Math]::Max(6.0, ($b.bottom - $b.top) * $scale)
                $g.DrawRectangle($pen, $rx, $ry, $rw, $rh)

                $tag = [string]$el.index
                $sz = $g.MeasureString($tag, $font)
                $bw = [float][Math]::Max(16.0, $sz.Width + 4.0)
                $bh = [float][Math]::Max(14.0, $sz.Height)
                $tagX = [float][Math]::Max(0.0, [Math]::Min($outW - $bw, $rx))
                $tagY = [float][Math]::Max(0.0, $ry - $bh)
                if ($ry -lt $bh + 2) { $tagY = [float][Math]::Min($outH - $bh, $ry) }
                $g.FillRectangle($bgBrush, $tagX, $tagY, $bw, $bh)
                $g.DrawString($tag, $font, $textBrush, ($tagX + 2.0), $tagY)
            }
        }
        return (Encode-BitmapJpeg $canvasBmp 0 $Quality)
    } finally {
        if ($null -ne $font) { $font.Dispose() }
        if ($null -ne $textBrush) { $textBrush.Dispose() }
        if ($null -ne $bgBrush) { $bgBrush.Dispose() }
        if ($null -ne $pen) { $pen.Dispose() }
        $g.Dispose()
        $canvasBmp.Dispose()
    }
}

function Test-IsIconFontNoise([string]$Text) {
    if ([string]::IsNullOrWhiteSpace($Text)) { return $true }
    $t = $Text.Trim()
    # 过滤 Qt/Electron 图标字体私有区字符（U+E000..U+F8FF）及纯空白标点
    $cleaned = [regex]::Replace($t, '[\uE000-\uF8FF\s]+', '')
    return [string]::IsNullOrEmpty($cleaned)
}

function Fuse-ObservedElements($UiaRaw, $OcrRaw, [int]$WinWidth, [int]$WinHeight, [int]$MaxElements = 140) {
    $merged = New-Object System.Collections.Generic.List[object]
    $winArea = [double][Math]::Max(1, $WinWidth * $WinHeight)

    # 严格过滤 UIA 容器噪音：只保留有意义文本控件、真实 Edit 输入框或弹窗按钮（剔除 Qt 空 Group/Custom/ListItem/图标乱码）
    $containerTypes = @("Group", "Pane", "Custom", "Window", "Document", "List", "ListItem", "Thumb", "Image", "ScrollBar", "Header", "Separator", "ToolBar", "TitleBar")
    $chromeLabels = @("最小化", "最大化", "还原", "关闭", "钉钉")
    foreach ($u in @($UiaRaw)) {
        if ($null -eq $u.bounds) { continue }
        $w = $u.bounds.right - $u.bounds.left
        $h = $u.bounds.bottom - $u.bounds.top
        if ($w -lt 6 -or $h -lt 6) { continue }
        $areaRatio = ($w * $h) / $winArea
        if ($areaRatio -gt 0.45 -and -not $u.editable) { continue }

        $label = ([string]$u.label).Trim()
        $val = ([string]$u.value).Trim()
        $ct = ([string]$u.controlType).Trim()
        $hasRealText = (-not (Test-IsIconFontNoise $label)) -or (-not (Test-IsIconFontNoise $val))

        # 窗口顶部系统标题栏按钮（y < 42）不占元素名额，避免干扰模型
        if (-not $u.isDialog -and $u.bounds.bottom -le 42 -and ($chromeLabels -contains $label -or -not $hasRealText)) { continue }
        # 空文本或纯图标字体的非输入框容器一律丢弃
        if (-not $hasRealText -and -not $u.editable) { continue }
        # 即使有文本，大面积容器或纯包装节点交给内部子节点/OCR 表达
        if (($containerTypes -contains $ct) -and -not $u.editable -and -not $u.isDialog -and -not $hasRealText) { continue }

        $merged.Add($u)
        if ($merged.Count -ge $MaxElements) { break }
    }

    # 再用全量 OCR 补盲：中心被已有小尺寸 UIA 控件覆盖时跳过，否则完整收录（WebView 表单主力）
    foreach ($o in @($OcrRaw)) {
        if ($merged.Count -ge $MaxElements) { break }
        if (Test-IsIconFontNoise $o.label) { continue }
        $ob = $o.bounds
        $ocx = $o.center.localX
        $ocy = $o.center.localY
        $oArea = [double][Math]::Max(1, ($ob.right - $ob.left) * ($ob.bottom - $ob.top))
        $covered = $false
        foreach ($existing in $merged) {
            $eb = $existing.bounds
            $eArea = [double][Math]::Max(1, ($eb.right - $eb.left) * ($eb.bottom - $eb.top))
            $ix1 = [Math]::Max($ob.left, $eb.left)
            $iy1 = [Math]::Max($ob.top, $eb.top)
            $ix2 = [Math]::Min($ob.right, $eb.right)
            $iy2 = [Math]::Min($ob.bottom, $eb.bottom)
            $inter = if ($ix2 -gt $ix1 -and $iy2 -gt $iy1) { [double](($ix2 - $ix1) * ($iy2 - $iy1)) } else { 0.0 }
            $minArea = [Math]::Min($oArea, $eArea)
            if ($minArea -gt 0 -and ($inter / $minArea) -gt 0.6) {
                if ($existing.source -eq "ocr" -or $eArea -le ($oArea * 3.5) -or $existing.label -eq $o.label) {
                    $covered = $true
                    break
                }
            }
            if ($existing.label -eq $o.label -and [Math]::Abs($existing.center.localX - $ocx) -lt 10 -and [Math]::Abs($existing.center.localY - $ocy) -lt 10) {
                $covered = $true
                break
            }
        }
        if (-not $covered) {
            $merged.Add($o)
        }
    }

    # 按阅读顺序（每 18px 行为桶，同桶内从左到右）排序并统一从 1 开始编号
    $ordered = @($merged.ToArray() | Sort-Object @{ Expression = { [int][Math]::Floor($_.bounds.top / 18.0) } }, @{ Expression = { $_.bounds.left } })
    $numbered = New-Object System.Collections.Generic.List[object]
    for ($i = 0; $i -lt $ordered.Count; $i++) {
        $item = $ordered[$i]
        $numbered.Add([pscustomobject]@{
            index       = $i + 1
            source      = $item.source
            label       = $item.label
            value       = $item.value
            controlType = $item.controlType
            clickable   = [bool]$item.clickable
            editable    = [bool]$item.editable
            focused     = [bool]$item.focused
            isDialog    = [bool]$item.isDialog
            isEnabled   = [bool]$item.isEnabled
            uiaIndex    = $item.uiaIndex
            states      = @($item.states)
            bounds      = $item.bounds
            center      = $item.center
        })
    }
    return @($numbered.ToArray())
}

function Get-ProcessNameSafe([uint32]$ProcessId) {
    try {
        return (Get-Process -Id $ProcessId -ErrorAction Stop).ProcessName
    } catch {
        return ""
    }
}

function Get-WindowInfoObject([IntPtr]$Hwnd) {
    if ($Hwnd -eq [IntPtr]::Zero -or -not [GwrDesktopWin32]::IsWindow($Hwnd)) {
        throw "窗口句柄无效或已关闭"
    }
    $pidOut = [uint32]0
    [void][GwrDesktopWin32]::GetWindowThreadProcessId($Hwnd, [ref]$pidOut)
    $rect = New-Object GwrDesktopWin32+RECT
    [void][GwrDesktopWin32]::GetWindowRect($Hwnd, [ref]$rect)
    $dpi = [GwrDesktopWin32]::GetDpiSafe($Hwnd)
    [pscustomobject]@{
        windowId    = [int64]$Hwnd
        pid         = [int]$pidOut
        processName = Get-ProcessNameSafe $pidOut
        title       = [GwrDesktopWin32]::GetTitle($Hwnd)
        left        = [int]$rect.Left
        top         = [int]$rect.Top
        width       = [int][Math]::Max(0, $rect.Right - $rect.Left)
        height      = [int][Math]::Max(0, $rect.Bottom - $rect.Top)
        dpi         = [int]$dpi
        dpiScale    = [Math]::Round($dpi / 96.0, 4)
        isMinimized = [bool][GwrDesktopWin32]::IsIconic($Hwnd)
    }
}

function Assert-TargetForeground([IntPtr]$TargetHwnd, [uint32]$TargetPid, [string]$ExpectedProcess) {
    $fg = [GwrDesktopWin32]::GetForegroundWindow()
    if ($fg -eq [IntPtr]::Zero) {
        throw "window_not_focused: 当前无前台窗口，已中止操作"
    }
    $fgPid = [uint32]0
    [void][GwrDesktopWin32]::GetWindowThreadProcessId($fg, [ref]$fgPid)
    $fgName = Get-ProcessNameSafe $fgPid
    if (-not [string]::IsNullOrWhiteSpace($ExpectedProcess)) {
        if ($fgName -ine $ExpectedProcess) {
            throw "window_not_focused: 前台窗口不是 $ExpectedProcess（当前前台：$fgName），已立即中止操作"
        }
        return
    }
    if (-not [GwrDesktopWin32]::IsForegroundOwnedBy($TargetHwnd, $TargetPid)) {
        throw "window_not_focused: 前台窗口已切换为 $fgName（非目标窗口），已立即中止操作"
    }
}

function Ensure-TargetForeground([IntPtr]$TargetHwnd, [uint32]$TargetPid, [string]$ExpectedProcess, [bool]$BringToFront) {
    if ($BringToFront) {
        [void][GwrDesktopWin32]::BringToFront($TargetHwnd)
        $deadline = [DateTime]::UtcNow.AddMilliseconds(450)
        while ([DateTime]::UtcNow -lt $deadline) {
            if ([GwrDesktopWin32]::IsForegroundOwnedBy($TargetHwnd, $TargetPid)) { break }
            Start-Sleep -Milliseconds 30
        }
    }
    Assert-TargetForeground $TargetHwnd $TargetPid $ExpectedProcess
}

function Set-ClipboardUtf8([string]$Text) {
    $lastErr = $null
    for ($attempt = 0; $attempt -lt 5; $attempt++) {
        try {
            if ([string]::IsNullOrEmpty($Text)) {
                [System.Windows.Forms.Clipboard]::Clear()
            } else {
                [System.Windows.Forms.Clipboard]::SetText($Text, [System.Windows.Forms.TextDataFormat]::UnicodeText)
            }
            return
        } catch {
            $lastErr = $_
            Start-Sleep -Milliseconds 35
        }
    }
    throw "写入剪贴板失败：$($lastErr.Exception.Message)"
}

function Resolve-VirtualKey([string]$Key) {
    $k = $Key.Trim().ToLowerInvariant()
    switch ($k) {
        "enter"     { return [uint16]0x0D }
        "return"    { return [uint16]0x0D }
        "tab"       { return [uint16]0x09 }
        "escape"    { return [uint16]0x1B }
        "esc"       { return [uint16]0x1B }
        "backspace" { return [uint16]0x08 }
        "delete"    { return [uint16]0x2E }
        "space"     { return [uint16]0x20 }
        "left"      { return [uint16]0x25 }
        "up"        { return [uint16]0x26 }
        "right"     { return [uint16]0x27 }
        "down"      { return [uint16]0x28 }
        "home"      { return [uint16]0x24 }
        "end"       { return [uint16]0x23 }
        "pageup"    { return [uint16]0x21 }
        "pagedown"  { return [uint16]0x22 }
        default {
            if ($k.Length -eq 1) {
                $ch = [char]$k.ToUpperInvariant()[0]
                if (($ch -ge 'A' -and $ch -le 'Z') -or ($ch -ge '0' -and $ch -le '9')) {
                    return [uint16][int]$ch
                }
            }
            throw "不支持的按键：$Key"
        }
    }
}

function Encode-BitmapJpeg([System.Drawing.Bitmap]$Source, [int]$MaxEdge, [int]$Quality) {
    $origW = [int][Math]::Max(1, $Source.Width)
    $origH = [int][Math]::Max(1, $Source.Height)
    $longEdge = [double][Math]::Max($origW, $origH)
    $scale = if ($MaxEdge -gt 0 -and $longEdge -gt $MaxEdge) { $MaxEdge / $longEdge } else { 1.0 }
    $outW = [int][Math]::Max(1, [Math]::Round($origW * $scale))
    $outH = [int][Math]::Max(1, [Math]::Round($origH * $scale))

    $resized = $null
    $g = $null
    $ms = $null
    $params = $null
    try {
        $target = $Source
        if ($outW -ne $origW -or $outH -ne $origH) {
            $resized = New-Object System.Drawing.Bitmap $outW, $outH
            $g = [System.Drawing.Graphics]::FromImage($resized)
            $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBilinear
            $destRect = New-Object System.Drawing.Rectangle 0, 0, $outW, $outH
            $srcRect = New-Object System.Drawing.Rectangle 0, 0, $origW, $origH
            $g.DrawImage($Source, $destRect, $srcRect, [System.Drawing.GraphicsUnit]::Pixel)
            $target = $resized
        }
        $ms = New-Object System.IO.MemoryStream
        $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() |
            Where-Object { $_.FormatID -eq [System.Drawing.Imaging.ImageFormat]::Jpeg.Guid } |
            Select-Object -First 1
        $params = New-Object System.Drawing.Imaging.EncoderParameters 1
        $params.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), ([long]$Quality)
        $target.Save($ms, $codec, $params)
        $bytes = $ms.ToArray()
        $sha = [System.Security.Cryptography.SHA256]::Create()
        try {
            $hashHex = ([BitConverter]::ToString($sha.ComputeHash($bytes)) -replace "-", "").ToLowerInvariant()
        } finally {
            $sha.Dispose()
        }
        return [pscustomobject]@{
            base64 = [Convert]::ToBase64String($bytes)
            width  = $outW
            height = $outH
            sha256 = $hashHex
        }
    } finally {
        if ($null -ne $params) { $params.Dispose() }
        if ($null -ne $ms) { $ms.Dispose() }
        if ($null -ne $g) { $g.Dispose() }
        if ($null -ne $resized) { $resized.Dispose() }
    }
}

function Op-ListWindows($Op) {
    $filterName = if ($null -ne $Op.processName) { ([string]$Op.processName).Trim() } else { "" }
    $list = New-Object System.Collections.Generic.List[object]
    $hwnds = [GwrDesktopWin32]::ListTopLevelWindows(0)
    foreach ($hwnd in $hwnds) {
        try {
            $info = Get-WindowInfoObject $hwnd
            if (-not [string]::IsNullOrWhiteSpace($filterName) -and $info.processName -ine $filterName) { continue }
            $list.Add($info)
        } catch {}
    }
    return [pscustomobject]@{ ok = $true; windows = @($list.ToArray()) }
}

function Find-VisibleDingTalkWindow($Procs) {
    $best = $null
    $bestScore = -1L
    $fallback = $null
    $fallbackArea = -1L
    $fgHwnd = [GwrDesktopWin32]::GetForegroundWindow()
    foreach ($p in $Procs) {
        $hwnds = @([GwrDesktopWin32]::ListTopLevelWindows([int]$p.Id))
        if ($hwnds.Count -eq 0 -and $p.MainWindowHandle -ne 0) {
            $hwnds = @([IntPtr]$p.MainWindowHandle)
        }
        foreach ($hwnd in $hwnds) {
            if ($hwnd -eq [IntPtr]::Zero) { continue }
            try {
                $info = Get-WindowInfoObject $hwnd
                # 严格过滤 322x776 这类窄小通知/名片/托盘浮窗，防止绑定到随时自动关闭的临时小窗
                if ($info.width -lt 420 -or $info.height -lt 320) { continue }
                $area = [int64]$info.width * [int64]$info.height
                if ($info.width -lt 580 -or $info.height -lt 420) {
                    if ($area -gt $fallbackArea) {
                        $fallbackArea = $area
                        $fallback = $info
                    }
                    continue
                }
                # 优先选择独立「钉钉日志」窗口或当前前台激活的钉钉大窗口，其次按窗口面积选择主窗口
                $titleStr = [string]$info.title
                $bonus = 0L
                if ($titleStr -match '日志') { $bonus += 500000000L }
                if ($hwnd -eq $fgHwnd) { $bonus += 150000000L }
                $score = $bonus + $area
                if ($score -gt $bestScore) {
                    $bestScore = $score
                    $best = $info
                }
            } catch {}
        }
    }
    if ($null -ne $best) { return $best }
    return $fallback
}

function Resolve-DingTalkExePath($Procs) {
    foreach ($p in $Procs) {
        try {
            $path = $p.MainModule.FileName
            if (-not [string]::IsNullOrWhiteSpace($path) -and (Test-Path -LiteralPath $path)) {
                return $path
            }
        } catch {}
    }
    try {
        $cim = Get-CimInstance Win32_Process -Filter "Name='DingTalk.exe'" -ErrorAction SilentlyContinue |
            Where-Object { -not [string]::IsNullOrWhiteSpace($_.ExecutablePath) } |
            Select-Object -First 1
        if ($null -ne $cim -and (Test-Path -LiteralPath $cim.ExecutablePath)) {
            return [string]$cim.ExecutablePath
        }
    } catch {}
    return $null
}

function Op-FindDingTalk {
    $procs = @(Get-Process -Name "DingTalk" -ErrorAction SilentlyContinue)
    if ($procs.Count -eq 0) {
        throw "未找到正在运行的钉钉进程（DingTalk），请先打开钉钉桌面客户端"
    }
    $best = Find-VisibleDingTalkWindow $procs
    if ($null -ne $best) {
        return [pscustomobject]@{ ok = $true; window = $best }
    }

    # 钉钉缩在系统托盘时：先尝试用 Win32 ShowWindow/SetForegroundWindow 恢复隐藏的主窗口（不点托盘图标）
    foreach ($p in $procs) {
        $hiddenHwnd = [GwrDesktopWin32]::FindHiddenMainWindowForProcess([uint32]$p.Id)
        if ($hiddenHwnd -ne [IntPtr]::Zero) {
            [void][GwrDesktopWin32]::RestoreAndShow($hiddenHwnd)
        }
    }
    Start-Sleep -Milliseconds 350
    $procs = @(Get-Process -Name "DingTalk" -ErrorAction SilentlyContinue)
    $best = Find-VisibleDingTalkWindow $procs
    if ($null -ne $best) {
        [void][GwrDesktopWin32]::BringToFront([IntPtr][int64]$best.windowId)
        Start-Sleep -Milliseconds 150
        return [pscustomobject]@{ ok = $true; window = (Get-WindowInfoObject ([IntPtr][int64]$best.windowId)) }
    }

    # Win32 无法恢复隐藏窗口时：直接用运行中进程的 DingTalk.exe 路径重新激活单实例主窗口（不点托盘图标）
    $exePath = Resolve-DingTalkExePath $procs
    if (-not [string]::IsNullOrWhiteSpace($exePath)) {
        try {
            Start-Process -FilePath $exePath -ErrorAction Stop | Out-Null
            for ($attempt = 0; $attempt -lt 16; $attempt++) {
                Start-Sleep -Milliseconds 250
                $procs = @(Get-Process -Name "DingTalk" -ErrorAction SilentlyContinue)
                $best = Find-VisibleDingTalkWindow $procs
                if ($null -ne $best) {
                    [void][GwrDesktopWin32]::BringToFront([IntPtr][int64]$best.windowId)
                    Start-Sleep -Milliseconds 200
                    return [pscustomobject]@{ ok = $true; window = (Get-WindowInfoObject ([IntPtr][int64]$best.windowId)) }
                }
            }
        } catch {}
    }

    throw "钉钉进程正在运行，但未能自动调出主窗口（可能已缩到托盘且无法唤醒），请先手动打开钉钉主窗口"
}

function Resolve-OpWindow($Op) {
    if ($null -eq $Op.windowId) { throw "缺少 windowId 参数" }
    $hwnd = [IntPtr][int64]$Op.windowId
    $info = Get-WindowInfoObject $hwnd
    [pscustomobject]@{
        hwnd = $hwnd
        info = $info
        pid  = [uint32]$info.pid
    }
}

function Op-CaptureWindow($Op) {
    $w = Resolve-OpWindow $Op
    if ([bool]$Op.bringToFront) {
        [void][GwrDesktopWin32]::BringToFront($w.hwnd)
        Start-Sleep -Milliseconds 120
        $w = Resolve-OpWindow $Op
    } elseif ($w.info.isMinimized) {
        throw "目标窗口已最小化，无法截图，请先恢复窗口"
    }
    $width = $w.info.width
    $height = $w.info.height
    if ($width -le 0 -or $height -le 0) {
        throw "目标窗口尺寸无效（${width}x${height}）"
    }
    $maxEdge = if ($null -ne $Op.maxEdge -and [int]$Op.maxEdge -gt 0) { [int]$Op.maxEdge } else { 1280 }
    $quality = if ($null -ne $Op.jpegQuality -and [int]$Op.jpegQuality -gt 0) { [int]$Op.jpegQuality } else { 82 }

    $bmp = $null
    [GwrOverlayHud]::TemporarilyHideForCapture()
    try {
        # 窗口在前台时直接截取 DWM 合成桌面区域，彻底规避 Chromium/Electron 浮层或 Toast 导致 PrintWindow 全黑的问题
        if ([GwrDesktopWin32]::IsForegroundOwnedBy($w.hwnd, $w.pid)) {
            $bmp = [GwrDesktopWin32]::CaptureScreenRegion($w.info.left, $w.info.top, $width, $height)
        }
        if ($null -eq $bmp) {
            $bmp = [GwrDesktopWin32]::CaptureWindow($w.hwnd, $width, $height, 2500)
        }
        if ($null -eq $bmp) {
            if ([bool]$Op.bringToFront -or [GwrDesktopWin32]::IsForegroundOwnedBy($w.hwnd, $w.pid)) {
                $bmp = [GwrDesktopWin32]::CaptureScreenRegion($w.info.left, $w.info.top, $width, $height)
            }
        }
    } finally {
        [GwrOverlayHud]::RestoreAfterCapture()
    }
    if ($null -eq $bmp) {
        throw "窗口截图失败（PrintWindow 返回空白且窗口不在前台）"
    }
    try {
        $encoded = Encode-BitmapJpeg $bmp $maxEdge $quality
        return [pscustomobject]@{
            ok                  = $true
            windowId            = $w.info.windowId
            pid                 = $w.info.pid
            processName         = $w.info.processName
            title               = $w.info.title
            windowLeft          = $w.info.left
            windowTop           = $w.info.top
            windowWidth         = $width
            windowHeight        = $height
            dpi                 = $w.info.dpi
            dpiScale            = $w.info.dpiScale
            imageWidth          = $encoded.width
            imageHeight         = $encoded.height
            pixelToWindowScaleX = [Math]::Round($width / [double]$encoded.width, 6)
            pixelToWindowScaleY = [Math]::Round($height / [double]$encoded.height, 6)
            format              = "jpeg"
            sha256              = $encoded.sha256
            dataUrl             = "data:image/jpeg;base64,$($encoded.base64)"
        }
    } finally {
        $bmp.Dispose()
    }
}

function Get-UiaActions($Element) {
    $actions = New-Object System.Collections.Generic.List[string]
    try {
        foreach ($p in @($Element.GetSupportedPatterns())) {
            $n = [string]$p.ProgrammaticName
            if ($n -like "InvokePattern*") { $actions.Add("Invoke") }
            elseif ($n -like "SelectionItemPattern*") { $actions.Add("Select") }
            elseif ($n -like "TogglePattern*") { $actions.Add("Toggle") }
            elseif ($n -like "ValuePattern*") { $actions.Add("SetValue") }
        }
    } catch {}
    @($actions | Select-Object -Unique)
}

function Op-GetUiaTree($Op) {
    $w = Resolve-OpWindow $Op
    $query = if ($null -ne $Op.query) { ([string]$Op.query).Trim() } else { "" }
    $maxNodes = if ($null -ne $Op.maxNodes -and [int]$Op.maxNodes -gt 0) { [int]$Op.maxNodes } else { 220 }
    $maxDepth = if ($null -ne $Op.maxDepth -and [int]$Op.maxDepth -gt 0) { [int]$Op.maxDepth } else { 14 }
    $includeDialogs = if ($null -ne $Op.includeOwnedDialogs) { [bool]$Op.includeOwnedDialogs } else { $true }

    $roots = New-Object System.Collections.Generic.List[object]
    $roots.Add([pscustomobject]@{ hwnd = $w.hwnd; isDialog = $false })
    if ($includeDialogs) {
        foreach ($dlg in [GwrDesktopWin32]::FindOwnedDialogs($w.hwnd, $w.pid)) {
            $roots.Add([pscustomobject]@{ hwnd = $dlg; isDialog = $true })
        }
    }

    $elements = New-Object System.Collections.Generic.List[object]
    $treeLines = New-Object System.Collections.Generic.List[string]
    $cache = @{}
    $nextIdx = [ref]0
    $visitedCount = [ref]0
    $seen = New-Object System.Collections.Generic.HashSet[string]

    function Walk-Node($Node, [int]$Depth, [IntPtr]$OwnerHwnd, [bool]$IsDialog) {
        if ($visitedCount.Value -ge $maxNodes -or $Depth -gt $maxDepth) { return }
        $rid = try { (@($Node.GetRuntimeId()) -join ".") } catch { [Guid]::NewGuid().ToString() }
        if (-not $seen.Add($rid)) { return }
        $visitedCount.Value++

        $name = try { [string]$Node.Current.Name } catch { "" }
        $autoId = try { [string]$Node.Current.AutomationId } catch { "" }
        $ctrlType = try { [string]$Node.Current.ControlType.ProgrammaticName } catch { "" }
        $cls = try { [string]$Node.Current.ClassName } catch { "" }
        $enabled = try { [bool]$Node.Current.IsEnabled } catch { $true }
        $value = ""
        try {
            $vp = $null
            if ($Node.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern, [ref]$vp)) {
                $value = [string]$vp.Current.Value
                if ($value.Length -gt 120) { $value = $value.Substring(0, 120) + "..." }
            }
        } catch {}
        $rectObj = $null
        try {
            $b = $Node.Current.BoundingRectangle
            if (-not $b.IsEmpty -and $b.Width -gt 0 -and $b.Height -gt 0) {
                $rectObj = [pscustomobject]@{
                    left   = [int][Math]::Round($b.X)
                    top    = [int][Math]::Round($b.Y)
                    width  = [int][Math]::Round($b.Width)
                    height = [int][Math]::Round($b.Height)
                }
            }
        } catch {}
        $actions = @(Get-UiaActions $Node)

        $matchesQuery = $true
        if (-not [string]::IsNullOrWhiteSpace($query)) {
            $hay = "$name $autoId $value"
            $matchesQuery = $hay.IndexOf($query, [StringComparison]::OrdinalIgnoreCase) -ge 0
        }

        $meaningful = (-not [string]::IsNullOrWhiteSpace($name)) -or (-not [string]::IsNullOrWhiteSpace($autoId)) -or ($actions.Count -gt 0) -or (-not [string]::IsNullOrWhiteSpace($value))
        if ($meaningful -and $matchesQuery) {
            $idx = $nextIdx.Value
            $nextIdx.Value++
            $cache[$idx] = [pscustomobject]@{
                element  = $Node
                name     = $name
                hwnd     = $OwnerHwnd
                isDialog = $IsDialog
            }
            $rec = [pscustomobject]@{
                index        = $idx
                name         = $name
                controlType  = $ctrlType
                automationId = $autoId
                className    = $cls
                value        = $value
                isEnabled    = $enabled
                isDialog     = $IsDialog
                windowId     = [int64]$OwnerHwnd
                rect         = $rectObj
                actions      = $actions
            }
            $elements.Add($rec)
            $shortType = $ctrlType -replace "^ControlType\.", ""
            $prefix = if ($IsDialog) { "[dialog] " } else { "" }
            $treeLines.Add(("{0}{1}{2} {3} {4}" -f ("  " * [Math]::Min($Depth, 6)), $prefix, $idx, $shortType, $name).TrimEnd())
        }

        try {
            $children = $Node.FindAll([Windows.Automation.TreeScope]::Children, [Windows.Automation.Condition]::TrueCondition)
            for ($i = 0; $i -lt $children.Count; $i++) {
                if ($visitedCount.Value -ge $maxNodes) { break }
                Walk-Node $children.Item($i) ($Depth + 1) $OwnerHwnd $IsDialog
            }
        } catch {}
    }

    foreach ($r in $roots) {
        try {
            $rootEl = [Windows.Automation.AutomationElement]::FromHandle($r.hwnd)
            if ($null -ne $rootEl) {
                Walk-Node $rootEl 0 $r.hwnd $r.isDialog
            }
        } catch {}
    }

    $script:ElementCache[[int64]$w.hwnd] = $cache
    return [pscustomobject]@{
        ok        = $true
        windowId  = $w.info.windowId
        elements  = @($elements.ToArray())
        treeLines = @($treeLines.ToArray())
    }
}

function Op-ClickElement($Op) {
    $w = Resolve-OpWindow $Op
    $idx = [int]$Op.elementIndex
    $cache = $script:ElementCache[[int64]$w.hwnd]
    if ($null -eq $cache -or -not $cache.ContainsKey($idx)) {
        throw "stale_element: 未找到元素索引 $idx，请先重新读取 UIA 树"
    }
    $entry = $cache[$idx]
    $el = $entry.element
    $name = try { [string]$el.Current.Name } catch { [string]$entry.name }

    # 禁止点击名单二次校验（防提交/发送）
    if ($null -ne $Op.forbiddenKeywords) {
        $norm = $name.Trim().ToLowerInvariant()
        foreach ($kw in @($Op.forbiddenKeywords)) {
            $k = ([string]$kw).Trim().ToLowerInvariant()
            if (-not [string]::IsNullOrWhiteSpace($k) -and $norm.Contains($k)) {
                throw "forbidden_action: 禁止点击包含「$kw」的控件（$name）"
            }
        }
    }

    $enabled = try { [bool]$el.Current.IsEnabled } catch { $true }
    if (-not $enabled) {
        throw "element_not_enabled: 控件「$name」当前处于禁用状态"
    }

    # 优先使用 UIA 原生模式触发（不抢焦点、不移动鼠标）
    $invoked = $false
    foreach ($pat in @(
        [Windows.Automation.InvokePattern]::Pattern,
        [Windows.Automation.SelectionItemPattern]::Pattern,
        [Windows.Automation.TogglePattern]::Pattern
    )) {
        $inst = $null
        if ($el.TryGetCurrentPattern($pat, [ref]$inst)) {
            if ($pat -eq [Windows.Automation.InvokePattern]::Pattern) { $inst.Invoke() }
            elseif ($pat -eq [Windows.Automation.SelectionItemPattern]::Pattern) { $inst.Select() }
            else { $inst.Toggle() }
            $invoked = $true
            break
        }
    }
    if ($invoked) {
        return [pscustomobject]@{ ok = $true; path = "uia"; name = $name }
    }

    # 没有 UIA Invoke 模式时按元素中心点点击（必须满足前台守卫）
    $expectedProc = if ($null -ne $Op.expectedProcess) { [string]$Op.expectedProcess } else { "" }
    $bring = if ($null -ne $Op.bringToFront) { [bool]$Op.bringToFront } else { $true }
    Ensure-TargetForeground $entry.hwnd $w.pid $expectedProc $bring
    $b = $el.Current.BoundingRectangle
    if ($b.IsEmpty -or $b.Width -le 0 -or $b.Height -le 0) {
        throw "元素「$name」没有可点击的屏幕区域"
    }
    $sx = [int][Math]::Round($b.X + $b.Width / 2.0)
    $sy = [int][Math]::Round($b.Y + $b.Height / 2.0)
    Assert-TargetForeground $entry.hwnd $w.pid $expectedProc
    [GwrDesktopWin32]::SendLeftClick($sx, $sy)
    return [pscustomobject]@{ ok = $true; path = "coordinate"; name = $name; screenX = $sx; screenY = $sy }
}

function Op-ClickPoint($Op) {
    $w = Resolve-OpWindow $Op
    $localX = [int][Math]::Round([double]$Op.localX)
    $localY = [int][Math]::Round([double]$Op.localY)
    $expectedProc = if ($null -ne $Op.expectedProcess) { [string]$Op.expectedProcess } else { "" }
    $bring = if ($null -ne $Op.bringToFront) { [bool]$Op.bringToFront } else { $true }
    $count = if ($null -ne $Op.clickCount -and [int]$Op.clickCount -gt 0) { [int]$Op.clickCount } else { 1 }

    Ensure-TargetForeground $w.hwnd $w.pid $expectedProc $bring
    # 置前后再重新读取窗口矩形（最小化恢复后位置可能改变）
    $w = Resolve-OpWindow $Op
    if ($localX -lt 0 -or $localY -lt 0 -or $localX -ge $w.info.width -or $localY -ge $w.info.height) {
        throw "点击坐标 ($localX, $localY) 超出窗口范围（$($w.info.width)x$($w.info.height)）"
    }
    $sx = $w.info.left + $localX
    $sy = $w.info.top + $localY
    for ($i = 0; $i -lt $count; $i++) {
        Assert-TargetForeground $w.hwnd $w.pid $expectedProc
        [GwrOverlayHud]::PulseMarker($localX, $localY)
        [GwrDesktopWin32]::SendLeftClick($sx, $sy)
        if ($i + 1 -lt $count) { Start-Sleep -Milliseconds 40 }
    }
    return [pscustomobject]@{ ok = $true; screenX = $sx; screenY = $sy; localX = $localX; localY = $localY }
}

function Op-PasteText($Op) {
    $w = Resolve-OpWindow $Op
    $text = [string]$Op.text
    $expectedProc = if ($null -ne $Op.expectedProcess) { [string]$Op.expectedProcess } else { "" }
    $clipDelay = if ($null -ne $Op.clipboardDelayMs) { [int]$Op.clipboardDelayMs } else { 40 }
    $afterDelay = if ($null -ne $Op.afterPasteDelayMs) { [int]$Op.afterPasteDelayMs } else { 130 }

    Assert-TargetForeground $w.hwnd $w.pid $expectedProc
    Set-ClipboardUtf8 $text
    if ($clipDelay -gt 0) { Start-Sleep -Milliseconds $clipDelay }
    Assert-TargetForeground $w.hwnd $w.pid $expectedProc
    [GwrDesktopWin32]::SendKeyCombo([uint16][int][char]'V', $true, $false, $false)
    if ($afterDelay -gt 0) { Start-Sleep -Milliseconds $afterDelay }
    return [pscustomobject]@{ ok = $true; length = $text.Length }
}

function Op-PressKey($Op) {
    $w = Resolve-OpWindow $Op
    $expectedProc = if ($null -ne $Op.expectedProcess) { [string]$Op.expectedProcess } else { "" }
    $delayMs = if ($null -ne $Op.delayMs) { [int]$Op.delayMs } else { 50 }
    $vk = Resolve-VirtualKey ([string]$Op.key)
    $mods = @($Op.modifiers | ForEach-Object { ([string]$_).ToLowerInvariant() })
    $ctrl = $mods -contains "ctrl" -or $mods -contains "control" -or $mods -contains "cmdorctrl"
    $shift = $mods -contains "shift"
    $alt = $mods -contains "alt" -or $mods -contains "option"

    Assert-TargetForeground $w.hwnd $w.pid $expectedProc
    [GwrDesktopWin32]::SendKeyCombo($vk, $ctrl, $shift, $alt)
    if ($delayMs -gt 0) { Start-Sleep -Milliseconds $delayMs }
    return [pscustomobject]@{ ok = $true }
}

function Op-TypeText($Op) {
    $w = Resolve-OpWindow $Op
    $text = [string]$Op.text
    $expectedProc = if ($null -ne $Op.expectedProcess) { [string]$Op.expectedProcess } else { "" }
    $delayMs = if ($null -ne $Op.delayMs) { [int]$Op.delayMs } else { 40 }

    Assert-TargetForeground $w.hwnd $w.pid $expectedProc
    [GwrDesktopWin32]::SendUnicodeString($text)
    if ($delayMs -gt 0) { Start-Sleep -Milliseconds $delayMs }
    return [pscustomobject]@{ ok = $true; length = $text.Length }
}

function Op-Scroll($Op) {
    $w = Resolve-OpWindow $Op
    $localX = [int][Math]::Round([double]$Op.localX)
    $localY = [int][Math]::Round([double]$Op.localY)
    $deltaY = [int]$Op.deltaY
    $expectedProc = if ($null -ne $Op.expectedProcess) { [string]$Op.expectedProcess } else { "" }
    $bring = if ($null -ne $Op.bringToFront) { [bool]$Op.bringToFront } else { $true }

    Ensure-TargetForeground $w.hwnd $w.pid $expectedProc $bring
    $w = Resolve-OpWindow $Op
    if ($localX -lt 0 -or $localY -lt 0 -or $localX -ge $w.info.width -or $localY -ge $w.info.height) {
        throw "滚动坐标 ($localX, $localY) 超出窗口范围"
    }
    $sx = $w.info.left + $localX
    $sy = $w.info.top + $localY
    Assert-TargetForeground $w.hwnd $w.pid $expectedProc
    [GwrDesktopWin32]::SendMouseWheel($sx, $sy, $deltaY)
    Start-Sleep -Milliseconds 80
    return [pscustomobject]@{ ok = $true; screenX = $sx; screenY = $sy; deltaY = $deltaY }
}

function Op-BatchClick($Op) {
    $w = Resolve-OpWindow $Op
    $localX = [int][Math]::Round([double]$Op.localX)
    $localY = [int][Math]::Round([double]$Op.localY)
    $count = [int]$Op.count
    $delayMs = if ($null -ne $Op.delayMs) { [int]$Op.delayMs } else { 140 }
    $expectedProc = if ($null -ne $Op.expectedProcess) { [string]$Op.expectedProcess } else { "" }
    $bring = if ($null -ne $Op.bringToFront) { [bool]$Op.bringToFront } else { $true }
    if ($count -le 0) { return [pscustomobject]@{ ok = $true; clicked = 0 } }

    Ensure-TargetForeground $w.hwnd $w.pid $expectedProc $bring
    $w = Resolve-OpWindow $Op
    if ($localX -lt 0 -or $localY -lt 0 -or $localX -ge $w.info.width -or $localY -ge $w.info.height) {
        throw "批量点击坐标 ($localX, $localY) 超出窗口范围"
    }
    $sx = $w.info.left + $localX
    $sy = $w.info.top + $localY
    [GwrOverlayHud]::PulseMarker($localX, $localY)
    for ($i = 0; $i -lt $count; $i++) {
        Assert-TargetForeground $w.hwnd $w.pid $expectedProc
        # 交替偏移 ±6 物理像素（大于 Windows 双击容差 SM_CXDOUBLECLK=4px），防止高速连点触发双击吞事件或误选中按钮文字
        $jitterX = if ($count -gt 1) { if ($i % 2 -eq 0) { -6 } else { 6 } } else { 0 }
        $clickX = [Math]::Max($w.info.left + 1, [Math]::Min($w.info.left + $w.info.width - 2, $sx + $jitterX))
        [GwrDesktopWin32]::SendLeftClick($clickX, $sy)
        if ($delayMs -gt 0) { Start-Sleep -Milliseconds $delayMs }
    }
    return [pscustomobject]@{ ok = $true; clicked = $count; screenX = $sx; screenY = $sy }
}

function Op-BatchFillRows($Op) {
    $w = Resolve-OpWindow $Op
    $localX = [int][Math]::Round([double]$Op.startLocalX)
    $localY = [int][Math]::Round([double]$Op.startLocalY)
    $items = @($Op.items)
    $progress = if ($null -ne $Op.progressValue) { [string]$Op.progressValue } else { "100" }
    $clipDelay = if ($null -ne $Op.clipboardDelayMs) { [int]$Op.clipboardDelayMs } else { 40 }
    $pasteDelay = if ($null -ne $Op.pasteDelayMs) { [int]$Op.pasteDelayMs } else { 130 }
    $tabDelay = if ($null -ne $Op.tabDelayMs) { [int]$Op.tabDelayMs } else { 65 }
    $expectedProc = if ($null -ne $Op.expectedProcess) { [string]$Op.expectedProcess } else { "" }
    if ($items.Count -eq 0) { return [pscustomobject]@{ ok = $true; filledCount = 0 } }

    Ensure-TargetForeground $w.hwnd $w.pid $expectedProc $true
    $w = Resolve-OpWindow $Op
    if ($localX -lt 0 -or $localY -lt 0 -or $localX -ge $w.info.width -or $localY -ge $w.info.height) {
        throw "第一行输入框坐标 ($localX, $localY) 超出窗口范围"
    }
    $sx = $w.info.left + $localX
    $sy = $w.info.top + $localY

    # 聚焦第一行「工作内容」单元格
    Assert-TargetForeground $w.hwnd $w.pid $expectedProc
    [GwrOverlayHud]::PulseMarker($localX, $localY)
    [GwrDesktopWin32]::SendLeftClick($sx, $sy)
    Start-Sleep -Milliseconds 120

    $sw = [Diagnostics.Stopwatch]::StartNew()
    $filled = 0
    for ($i = 0; $i -lt $items.Count; $i++) {
        $text = [string]$items[$i]
        Assert-TargetForeground $w.hwnd $w.pid $expectedProc
        Set-ClipboardUtf8 $text
        if ($clipDelay -gt 0) { Start-Sleep -Milliseconds $clipDelay }

        Assert-TargetForeground $w.hwnd $w.pid $expectedProc
        [GwrDesktopWin32]::SendKeyCombo([uint16][int][char]'A', $true, $false, $false)
        Start-Sleep -Milliseconds 20
        [GwrDesktopWin32]::SendKeyCombo([uint16][int][char]'V', $true, $false, $false)
        if ($pasteDelay -gt 0) { Start-Sleep -Milliseconds $pasteDelay }

        # Tab 跳到「进度（%）」单元格
        Assert-TargetForeground $w.hwnd $w.pid $expectedProc
        [GwrDesktopWin32]::SendKeyCombo([uint16]0x09, $false, $false, $false)
        if ($tabDelay -gt 0) { Start-Sleep -Milliseconds $tabDelay }

        if (-not [string]::IsNullOrWhiteSpace($progress)) {
            Assert-TargetForeground $w.hwnd $w.pid $expectedProc
            [GwrDesktopWin32]::SendKeyCombo([uint16][int][char]'A', $true, $false, $false)
            Start-Sleep -Milliseconds 15
            [GwrDesktopWin32]::SendUnicodeString($progress)
            if ($tabDelay -gt 0) { Start-Sleep -Milliseconds $tabDelay }
        }

        $filled++
        if ($i + 1 -lt $items.Count) {
            # Tab 跳到下一行「工作内容」单元格
            Assert-TargetForeground $w.hwnd $w.pid $expectedProc
            [GwrDesktopWin32]::SendKeyCombo([uint16]0x09, $false, $false, $false)
            if ($tabDelay -gt 0) { Start-Sleep -Milliseconds $tabDelay }
        }
    }
    $sw.Stop()
    return [pscustomobject]@{ ok = $true; filledCount = $filled; elapsedMs = [int64]$sw.ElapsedMilliseconds }
}

function Op-Drag($Op) {
    $w = Resolve-OpWindow $Op
    $startX = [int][Math]::Round([double]$Op.startLocalX)
    $startY = [int][Math]::Round([double]$Op.startLocalY)
    $endX = [int][Math]::Round([double]$Op.endLocalX)
    $endY = [int][Math]::Round([double]$Op.endLocalY)
    $steps = if ($null -ne $Op.steps) { [int]$Op.steps } else { 12 }
    $durationMs = if ($null -ne $Op.durationMs) { [int]$Op.durationMs } else { 180 }
    $expectedProc = if ($null -ne $Op.expectedProcess) { [string]$Op.expectedProcess } else { "" }

    Ensure-TargetForeground $w.hwnd $w.pid $expectedProc $true
    $w = Resolve-OpWindow $Op
    if ($startX -lt 0 -or $startY -lt 0 -or $startX -ge $w.info.width -or $startY -ge $w.info.height) {
        throw "拖拽起点 ($startX, $startY) 超出窗口范围"
    }
    if ($endX -lt 0 -or $endY -lt 0 -or $endX -ge $w.info.width -or $endY -ge $w.info.height) {
        throw "拖拽终点 ($endX, $endY) 超出窗口范围"
    }
    $sx1 = $w.info.left + $startX
    $sy1 = $w.info.top + $startY
    $sx2 = $w.info.left + $endX
    $sy2 = $w.info.top + $endY
    Assert-TargetForeground $w.hwnd $w.pid $expectedProc
    [GwrDesktopWin32]::SendLeftDrag($sx1, $sy1, $sx2, $sy2, $steps, $durationMs)
    return [pscustomobject]@{ ok = $true }
}

function Op-BatchClickPoints($Op) {
    $w = Resolve-OpWindow $Op
    $pts = @($Op.points)
    $delayMs = if ($null -ne $Op.delayMs) { [int]$Op.delayMs } else { 120 }
    $expectedProc = if ($null -ne $Op.expectedProcess) { [string]$Op.expectedProcess } else { "" }
    if ($pts.Count -eq 0) { return [pscustomobject]@{ ok = $true; clicked = 0 } }

    Ensure-TargetForeground $w.hwnd $w.pid $expectedProc $true
    $w = Resolve-OpWindow $Op
    $clicked = 0
    foreach ($pt in $pts) {
        $lx = [int][Math]::Round([double]$pt.localX)
        $ly = [int][Math]::Round([double]$pt.localY)
        if ($lx -lt 0 -or $ly -lt 0 -or $lx -ge $w.info.width -or $ly -ge $w.info.height) {
            throw "批量点击坐标 ($lx, $ly) 超出窗口范围"
        }
        $sx = $w.info.left + $lx
        $sy = $w.info.top + $ly
        Assert-TargetForeground $w.hwnd $w.pid $expectedProc
        [GwrDesktopWin32]::SendLeftClick($sx, $sy)
        $clicked++
        if ($delayMs -gt 0) { Start-Sleep -Milliseconds $delayMs }
    }
    return [pscustomobject]@{ ok = $true; clicked = $clicked }
}

function Op-ObserveWindow($Op) {
    $w = Resolve-OpWindow $Op
    if ([bool]$Op.bringToFront) {
        [void][GwrDesktopWin32]::BringToFront($w.hwnd)
        Start-Sleep -Milliseconds 100
        $w = Resolve-OpWindow $Op
    } elseif ($w.info.isMinimized) {
        throw "目标窗口已最小化，无法观察，请先恢复窗口"
    }
    $width = $w.info.width
    $height = $w.info.height
    if ($width -le 0 -or $height -le 0) {
        throw "目标窗口尺寸无效（${width}x${height}）"
    }

    $includeUia = if ($null -ne $Op.includeUia) { [bool]$Op.includeUia } else { $true }
    $includeOcr = if ($null -ne $Op.includeOcr) { [bool]$Op.includeOcr } else { $true }
    $includeScreenshot = if ($null -ne $Op.includeScreenshot) { [bool]$Op.includeScreenshot } else { $false }
    $annotate = if ($null -ne $Op.annotate) { [bool]$Op.annotate } else { $true }
    $maxNodes = if ($null -ne $Op.maxNodes -and [int]$Op.maxNodes -gt 0) { [int]$Op.maxNodes } else { 150 }
    $maxEdge = if ($null -ne $Op.maxEdge -and [int]$Op.maxEdge -gt 0) { [int]$Op.maxEdge } else { 1280 }
    $quality = if ($null -ne $Op.jpegQuality -and [int]$Op.jpegQuality -gt 0) { [int]$Op.jpegQuality } else { 72 }
    $query = if ($null -ne $Op.query) { ([string]$Op.query).Trim() } else { "" }
    $bringToFront = if ($null -ne $Op.bringToFront) { [bool]$Op.bringToFront } else { $true }
    if ($bringToFront -and -not [GwrDesktopWin32]::IsForegroundOwnedBy($w.hwnd, $w.pid)) {
        [void][GwrDesktopWin32]::BringToFront($w.hwnd)
        Start-Sleep -Milliseconds 80
        $w = Resolve-OpWindow $Op
        $width = $w.info.width
        $height = $w.info.height
    }

    $uiaMapped = New-Object System.Collections.Generic.List[object]
    if ($includeUia) {
        $uiaRes = Op-GetUiaTree ([pscustomobject]@{
            windowId            = $w.info.windowId
            query               = ""
            maxNodes            = [Math]::Max(180, $maxNodes * 2)
            maxDepth            = 14
            includeOwnedDialogs = $true
        })
        foreach ($u in @($uiaRes.elements)) {
            if ($null -eq $u.rect) { continue }
            $lx = [int]($u.rect.left - $w.info.left)
            $ly = [int]($u.rect.top - $w.info.top)
            $rx = [int]($lx + $u.rect.width)
            $ry = [int]($ly + $u.rect.height)
            # 裁剪到窗口内部范围（dialog 弹窗可能在窗口内或略超出，保留可见部分）
            $cl = [Math]::Max(0, [Math]::Min($width - 1, $lx))
            $ct = [Math]::Max(0, [Math]::Min($height - 1, $ly))
            $cr = [Math]::Max($cl + 1, [Math]::Min($width, $rx))
            $cb = [Math]::Max($ct + 1, [Math]::Min($height, $ry))
            if (($cr - $cl) -lt 4 -or ($cb - $ct) -lt 4) { continue }

            $ctName = [string]$u.controlType
            $actions = @($u.actions)
            # 严格判定可编辑：Qt/Electron 很多 Group/Button 也实现 ValuePattern，只把真正 Edit/ComboBox 标为可编辑
            $editable = ($ctName -match 'ControlType\.(Edit|ComboBox)$')
            $clickable = $editable -or ($ctName -match 'ControlType\.(Button|Hyperlink|MenuItem|TabItem|CheckBox|RadioButton)$') -or ($actions -contains 'Invoke') -or ($actions -contains 'Select') -or ($actions -contains 'Toggle')
            $states = New-Object System.Collections.Generic.List[string]
            if (-not [bool]$u.isEnabled) { $states.Add("disabled") }

            $labelText = ([string]$u.name).Trim()
            $valText = ([string]$u.value).Trim()
            $uiaMapped.Add([pscustomobject]@{
                source      = "uia"
                label       = $labelText
                value       = $valText
                controlType = ($ctName -replace '^ControlType\.', '')
                clickable   = $clickable
                editable    = $editable
                focused     = $false
                isDialog    = [bool]$u.isDialog
                isEnabled   = [bool]$u.isEnabled
                uiaIndex    = [int]$u.index
                states      = @($states.ToArray())
                bounds      = [pscustomobject]@{ left = $cl; top = $ct; right = $cr; bottom = $cb }
                center      = [pscustomobject]@{
                    localX = [int][Math]::Round(($cl + $cr) / 2.0)
                    localY = [int][Math]::Round(($ct + $cb) / 2.0)
                }
            })
        }
    }

    $ocrElements = @()
    $ocrAvailable = $false
    $screenshotObj = $null
    $bmp = $null
    if ($includeOcr -or $includeScreenshot) {
        [GwrOverlayHud]::TemporarilyHideForCapture()
        try {
            # 优先使用 DWM 屏幕区域抓取（1:1 物理像素，彻底规避高 DPI 副屏下 PrintWindow 画面放大 1.5 倍裁切的问题）
            if ([GwrDesktopWin32]::IsForegroundOwnedBy($w.hwnd, $w.pid) -or $bringToFront) {
                $bmp = [GwrDesktopWin32]::CaptureScreenRegion($w.info.left, $w.info.top, $width, $height)
            }
            if ($null -eq $bmp) {
                $bmp = [GwrDesktopWin32]::CaptureWindow($w.hwnd, $width, $height, 2500)
            }
        } finally {
            [GwrOverlayHud]::RestoreAfterCapture()
        }
    }

    $floatingToolbar = $null
    try {
        if ($null -ne $bmp) {
            $floatingToolbar = Inspect-DingTalkFloatingToolbar $bmp
        }
        if ($includeOcr -and $null -ne $bmp) {
            $ocrAvailable = Initialize-WinRtOcr
            if ($ocrAvailable) {
                $ocrElements = @(Invoke-WinRtOcr $bmp ([Math]::Max(180, $maxNodes * 2)))
            }
        }

        $fused = @(Fuse-ObservedElements $uiaMapped.ToArray() $ocrElements $width $height $maxNodes)

        if (-not [string]::IsNullOrWhiteSpace($query)) {
            $filtered = New-Object System.Collections.Generic.List[object]
            foreach ($el in $fused) {
                $hay = "$($el.label) $($el.value) $($el.controlType)"
                if ($hay.IndexOf($query, [StringComparison]::OrdinalIgnoreCase) -ge 0) {
                    $filtered.Add($el)
                }
            }
            $fused = @($filtered.ToArray())
        }

        if ($includeScreenshot -and $null -ne $bmp) {
            $encoded = if ($annotate) {
                Annotate-AndEncodeBitmapJpeg $bmp $fused $maxEdge $quality
            } else {
                Encode-BitmapJpeg $bmp $maxEdge $quality
            }
            $screenshotObj = [pscustomobject]@{
                imageWidth          = $encoded.width
                imageHeight         = $encoded.height
                pixelToWindowScaleX = [Math]::Round($width / [double]$encoded.width, 6)
                pixelToWindowScaleY = [Math]::Round($height / [double]$encoded.height, 6)
                format              = "jpeg"
                annotated           = $annotate
                sha256              = $encoded.sha256
                dataUrl             = "data:image/jpeg;base64,$($encoded.base64)"
            }
        }

        return [pscustomobject]@{
            ok           = $true
            windowId     = $w.info.windowId
            pid          = $w.info.pid
            processName  = $w.info.processName
            title        = $w.info.title
            windowLeft   = $w.info.left
            windowTop    = $w.info.top
            windowWidth  = $width
            windowHeight = $height
            dpi          = $w.info.dpi
            dpiScale     = $w.info.dpiScale
            ocrAvailable = $ocrAvailable
            uiaCount        = $uiaMapped.Count
            ocrCount        = $ocrElements.Count
            elements        = $fused
            floatingToolbar = $floatingToolbar
            screenshot      = $screenshotObj
        }
    } finally {
        if ($null -ne $bmp) { $bmp.Dispose() }
    }
}

function Invoke-Op($Op) {
    switch ([string]$Op.op) {
        "ping"               { return [pscustomobject]@{ ok = $true; platform = "windows" } }
        "list_windows"       { return Op-ListWindows $Op }
        "find_dingtalk"      { return Op-FindDingTalk }
        "capture_window"     { return Op-CaptureWindow $Op }
        "observe_window"     { return Op-ObserveWindow $Op }
        "hud_update"         { return Op-UpdateHud $Op }
        "hud_hide"           { return Op-HideHud }
        "get_uia_tree"       { return Op-GetUiaTree $Op }
        "click_element"      { return Op-ClickElement $Op }
        "click_point"        { return Op-ClickPoint $Op }
        "paste_text"         { return Op-PasteText $Op }
        "press_key"          { return Op-PressKey $Op }
        "type_text"          { return Op-TypeText $Op }
        "scroll"             { return Op-Scroll $Op }
        "drag"               { return Op-Drag $Op }
        "batch_click"        { return Op-BatchClick $Op }
        "batch_click_points" { return Op-BatchClickPoints $Op }
        "batch_fill_rows"    { return Op-BatchFillRows $Op }
        default              { throw "未知桌面操作：$($Op.op)" }
    }
}

if (-not $Serve) {
    Write-Output '{"ok":false,"error":"请使用 -Serve 模式启动桌面自动化服务"}'
    exit 1
}

[Console]::Out.WriteLine('{"ready":true}')
[Console]::Out.Flush()

while ($true) {
    $line = [Console]::In.ReadLine()
    if ($null -eq $line) { break }
    if ([string]::IsNullOrWhiteSpace($line)) { continue }
    $reqId = $null
    try {
        $op = $line | ConvertFrom-Json
        $reqId = $op.requestId
        $resp = Invoke-Op $op
    } catch {
        $resp = [pscustomobject]@{ ok = $false; error = [string]$_.Exception.Message }
    }
    if ($null -ne $reqId) {
        $resp | Add-Member -NotePropertyName requestId -NotePropertyValue $reqId -Force
    }
    [Console]::Out.WriteLine((ConvertTo-Json $resp -Depth 20 -Compress))
    [Console]::Out.Flush()
}
