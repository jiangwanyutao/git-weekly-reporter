// 桌面自动化桥接模块：通过持久化本地原生助手进程（Windows PowerShell Win32/UIA，macOS Swift CG/AX）
// 提供窗口查找、截图缩放、UIA 树读取、点击、剪贴板粘贴与按键能力，并在 Rust 层强制执行禁止提交守卫。

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

#[cfg(target_os = "windows")]
const WINDOWS_SCRIPT: &str = include_str!("../scripts/computer_windows.ps1");

#[cfg(target_os = "macos")]
const MACOS_SCRIPT: &str = include_str!("../scripts/computer_macos.swift");

// 绝对禁止点击的按钮关键词（防误触提交/发送）
pub const FORBIDDEN_CLICK_KEYWORDS: &[&str] = &[
    "提交",
    "发送",
    "立即提交",
    "确认提交",
    "直接提交",
    "提交日志",
    "发送日志",
    "submit",
    "send",
];

// 校验标签是否命中禁止点击名单；命中返回对应关键词
pub fn find_forbidden_click_keyword(label: &str) -> Option<&'static str> {
    let normalized = label.trim().to_lowercase();
    if normalized.is_empty() {
        return None;
    }
    for &kw in FORBIDDEN_CLICK_KEYWORDS {
        if normalized.contains(kw) {
            return Some(kw);
        }
    }
    None
}

// 截图像素坐标 -> 窗口内物理像素坐标（支持任意等比/非等比缩放）
#[allow(dead_code)]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowLocalPoint {
    pub local_x: i32,
    pub local_y: i32,
}

#[allow(dead_code)]
pub fn image_point_to_window_local(
    image_x: f64,
    image_y: f64,
    image_width: u32,
    image_height: u32,
    window_width: u32,
    window_height: u32,
) -> Result<WindowLocalPoint, String> {
    if image_width == 0 || image_height == 0 || window_width == 0 || window_height == 0 {
        return Err("截图或窗口尺寸无效，无法换算坐标".to_string());
    }
    if !image_x.is_finite() || !image_y.is_finite() {
        return Err("截图坐标不是有限数值".to_string());
    }
    if image_x < 0.0 || image_y < 0.0 || image_x > image_width as f64 || image_y > image_height as f64 {
        return Err(format!(
            "截图坐标 ({image_x:.1}, {image_y:.1}) 超出截图尺寸 ({image_width}x{image_height})"
        ));
    }
    let scale_x = window_width as f64 / image_width as f64;
    let scale_y = window_height as f64 / image_height as f64;
    let local_x = ((image_x * scale_x).round() as i32).clamp(0, window_width.saturating_sub(1) as i32);
    let local_y = ((image_y * scale_y).round() as i32).clamp(0, window_height.saturating_sub(1) as i32);
    Ok(WindowLocalPoint { local_x, local_y })
}

struct HelperProcess {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
}

impl HelperProcess {
    fn is_alive(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }

    fn kill(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Drop for HelperProcess {
    fn drop(&mut self) {
        self.kill();
    }
}

#[derive(Default)]
pub struct ComputerState {
    helper: Arc<Mutex<Option<HelperProcess>>>,
    next_id: AtomicU64,
}

#[cfg(target_os = "windows")]
fn materialize_script(file_name: &str, content: &str) -> Result<PathBuf, String> {
    let path = std::env::temp_dir().join(file_name);
    let needs_write = match std::fs::read_to_string(&path) {
        Ok(existing) => existing != content,
        Err(_) => true,
    };
    if needs_write {
        std::fs::write(&path, content).map_err(|e| format!("写入桌面自动化脚本失败: {e}"))?;
    }
    Ok(path)
}

#[cfg(target_os = "macos")]
fn materialize_script(file_name: &str, content: &str) -> Result<PathBuf, String> {
    let path = std::env::temp_dir().join(file_name);
    let needs_write = match std::fs::read_to_string(&path) {
        Ok(existing) => existing != content,
        Err(_) => true,
    };
    if needs_write {
        std::fs::write(&path, content).map_err(|e| format!("写入 macOS 桌面自动化脚本失败: {e}"))?;
    }
    Ok(path)
}

fn spawn_helper() -> Result<HelperProcess, String> {
    #[cfg(target_os = "windows")]
    let mut cmd = {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        let script_path = materialize_script("ai-weekly-reporter-computer-v16.ps1", WINDOWS_SCRIPT)?;
        let mut c = Command::new("powershell.exe");
        c.args([
            "-NoProfile",
            "-NonInteractive",
            "-STA",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            &script_path.to_string_lossy(),
            "-Serve",
        ])
        .creation_flags(CREATE_NO_WINDOW);
        c
    };

    #[cfg(target_os = "macos")]
    let mut cmd = {
        let script_path = materialize_script("ai-weekly-reporter-computer-v6.swift", MACOS_SCRIPT)?;
        let mut c = Command::new("swift");
        c.args([&script_path.to_string_lossy(), "-Serve"]);
        c
    };

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        return Err("当前操作系统暂不支持桌面自动化，仅支持 Windows 和 macOS".to_string());
    }

    #[cfg(any(target_os = "windows", target_os = "macos"))]
    {
        let mut child = cmd
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("启动桌面自动化服务失败: {e}"))?;

        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| "无法打开桌面自动化服务标准输入".to_string())?;
        let stdout_raw = child
            .stdout
            .take()
            .ok_or_else(|| "无法打开桌面自动化服务标准输出".to_string())?;
        let mut stdout = BufReader::new(stdout_raw);

        // 等待助手打印 {"ready":true} 就绪信号
        let mut ready_line = String::new();
        let bytes = stdout
            .read_line(&mut ready_line)
            .map_err(|e| format!("等待桌面自动化服务就绪失败: {e}"))?;
        if bytes == 0 {
            let mut stderr_msg = String::new();
            if let Some(mut stderr) = child.stderr.take() {
                let _ = std::io::Read::read_to_string(&mut stderr, &mut stderr_msg);
            }
            let _ = child.kill();
            return Err(format!(
                "桌面自动化服务启动异常退出: {}",
                stderr_msg.trim()
            ));
        }
        let parsed: Value = serde_json::from_str(ready_line.trim()).map_err(|e| {
            format!(
                "桌面自动化服务就绪输出无效 ({e}): {}",
                ready_line.trim()
            )
        })?;
        if parsed.get("ready").and_then(Value::as_bool) != Some(true) {
            let _ = child.kill();
            return Err(format!("桌面自动化服务未就绪: {}", ready_line.trim()));
        }

        Ok(HelperProcess {
            child,
            stdin,
            stdout,
        })
    }
}

impl ComputerState {
    fn send_op(&self, mut payload: Value) -> Result<Value, String> {
        let req_id = self.next_id.fetch_add(1, Ordering::Relaxed) + 1;
        if let Some(obj) = payload.as_object_mut() {
            obj.insert("requestId".to_string(), json!(req_id));
        }

        let mut guard = self
            .helper
            .lock()
            .map_err(|_| "桌面自动化状态锁异常".to_string())?;

        // 如果助手进程尚未启动或已退出，重新拉起
        let need_spawn = match guard.as_mut() {
            Some(proc) => !proc.is_alive(),
            None => true,
        };
        if need_spawn {
            *guard = Some(spawn_helper()?);
        }

        let proc = guard.as_mut().ok_or_else(|| "桌面自动化服务未初始化".to_string())?;
        let line = serde_json::to_string(&payload)
            .map_err(|e| format!("序列化桌面操作请求失败: {e}"))?;

        if let Err(e) = writeln!(proc.stdin, "{line}").and_then(|_| proc.stdin.flush()) {
            *guard = None;
            return Err(format!("发送桌面操作请求失败: {e}"));
        }

        let mut resp_line = String::new();
        let read_res = proc.stdout.read_line(&mut resp_line);
        match read_res {
            Ok(0) => {
                *guard = None;
                return Err("桌面自动化服务意外断开连接".to_string());
            }
            Err(e) => {
                *guard = None;
                return Err(format!("读取桌面操作响应失败: {e}"));
            }
            Ok(_) => {}
        }

        let resp: Value = serde_json::from_str(resp_line.trim()).map_err(|e| {
            *guard = None;
            format!("解析桌面操作响应失败 ({e})")
        })?;

        if resp.get("requestId").and_then(Value::as_u64) != Some(req_id) {
            *guard = None;
            return Err("桌面自动化服务响应编号不匹配，已重置会话".to_string());
        }

        if resp.get("ok").and_then(Value::as_bool) != Some(true) {
            let msg = resp
                .get("error")
                .and_then(Value::as_str)
                .unwrap_or("桌面操作执行失败");
            return Err(msg.to_string());
        }

        Ok(resp)
    }

    pub fn reset(&self) {
        if let Ok(mut guard) = self.helper.lock() {
            *guard = None;
        }
    }
}

#[tauri::command]
pub async fn computer_list_windows(
    process_name: Option<String>,
    state: tauri::State<'_, ComputerState>,
) -> Result<Value, String> {
    let helper = state.helper.clone();
    let req_id = state.next_id.fetch_add(1, Ordering::Relaxed) + 1;
    tauri::async_runtime::spawn_blocking(move || {
        let st = ComputerState {
            helper,
            next_id: AtomicU64::new(req_id.saturating_sub(1)),
        };
        st.send_op(json!({
            "op": "list_windows",
            "processName": process_name,
        }))
    })
    .await
    .map_err(|e| format!("桌面窗口列表任务失败: {e}"))?
}

#[tauri::command]
pub async fn computer_find_dingtalk(
    state: tauri::State<'_, ComputerState>,
) -> Result<Value, String> {
    let helper = state.helper.clone();
    let req_id = state.next_id.fetch_add(1, Ordering::Relaxed) + 1;
    tauri::async_runtime::spawn_blocking(move || {
        let st = ComputerState {
            helper,
            next_id: AtomicU64::new(req_id.saturating_sub(1)),
        };
        st.send_op(json!({ "op": "find_dingtalk" }))
    })
    .await
    .map_err(|e| format!("查找钉钉窗口任务失败: {e}"))?
}

#[tauri::command]
pub async fn computer_capture_window(
    window_id: i64,
    max_edge: Option<u32>,
    jpeg_quality: Option<u32>,
    bring_to_front: Option<bool>,
    state: tauri::State<'_, ComputerState>,
) -> Result<Value, String> {
    let helper = state.helper.clone();
    let req_id = state.next_id.fetch_add(1, Ordering::Relaxed) + 1;
    tauri::async_runtime::spawn_blocking(move || {
        let st = ComputerState {
            helper,
            next_id: AtomicU64::new(req_id.saturating_sub(1)),
        };
        st.send_op(json!({
            "op": "capture_window",
            "windowId": window_id,
            "maxEdge": max_edge.unwrap_or(1280),
            "jpegQuality": jpeg_quality.unwrap_or(82),
            "bringToFront": bring_to_front.unwrap_or(false),
        }))
    })
    .await
    .map_err(|e| format!("窗口截图任务失败: {e}"))?
}

#[tauri::command]
pub async fn computer_observe_window(
    window_id: i64,
    include_uia: Option<bool>,
    include_ocr: Option<bool>,
    include_screenshot: Option<bool>,
    annotate: Option<bool>,
    max_nodes: Option<u32>,
    max_edge: Option<u32>,
    jpeg_quality: Option<u32>,
    bring_to_front: Option<bool>,
    query: Option<String>,
    state: tauri::State<'_, ComputerState>,
) -> Result<Value, String> {
    let helper = state.helper.clone();
    let req_id = state.next_id.fetch_add(1, Ordering::Relaxed) + 1;
    tauri::async_runtime::spawn_blocking(move || {
        let st = ComputerState {
            helper,
            next_id: AtomicU64::new(req_id.saturating_sub(1)),
        };
        st.send_op(json!({
            "op": "observe_window",
            "windowId": window_id,
            "includeUia": include_uia.unwrap_or(true),
            "includeOcr": include_ocr.unwrap_or(true),
            "includeScreenshot": include_screenshot.unwrap_or(false),
            "annotate": annotate.unwrap_or(true),
            "maxNodes": max_nodes.unwrap_or(150),
            "maxEdge": max_edge.unwrap_or(1280),
            "jpegQuality": jpeg_quality.unwrap_or(72),
            "bringToFront": bring_to_front.unwrap_or(false),
            "query": query,
        }))
    })
    .await
    .map_err(|e| format!("融合观察窗口任务失败: {e}"))?
}

#[tauri::command]
pub async fn computer_get_uia_tree(
    window_id: i64,
    query: Option<String>,
    max_nodes: Option<u32>,
    max_depth: Option<u32>,
    include_owned_dialogs: Option<bool>,
    state: tauri::State<'_, ComputerState>,
) -> Result<Value, String> {
    let helper = state.helper.clone();
    let req_id = state.next_id.fetch_add(1, Ordering::Relaxed) + 1;
    tauri::async_runtime::spawn_blocking(move || {
        let st = ComputerState {
            helper,
            next_id: AtomicU64::new(req_id.saturating_sub(1)),
        };
        st.send_op(json!({
            "op": "get_uia_tree",
            "windowId": window_id,
            "query": query,
            "maxNodes": max_nodes.unwrap_or(220),
            "maxDepth": max_depth.unwrap_or(14),
            "includeOwnedDialogs": include_owned_dialogs.unwrap_or(true),
        }))
    })
    .await
    .map_err(|e| format!("读取 UIA 树任务失败: {e}"))?
}

#[tauri::command]
pub async fn computer_click_element(
    window_id: i64,
    element_index: i32,
    expected_label: Option<String>,
    expected_process: Option<String>,
    bring_to_front: Option<bool>,
    state: tauri::State<'_, ComputerState>,
) -> Result<Value, String> {
    // Rust 层先拦截禁止点击的标签
    if let Some(ref label) = expected_label {
        if let Some(kw) = find_forbidden_click_keyword(label) {
            return Err(format!(
                "forbidden_action: 禁止点击包含「{kw}」的按钮（{label}），自动填写严禁提交"
            ));
        }
    }
    let helper = state.helper.clone();
    let req_id = state.next_id.fetch_add(1, Ordering::Relaxed) + 1;
    tauri::async_runtime::spawn_blocking(move || {
        let st = ComputerState {
            helper,
            next_id: AtomicU64::new(req_id.saturating_sub(1)),
        };
        st.send_op(json!({
            "op": "click_element",
            "windowId": window_id,
            "elementIndex": element_index,
            "expectedProcess": expected_process,
            "bringToFront": bring_to_front.unwrap_or(false),
            "forbiddenKeywords": FORBIDDEN_CLICK_KEYWORDS,
        }))
    })
    .await
    .map_err(|e| format!("点击元素任务失败: {e}"))?
}

#[tauri::command]
pub async fn computer_click_point(
    window_id: i64,
    local_x: f64,
    local_y: f64,
    bring_to_front: Option<bool>,
    expected_process: Option<String>,
    click_count: Option<u32>,
    target_label: Option<String>,
    state: tauri::State<'_, ComputerState>,
) -> Result<Value, String> {
    if let Some(ref label) = target_label {
        if let Some(kw) = find_forbidden_click_keyword(label) {
            return Err(format!(
                "forbidden_action: 禁止点击包含「{kw}」的目标（{label}），自动填写严禁提交"
            ));
        }
    }
    let helper = state.helper.clone();
    let req_id = state.next_id.fetch_add(1, Ordering::Relaxed) + 1;
    tauri::async_runtime::spawn_blocking(move || {
        let st = ComputerState {
            helper,
            next_id: AtomicU64::new(req_id.saturating_sub(1)),
        };
        st.send_op(json!({
            "op": "click_point",
            "windowId": window_id,
            "localX": local_x,
            "localY": local_y,
            "bringToFront": bring_to_front.unwrap_or(true),
            "expectedProcess": expected_process,
            "clickCount": click_count.unwrap_or(1),
        }))
    })
    .await
    .map_err(|e| format!("坐标点击任务失败: {e}"))?
}

#[tauri::command]
pub async fn computer_paste_text(
    window_id: i64,
    text: String,
    expected_process: Option<String>,
    clipboard_delay_ms: Option<u32>,
    after_paste_delay_ms: Option<u32>,
    state: tauri::State<'_, ComputerState>,
) -> Result<Value, String> {
    let helper = state.helper.clone();
    let req_id = state.next_id.fetch_add(1, Ordering::Relaxed) + 1;
    tauri::async_runtime::spawn_blocking(move || {
        let st = ComputerState {
            helper,
            next_id: AtomicU64::new(req_id.saturating_sub(1)),
        };
        st.send_op(json!({
            "op": "paste_text",
            "windowId": window_id,
            "text": text,
            "expectedProcess": expected_process,
            "clipboardDelayMs": clipboard_delay_ms.unwrap_or(40),
            "afterPasteDelayMs": after_paste_delay_ms.unwrap_or(130),
        }))
    })
    .await
    .map_err(|e| format!("粘贴文本任务失败: {e}"))?
}

#[tauri::command]
pub async fn computer_press_key(
    window_id: i64,
    key: String,
    modifiers: Option<Vec<String>>,
    expected_process: Option<String>,
    delay_ms: Option<u32>,
    state: tauri::State<'_, ComputerState>,
) -> Result<Value, String> {
    let helper = state.helper.clone();
    let req_id = state.next_id.fetch_add(1, Ordering::Relaxed) + 1;
    tauri::async_runtime::spawn_blocking(move || {
        let st = ComputerState {
            helper,
            next_id: AtomicU64::new(req_id.saturating_sub(1)),
        };
        st.send_op(json!({
            "op": "press_key",
            "windowId": window_id,
            "key": key,
            "modifiers": modifiers.unwrap_or_default(),
            "expectedProcess": expected_process,
            "delayMs": delay_ms.unwrap_or(50),
        }))
    })
    .await
    .map_err(|e| format!("按键任务失败: {e}"))?
}

#[tauri::command]
pub async fn computer_type_text(
    window_id: i64,
    text: String,
    expected_process: Option<String>,
    delay_ms: Option<u32>,
    state: tauri::State<'_, ComputerState>,
) -> Result<Value, String> {
    let helper = state.helper.clone();
    let req_id = state.next_id.fetch_add(1, Ordering::Relaxed) + 1;
    tauri::async_runtime::spawn_blocking(move || {
        let st = ComputerState {
            helper,
            next_id: AtomicU64::new(req_id.saturating_sub(1)),
        };
        st.send_op(json!({
            "op": "type_text",
            "windowId": window_id,
            "text": text,
            "expectedProcess": expected_process,
            "delayMs": delay_ms.unwrap_or(40),
        }))
    })
    .await
    .map_err(|e| format!("输入文本任务失败: {e}"))?
}

#[tauri::command]
pub async fn computer_scroll(
    window_id: i64,
    local_x: f64,
    local_y: f64,
    delta_y: i32,
    bring_to_front: Option<bool>,
    expected_process: Option<String>,
    state: tauri::State<'_, ComputerState>,
) -> Result<Value, String> {
    let helper = state.helper.clone();
    let req_id = state.next_id.fetch_add(1, Ordering::Relaxed) + 1;
    tauri::async_runtime::spawn_blocking(move || {
        let st = ComputerState {
            helper,
            next_id: AtomicU64::new(req_id.saturating_sub(1)),
        };
        st.send_op(json!({
            "op": "scroll",
            "windowId": window_id,
            "localX": local_x,
            "localY": local_y,
            "deltaY": delta_y,
            "bringToFront": bring_to_front.unwrap_or(true),
            "expectedProcess": expected_process,
        }))
    })
    .await
    .map_err(|e| format!("滚动任务失败: {e}"))?
}

#[derive(Debug, Clone, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalPointInput {
    pub local_x: f64,
    pub local_y: f64,
}

#[tauri::command]
pub async fn computer_drag(
    window_id: i64,
    start_local_x: f64,
    start_local_y: f64,
    end_local_x: f64,
    end_local_y: f64,
    steps: Option<u32>,
    duration_ms: Option<u32>,
    expected_process: Option<String>,
    state: tauri::State<'_, ComputerState>,
) -> Result<Value, String> {
    let helper = state.helper.clone();
    let req_id = state.next_id.fetch_add(1, Ordering::Relaxed) + 1;
    tauri::async_runtime::spawn_blocking(move || {
        let st = ComputerState {
            helper,
            next_id: AtomicU64::new(req_id.saturating_sub(1)),
        };
        st.send_op(json!({
            "op": "drag",
            "windowId": window_id,
            "startLocalX": start_local_x,
            "startLocalY": start_local_y,
            "endLocalX": end_local_x,
            "endLocalY": end_local_y,
            "steps": steps.unwrap_or(12),
            "durationMs": duration_ms.unwrap_or(180),
            "expectedProcess": expected_process,
        }))
    })
    .await
    .map_err(|e| format!("拖拽任务失败: {e}"))?
}

#[tauri::command]
pub async fn computer_batch_click_points(
    window_id: i64,
    points: Vec<LocalPointInput>,
    delay_ms: Option<u32>,
    expected_process: Option<String>,
    target_label: Option<String>,
    state: tauri::State<'_, ComputerState>,
) -> Result<Value, String> {
    if let Some(ref label) = target_label {
        if let Some(kw) = find_forbidden_click_keyword(label) {
            return Err(format!(
                "forbidden_action: 禁止批量点击包含「{kw}」的目标（{label}）"
            ));
        }
    }
    let helper = state.helper.clone();
    let req_id = state.next_id.fetch_add(1, Ordering::Relaxed) + 1;
    tauri::async_runtime::spawn_blocking(move || {
        let st = ComputerState {
            helper,
            next_id: AtomicU64::new(req_id.saturating_sub(1)),
        };
        st.send_op(json!({
            "op": "batch_click_points",
            "windowId": window_id,
            "points": points,
            "delayMs": delay_ms.unwrap_or(120),
            "expectedProcess": expected_process,
        }))
    })
    .await
    .map_err(|e| format!("批量坐标点击任务失败: {e}"))?
}

#[tauri::command]
pub async fn computer_batch_click(
    window_id: i64,
    local_x: f64,
    local_y: f64,
    count: u32,
    delay_ms: Option<u32>,
    expected_process: Option<String>,
    target_label: Option<String>,
    state: tauri::State<'_, ComputerState>,
) -> Result<Value, String> {
    if let Some(ref label) = target_label {
        if let Some(kw) = find_forbidden_click_keyword(label) {
            return Err(format!(
                "forbidden_action: 禁止批量点击包含「{kw}」的目标（{label}）"
            ));
        }
    }
    let helper = state.helper.clone();
    let req_id = state.next_id.fetch_add(1, Ordering::Relaxed) + 1;
    tauri::async_runtime::spawn_blocking(move || {
        let st = ComputerState {
            helper,
            next_id: AtomicU64::new(req_id.saturating_sub(1)),
        };
        st.send_op(json!({
            "op": "batch_click",
            "windowId": window_id,
            "localX": local_x,
            "localY": local_y,
            "count": count,
            "delayMs": delay_ms.unwrap_or(140),
            "expectedProcess": expected_process,
        }))
    })
    .await
    .map_err(|e| format!("批量点击任务失败: {e}"))?
}

#[tauri::command]
pub async fn computer_batch_fill_rows(
    window_id: i64,
    start_local_x: f64,
    start_local_y: f64,
    items: Vec<String>,
    progress_value: Option<String>,
    clipboard_delay_ms: Option<u32>,
    paste_delay_ms: Option<u32>,
    tab_delay_ms: Option<u32>,
    expected_process: Option<String>,
    state: tauri::State<'_, ComputerState>,
) -> Result<Value, String> {
    let helper = state.helper.clone();
    let req_id = state.next_id.fetch_add(1, Ordering::Relaxed) + 1;
    tauri::async_runtime::spawn_blocking(move || {
        let st = ComputerState {
            helper,
            next_id: AtomicU64::new(req_id.saturating_sub(1)),
        };
        st.send_op(json!({
            "op": "batch_fill_rows",
            "windowId": window_id,
            "startLocalX": start_local_x,
            "startLocalY": start_local_y,
            "items": items,
            "progressValue": progress_value.unwrap_or_else(|| "100".to_string()),
            "clipboardDelayMs": clipboard_delay_ms.unwrap_or(40),
            "pasteDelayMs": paste_delay_ms.unwrap_or(130),
            "tabDelayMs": tab_delay_ms.unwrap_or(65),
            "expectedProcess": expected_process,
        }))
    })
    .await
    .map_err(|e| format!("批量填写表格行任务失败: {e}"))?
}

#[tauri::command]
pub async fn computer_update_hud(
    window_id: i64,
    text: String,
    tone: Option<String>,
    marker_local_x: Option<f64>,
    marker_local_y: Option<f64>,
    state: tauri::State<'_, ComputerState>,
) -> Result<Value, String> {
    let helper = state.helper.clone();
    let req_id = state.next_id.fetch_add(1, Ordering::Relaxed) + 1;
    tauri::async_runtime::spawn_blocking(move || {
        let st = ComputerState {
            helper,
            next_id: AtomicU64::new(req_id.saturating_sub(1)),
        };
        st.send_op(json!({
            "op": "hud_update",
            "windowId": window_id,
            "text": text,
            "tone": tone.unwrap_or_else(|| "normal".to_string()),
            "markerLocalX": marker_local_x,
            "markerLocalY": marker_local_y,
        }))
    })
    .await
    .map_err(|e| format!("更新悬浮提示层失败: {e}"))?
}

#[tauri::command]
pub async fn computer_hide_hud(
    state: tauri::State<'_, ComputerState>,
) -> Result<Value, String> {
    let helper = state.helper.clone();
    let req_id = state.next_id.fetch_add(1, Ordering::Relaxed) + 1;
    tauri::async_runtime::spawn_blocking(move || {
        let st = ComputerState {
            helper,
            next_id: AtomicU64::new(req_id.saturating_sub(1)),
        };
        st.send_op(json!({ "op": "hud_hide" }))
    })
    .await
    .map_err(|e| format!("隐藏悬浮提示层失败: {e}"))?
}

#[tauri::command]
pub async fn computer_warmup(
    state: tauri::State<'_, ComputerState>,
) -> Result<Value, String> {
    let helper = state.helper.clone();
    let req_id = state.next_id.fetch_add(1, Ordering::Relaxed) + 1;
    tauri::async_runtime::spawn_blocking(move || {
        let st = ComputerState {
            helper,
            next_id: AtomicU64::new(req_id.saturating_sub(1)),
        };
        st.send_op(json!({ "op": "ping" }))
    })
    .await
    .map_err(|e| format!("预热桌面自动化服务失败: {e}"))?
}

#[tauri::command]
pub fn computer_reset_session(state: tauri::State<'_, ComputerState>) {
    state.reset();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn forbidden_click_blocks_submit_and_send_variants() {
        for blocked in ["提交", "立即提交", "确认提交", "发送", "发送日志", "Submit", "Send Report"] {
            assert!(
                find_forbidden_click_keyword(blocked).is_some(),
                "应当拦截按钮：{blocked}"
            );
        }
        for allowed in ["清除草稿", "确定", "写日志", "删除", "添加", "研发四组周报", "取消"] {
            assert!(
                find_forbidden_click_keyword(allowed).is_none(),
                "不应误拦截按钮：{allowed}"
            );
        }
    }

    #[test]
    fn image_point_scales_accurately_across_dpi_and_downscale() {
        // 模拟 150% DPI 物理窗口 1920x1080 缩放到 1280x720 截图
        let pt = image_point_to_window_local(640.0, 360.0, 1280, 720, 1920, 1080).unwrap();
        assert_eq!(pt, WindowLocalPoint { local_x: 960, local_y: 540 });

        // 边界点不越界（夹紧到 width-1 / height-1）
        let edge = image_point_to_window_local(1280.0, 720.0, 1280, 720, 1920, 1080).unwrap();
        assert_eq!(edge, WindowLocalPoint { local_x: 1919, local_y: 1079 });

        // 越界或非法维度直接报错
        assert!(image_point_to_window_local(-1.0, 10.0, 1280, 720, 1920, 1080).is_err());
        assert!(image_point_to_window_local(1300.0, 10.0, 1280, 720, 1920, 1080).is_err());
        assert!(image_point_to_window_local(10.0, 10.0, 0, 720, 1920, 1080).is_err());
    }
}
