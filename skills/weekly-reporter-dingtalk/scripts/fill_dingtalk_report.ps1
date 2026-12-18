<#
.SYNOPSIS
  钉钉「研发四组周报」高速填表助手（批量删除旧行 / 批量添加行并填入工作内容与 100% 进度）。

.DESCRIPTION
  通过 Orca Computer Use 定位并激活钉钉窗口、截取验收图，同时在同进程内通过 Win32 SendInput
  连续发送鼠标点击与键盘事件（相比逐键调用 CLI 快约 10 倍：40 条约 15 秒完成）。

  安全守卫：
  - 启用 PER_MONITOR_AWARE_V2 DPI 感知，并与 Orca 上报窗口尺寸交叉计算缩放比例；
  - 每次点击与按键前均校验 GetForegroundWindow() == 目标窗口句柄，焦点离开钉钉立即中止，避免输入泄漏；
  - 绝不点击「提交」按钮。
#>
param(
  [ValidateSet("Fill", "Delete")]
  [string]$Mode = "Fill",

  [Parameter(Mandatory = $true)]
  [int]$WindowId,

  # Fill 模式参数
  [string]$JsonPath = "",
  [int]$AddClicks = 0,
  [int]$AddX = 0,
  [int]$AddY = 0,

  [ValidateSet("FirstContent", "PrevProgress")]
  [string]$StartMode = "FirstContent",

  [int]$StartX = 0,
  [int]$StartY = 0,
  [int]$StartIndex = 0,
  [string]$ProgressValue = "100",

  # Delete 模式参数
  [int]$DeleteClicks = 0,
  [int]$DeleteX = 0,
  [int]$DeleteY = 0,

  # 节奏控制（毫秒）
  [int]$ClickDelayMs = 70,
  [int]$TabDelayMs = 60,
  [int]$ClipboardDelayMs = 40,
  [int]$PasteDelayMs = 130,
  [int]$TypeDelayMs = 60,

  [string]$App = "DingTalk",
  [switch]$NoFinalScreenshot,
  [switch]$DryRun
)

$ErrorActionPreference = "Stop"

# 优先使用 Orca 注入的 CLI 路径，缺省回退到 PATH 中的 orca
$OrcaBin = if ($env:ORCA_CLI_COMMAND) { $env:ORCA_CLI_COMMAND } else { "orca" }

$csharp = @"
using System;
using System.Runtime.InteropServices;
using System.Threading;

public static class DingTalkFastInput
{
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left, Top, Right, Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    struct INPUT
    {
        public uint type;
        public InputUnion U;
    }

    [StructLayout(LayoutKind.Explicit)]
    struct InputUnion
    {
        [FieldOffset(0)] public MOUSEINPUT mi;
        [FieldOffset(0)] public KEYBDINPUT ki;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct MOUSEINPUT
    {
        public int dx;
        public int dy;
        public uint mouseData;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct KEYBDINPUT
    {
        public ushort wVk;
        public ushort wScan;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    const uint INPUT_MOUSE = 0;
    const uint INPUT_KEYBOARD = 1;
    const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    const uint MOUSEEVENTF_LEFTUP = 0x0004;
    const uint KEYEVENTF_KEYUP = 0x0002;
    const uint KEYEVENTF_UNICODE = 0x0004;

    public const ushort VK_TAB = 0x09;
    public const ushort VK_CONTROL = 0x11;
    public const ushort VK_V = 0x56;

    [DllImport("user32.dll")]
    static extern bool SetProcessDpiAwarenessContext(IntPtr value);

    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("user32.dll", SetLastError = true)]
    static extern bool SetCursorPos(int X, int Y);

    [DllImport("user32.dll", SetLastError = true)]
    static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

    public static void EnablePerMonitorDpiV2()
    {
        // PER_MONITOR_AWARE_V2 (-4)；旧系统不支持时保持默认 DPI 行为
        SetProcessDpiAwarenessContext(new IntPtr(-4));
    }

    public static void AssertForeground(IntPtr expectedHwnd)
    {
        IntPtr fg = GetForegroundWindow();
        if (fg != expectedHwnd)
        {
            throw new InvalidOperationException(
                string.Format("Foreground window changed (expected HWND {0}, actual {1}). Aborting to prevent stray input.", expectedHwnd.ToInt64(), fg.ToInt64()));
        }
    }

    public static void ClickAt(IntPtr expectedHwnd, int screenX, int screenY)
    {
        AssertForeground(expectedHwnd);
        if (!SetCursorPos(screenX, screenY))
            throw new InvalidOperationException("SetCursorPos failed");
        Thread.Sleep(15);
        AssertForeground(expectedHwnd);
        INPUT[] inputs = new INPUT[2];
        inputs[0].type = INPUT_MOUSE;
        inputs[0].U.mi.dwFlags = MOUSEEVENTF_LEFTDOWN;
        inputs[1].type = INPUT_MOUSE;
        inputs[1].U.mi.dwFlags = MOUSEEVENTF_LEFTUP;
        if (SendInput(2, inputs, Marshal.SizeOf(typeof(INPUT))) != 2)
            throw new InvalidOperationException("SendInput mouse click failed");
    }

    public static void SendVk(IntPtr expectedHwnd, ushort vk)
    {
        AssertForeground(expectedHwnd);
        INPUT[] inputs = new INPUT[2];
        inputs[0].type = INPUT_KEYBOARD;
        inputs[0].U.ki.wVk = vk;
        inputs[1].type = INPUT_KEYBOARD;
        inputs[1].U.ki.wVk = vk;
        inputs[1].U.ki.dwFlags = KEYEVENTF_KEYUP;
        if (SendInput(2, inputs, Marshal.SizeOf(typeof(INPUT))) != 2)
            throw new InvalidOperationException("SendInput key failed");
    }

    public static void SendCtrlV(IntPtr expectedHwnd)
    {
        AssertForeground(expectedHwnd);
        INPUT[] inputs = new INPUT[4];
        inputs[0].type = INPUT_KEYBOARD;
        inputs[0].U.ki.wVk = VK_CONTROL;
        inputs[1].type = INPUT_KEYBOARD;
        inputs[1].U.ki.wVk = VK_V;
        inputs[2].type = INPUT_KEYBOARD;
        inputs[2].U.ki.wVk = VK_V;
        inputs[2].U.ki.dwFlags = KEYEVENTF_KEYUP;
        inputs[3].type = INPUT_KEYBOARD;
        inputs[3].U.ki.wVk = VK_CONTROL;
        inputs[3].U.ki.dwFlags = KEYEVENTF_KEYUP;
        if (SendInput(4, inputs, Marshal.SizeOf(typeof(INPUT))) != 4)
            throw new InvalidOperationException("SendInput Ctrl+V failed");
    }

    public static void SendUnicodeString(IntPtr expectedHwnd, string text)
    {
        AssertForeground(expectedHwnd);
        if (string.IsNullOrEmpty(text)) return;
        INPUT[] inputs = new INPUT[text.Length * 2];
        for (int i = 0; i < text.Length; i++)
        {
            char c = text[i];
            inputs[i * 2].type = INPUT_KEYBOARD;
            inputs[i * 2].U.ki.wScan = (ushort)c;
            inputs[i * 2].U.ki.dwFlags = KEYEVENTF_UNICODE;
            inputs[i * 2 + 1].type = INPUT_KEYBOARD;
            inputs[i * 2 + 1].U.ki.wScan = (ushort)c;
            inputs[i * 2 + 1].U.ki.dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP;
        }
        uint sent = SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT)));
        if (sent != inputs.Length)
            throw new InvalidOperationException("SendInput unicode string failed");
    }
}
"@

if (-not ("DingTalkFastInput" -as [type])) {
  Add-Type -TypeDefinition $csharp -Language CSharp
}
[DingTalkFastInput]::EnablePerMonitorDpiV2()

function Invoke-Orca {
  param([string[]]$ArgsList)
  $out = & $OrcaBin computer @ArgsList
  if ($LASTEXITCODE -ne 0) {
    throw "orca computer failed ($LASTEXITCODE): $($ArgsList -join ' ')`n$out"
  }
  return ($out -join "`n")
}

# 解析精确应用选择器（避免浏览器标签页标题包含 "dingtalk" 时模糊误匹配）
$appSelector = $App
if ($App -notmatch '^pid:\d+$') {
  $appsJson = Invoke-Orca @("list-apps", "--json") | ConvertFrom-Json
  $exactApp = $appsJson.result.apps | Where-Object { $_.bundleId -eq $App -or $_.name -eq $App } | Select-Object -First 1
  if ($exactApp -and $exactApp.pid) {
    $appSelector = "pid:$($exactApp.pid)"
  }
}

# 校验窗口句柄与 Orca 坐标系 DPI 缩放比例
$hwnd = [IntPtr]$WindowId
$rect = New-Object DingTalkFastInput+RECT
if (-not [DingTalkFastInput]::GetWindowRect($hwnd, [ref]$rect)) {
  throw "GetWindowRect failed for HWND $WindowId"
}
$winW = $rect.Right - $rect.Left
$winH = $rect.Bottom - $rect.Top

$listJson = Invoke-Orca @("list-windows", "--app", $appSelector, "--json") | ConvertFrom-Json
$targetWin = $listJson.result.windows | Where-Object { $_.id -eq $WindowId } | Select-Object -First 1
if (-not $targetWin) {
  throw "WindowId $WindowId not found in 'orca computer list-windows --app $appSelector'"
}

$scaleX = if ($targetWin.width -gt 0) { $winW / [double]$targetWin.width } else { 1.0 }
$scaleY = if ($targetWin.height -gt 0) { $winH / [double]$targetWin.height } else { 1.0 }

function To-ScreenX([int]$localX) { return $rect.Left + [int][Math]::Round($localX * $scaleX) }
function To-ScreenY([int]$localY) { return $rect.Top + [int][Math]::Round($localY * $scaleY) }

if ($Mode -eq "Delete") {
  if ($DeleteClicks -le 0 -or $DeleteX -le 0 -or $DeleteY -le 0) {
    throw "Delete mode requires positive -DeleteClicks, -DeleteX, -DeleteY"
  }
  $sx = To-ScreenX $DeleteX
  $sy = To-ScreenY $DeleteY
  if ($DryRun) {
    Write-Output "[DryRun] Mode=Delete Window=$WindowId WinRect=($($rect.Left),$($rect.Top),${winW}x${winH}) OrcaSize=$($targetWin.width)x$($targetWin.height) Scale=($scaleX,$scaleY) Clicks=$DeleteClicks ScreenTarget=($sx,$sy)"
    exit 0
  }
  # 首击交由 Orca 执行，确保钉钉窗口可靠恢复并置前
  Invoke-Orca @("click", "--app", $appSelector, "--window-id", "$WindowId", "--x", "$DeleteX", "--y", "$DeleteY", "--restore-window", "--no-screenshot", "--json") | Out-Null
  Start-Sleep -Milliseconds $ClickDelayMs
  for ($i = 2; $i -le $DeleteClicks; $i++) {
    [DingTalkFastInput]::ClickAt($hwnd, $sx, $sy)
    Start-Sleep -Milliseconds $ClickDelayMs
  }
  Write-Output "Completed $DeleteClicks delete clicks."
}
else {
  if (-not $JsonPath -or -not (Test-Path $JsonPath)) {
    throw "Fill mode requires an existing -JsonPath"
  }
  if ($StartX -le 0 -or $StartY -le 0) {
    throw "Fill mode requires positive -StartX and -StartY"
  }
  # 必须以 UTF-8 读取 JSON，避免中文乱码
  $allItems = Get-Content -Path $JsonPath -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($allItems -is [string]) { $allItems = @($allItems) }
  if ($StartIndex -ge $allItems.Count) {
    throw "StartIndex ($StartIndex) >= total items ($($allItems.Count))"
  }
  $items = $allItems[$StartIndex..($allItems.Count - 1)]

  if ($DryRun) {
    $addInfo = if ($AddClicks -gt 0) { "$AddClicks @ screen($(To-ScreenX $AddX),$(To-ScreenY $AddY))" } else { "0" }
    Write-Output "[DryRun] Mode=Fill Window=$WindowId WinRect=($($rect.Left),$($rect.Top),${winW}x${winH}) OrcaSize=$($targetWin.width)x$($targetWin.height) Scale=($scaleX,$scaleY) Add=$addInfo Start=($StartX,$StartY,$StartMode) Items=$($items.Count) Progress=$ProgressValue"
    exit 0
  }

  $sw = [System.Diagnostics.Stopwatch]::StartNew()

  if ($AddClicks -gt 0) {
    if ($AddX -le 0 -or $AddY -le 0) {
      throw "AddX and AddY must be positive when AddClicks > 0"
    }
    $addSx = To-ScreenX $AddX
    $addSy = To-ScreenY $AddY
    Write-Output "Adding $AddClicks rows at ($AddX, $AddY) [screen ($addSx, $addSy)]..."
    # 首击通过 Orca 置前钉钉窗口
    Invoke-Orca @("click", "--app", $appSelector, "--window-id", "$WindowId", "--x", "$AddX", "--y", "$AddY", "--restore-window", "--no-screenshot", "--json") | Out-Null
    Start-Sleep -Milliseconds $ClickDelayMs
    for ($i = 2; $i -le $AddClicks; $i++) {
      [DingTalkFastInput]::ClickAt($hwnd, $addSx, $addSy)
      Start-Sleep -Milliseconds $ClickDelayMs
    }
    Write-Output "Added $AddClicks rows in $([Math]::Round($sw.Elapsed.TotalSeconds, 1))s."
  }

  Write-Output "Focusing start cell ($StartX, $StartY) [mode=$StartMode]..."
  Invoke-Orca @("click", "--app", $appSelector, "--window-id", "$WindowId", "--x", "$StartX", "--y", "$StartY", "--restore-window", "--no-screenshot", "--json") | Out-Null
  Start-Sleep -Milliseconds 100

  $idx = 0
  foreach ($item in $items) {
    $idx++
    if ($idx -gt 1 -or $StartMode -eq "PrevProgress") {
      [DingTalkFastInput]::SendVk($hwnd, [DingTalkFastInput]::VK_TAB)
      Start-Sleep -Milliseconds $TabDelayMs
    }
    Set-Clipboard -Value ([string]$item)
    Start-Sleep -Milliseconds $ClipboardDelayMs
    [DingTalkFastInput]::SendCtrlV($hwnd)
    Start-Sleep -Milliseconds $PasteDelayMs

    [DingTalkFastInput]::SendVk($hwnd, [DingTalkFastInput]::VK_TAB)
    Start-Sleep -Milliseconds $TabDelayMs

    [DingTalkFastInput]::SendUnicodeString($hwnd, $ProgressValue)
    Start-Sleep -Milliseconds $TypeDelayMs

    if ($idx % 10 -eq 0 -or $idx -eq $items.Count) {
      Write-Output "Filled $idx / $($items.Count) items ($([Math]::Round($sw.Elapsed.TotalSeconds, 1))s elapsed)"
    }
  }

  Start-Sleep -Milliseconds 150
  Write-Output "All $($items.Count) items filled in $([Math]::Round($sw.Elapsed.TotalSeconds, 1))s."
}

if (-not $NoFinalScreenshot) {
  Write-Output "Capturing final verification screenshot..."
  Invoke-Orca @("get-app-state", "--app", $appSelector, "--window-id", "$WindowId", "--screenshot-scale", "1", "--screenshot-format", "jpeg", "--json")
}
