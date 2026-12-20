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
"@

[GwrDesktopWin32]::Initialize()
try {
    [Windows.Automation.ClientSettings]::RegisterClientSideProviders(
        [Windows.Automation.UIAutomationClientSideProviders]::ClientSideProviderDescriptionTable
    )
} catch {}

# 缓存最近一次读取的 UIA 元素，供 click_element 按 index 快速调用
$script:ElementCache = @{}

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
            $g.DrawImage($Source, 0, 0, $outW, $outH)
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
    $bestArea = -1L
    foreach ($p in $Procs) {
        $hwnd = [GwrDesktopWin32]::FindMainWindowForProcess([uint32]$p.Id)
        if ($hwnd -eq [IntPtr]::Zero -and $p.MainWindowHandle -ne 0) {
            $hwnd = [IntPtr]$p.MainWindowHandle
        }
        if ($hwnd -eq [IntPtr]::Zero) { continue }
        try {
            $info = Get-WindowInfoObject $hwnd
            if ($info.width -lt 200 -or $info.height -lt 150) { continue }
            $area = [int64]$info.width * [int64]$info.height
            if ($area -gt $bestArea) {
                $bestArea = $area
                $best = $info
            }
        } catch {}
    }
    return $best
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

function Invoke-Op($Op) {
    switch ([string]$Op.op) {
        "ping"               { return [pscustomobject]@{ ok = $true; platform = "windows" } }
        "list_windows"       { return Op-ListWindows $Op }
        "find_dingtalk"      { return Op-FindDingTalk }
        "capture_window"     { return Op-CaptureWindow $Op }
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
