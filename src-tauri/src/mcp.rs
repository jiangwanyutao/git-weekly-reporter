use axum::{
    extract::{Request, State},
    http::{header, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    Router,
};
use rmcp::{
    model::{
        CallToolRequestParams, CallToolResponse, CallToolResult, ContentBlock, Implementation,
        JsonObject, ListToolsResult, PaginatedRequestParams, ServerCapabilities, ServerConfig,
        Tool, ToolAnnotations,
    },
    service::RequestContext,
    transport::streamable_http_server::{
        session::local::LocalSessionManager, StreamableHttpServerConfig, StreamableHttpService,
    },
    ErrorData, RoleServer, ServerHandler,
};
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    net::IpAddr,
    sync::{Arc, Mutex as StdMutex},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::Emitter;
use tokio::sync::{oneshot, Mutex as AsyncMutex};
use tokio_util::sync::CancellationToken;

const TOOL_CALL_TIMEOUT: Duration = Duration::from_secs(60);
const MCP_INSTRUCTIONS: &str =
    "先调用 build_report_prompt 获取完整提示词，按提示词写周报，写完调用 save_report 存回软件；需要细节时用 get_commits 查询提交。";
const ALLOWED_TOOL_NAMES: &[&str] = &[
    "list_projects",
    "get_commits",
    "list_prompt_templates",
    "get_prompt_template",
    "build_report_prompt",
    "list_reports",
    "get_report",
    "save_report",
];

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpLastCall {
    pub client: String,
    pub tool: String,
    pub at: u64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpStatus {
    pub running: bool,
    pub url: Option<String>,
    pub last_call: Option<McpLastCall>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct McpToolCallEvent {
    id: String,
    name: String,
    args: Value,
    client: String,
}

pub struct McpToolReply {
    ok: bool,
    result: Option<Value>,
    error: Option<String>,
}

type PendingMap = Arc<StdMutex<HashMap<String, oneshot::Sender<McpToolReply>>>>;
type LastCallSlot = Arc<StdMutex<Option<McpLastCall>>>;

struct RunningServer {
    cancel: CancellationToken,
    join_handle: tauri::async_runtime::JoinHandle<()>,
    alive: Arc<std::sync::atomic::AtomicBool>,
    url: String,
    host: String,
    port: u16,
    token: String,
}

#[derive(Default)]
pub struct McpState {
    server: AsyncMutex<Option<RunningServer>>,
    pending: PendingMap,
    last_call: LastCallSlot,
}

#[derive(Clone)]
struct AuthState {
    token: Arc<String>,
}

#[derive(Clone)]
struct WeeklyReporterMcpServer {
    app_handle: tauri::AppHandle,
    pending: PendingMap,
    last_call: LastCallSlot,
}

/// 常量时间字节比较，避免通过响应时间推测访问令牌。
fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    let len_diff = a.len() ^ b.len();
    let max_len = a.len().max(b.len());
    let mut diff: u8 = 0;
    for i in 0..max_len {
        let x = a.get(i).copied().unwrap_or(0);
        let y = b.get(i).copied().unwrap_or(0);
        diff |= std::hint::black_box(x ^ y);
    }
    len_diff == 0 && std::hint::black_box(diff) == 0
}

/// 校验 Authorization 请求头是否携带匹配的 Bearer 访问令牌。
pub(crate) fn verify_bearer_token(header_value: Option<&str>, expected_token: &str) -> bool {
    if expected_token.is_empty() {
        return false;
    }
    let Some(raw) = header_value else {
        return false;
    };
    let Some(provided) = raw.strip_prefix("Bearer ") else {
        return false;
    };
    constant_time_eq(provided.as_bytes(), expected_token.as_bytes())
}

/// 校验 Origin 头，只允许 http://127.0.0.1 或 http://localhost（可选有效端口），防范 DNS rebinding。
pub(crate) fn is_allowed_origin(origin: &str) -> bool {
    let rest = if let Some(r) = origin.strip_prefix("http://127.0.0.1") {
        r
    } else if let Some(r) = origin.strip_prefix("http://localhost") {
        r
    } else {
        return false;
    };
    if rest.is_empty() {
        return true;
    }
    let Some(port_str) = rest.strip_prefix(':') else {
        return false;
    };
    if port_str.is_empty() || !port_str.bytes().all(|b| b.is_ascii_digit()) {
        return false;
    }
    port_str.parse::<u16>().is_ok_and(|port| port >= 1)
}

async fn security_middleware(
    State(auth): State<AuthState>,
    req: Request,
    next: Next,
) -> Response {
    if let Some(origin_val) = req.headers().get(header::ORIGIN) {
        let allowed = origin_val
            .to_str()
            .ok()
            .is_some_and(is_allowed_origin);
        if !allowed {
            return (StatusCode::FORBIDDEN, "Forbidden origin").into_response();
        }
    }

    let auth_header = req
        .headers()
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok());
    if !verify_bearer_token(auth_header, &auth.token) {
        return (StatusCode::UNAUTHORIZED, "Unauthorized").into_response();
    }

    next.run(req).await
}

fn json_object(value: Value) -> Arc<JsonObject> {
    match value {
        Value::Object(map) => Arc::new(map),
        _ => Arc::new(JsonObject::new()),
    }
}

fn readonly_annotations(title: &str) -> ToolAnnotations {
    ToolAnnotations::with_title(title)
        .read_only(true)
        .destructive(false)
        .idempotent(true)
        .open_world(false)
}

fn build_tool_list() -> Vec<Tool> {
    let mut list_projects = Tool::new(
        "list_projects",
        "列出应用内已启用的 Git 项目：名称、别名、路径、分支设置和作者设置。",
        json_object(json!({
            "type": "object",
            "properties": {},
            "additionalProperties": false
        })),
    );
    list_projects.annotations = Some(readonly_annotations("列出启用的 Git 项目"));

    let mut get_commits = Tool::new(
        "get_commits",
        "按时间范围（YYYY-MM-DD）、项目和作者查询启用项目的 Git 提交记录。",
        json_object(json!({
            "type": "object",
            "properties": {
                "since": {
                    "type": "string",
                    "description": "起始日期，格式 YYYY-MM-DD（含当天 00:00:00）"
                },
                "until": {
                    "type": "string",
                    "description": "结束日期，格式 YYYY-MM-DD（含当天 23:59:59）"
                },
                "projects": {
                    "type": "array",
                    "items": { "type": "string" },
                    "description": "可选，按项目名称或别名筛选"
                },
                "author": {
                    "type": "string",
                    "description": "可选，按提交作者筛选；不传时使用应用设置里的全局作者筛选"
                }
            },
            "required": ["since", "until"],
            "additionalProperties": false
        })),
    );
    get_commits.annotations = Some(readonly_annotations("查询 Git 提交记录"));

    let mut list_prompt_templates = Tool::new(
        "list_prompt_templates",
        "列出全部周报提示词模板（内置模板和我的模板），并标出当前在用的模板。",
        json_object(json!({
            "type": "object",
            "properties": {},
            "additionalProperties": false
        })),
    );
    list_prompt_templates.annotations = Some(readonly_annotations("列出提示词模板"));

    let mut get_prompt_template = Tool::new(
        "get_prompt_template",
        "按模板 ID 读取一个提示词模板的完整正文。",
        json_object(json!({
            "type": "object",
            "properties": {
                "id": {
                    "type": "string",
                    "description": "模板 ID，可从 list_prompt_templates 获取"
                }
            },
            "required": ["id"],
            "additionalProperties": false
        })),
    );
    get_prompt_template.annotations = Some(readonly_annotations("读取提示词模板全文"));

    let mut build_report_prompt = Tool::new(
        "build_report_prompt",
        "生成与应用内完全一致的周报完整提示词（已包含清洗归并后的提交记录与项目背景信息）。",
        json_object(json!({
            "type": "object",
            "properties": {
                "since": {
                    "type": "string",
                    "description": "起始日期，格式 YYYY-MM-DD"
                },
                "until": {
                    "type": "string",
                    "description": "结束日期，格式 YYYY-MM-DD"
                },
                "template_id": {
                    "type": "string",
                    "description": "可选，指定使用的模板 ID；不传时使用当前在用的模板"
                },
                "projects": {
                    "type": "array",
                    "items": { "type": "string" },
                    "description": "可选，按项目名称或别名筛选"
                }
            },
            "required": ["since", "until"],
            "additionalProperties": false
        })),
    );
    build_report_prompt.annotations = Some(readonly_annotations("构建完整周报提示词"));

    let mut list_reports = Tool::new(
        "list_reports",
        "查询软件里已保存的历史周报。支持传单个 date 或传 since/until 日期范围（两者不能同时传），都不传时返回最近的周报。匹配规则：周报的 dateRange（start 到 end）与查询日期或日期范围有重叠就算命中；结果按 dateRange.end 倒序排列，无匹配时返回空列表和说明。",
        json_object(json!({
            "type": "object",
            "properties": {
                "date": {
                    "type": "string",
                    "description": "可选，查询覆盖这一天的周报，格式 YYYY-MM-DD（不能与 since/until 同时传）"
                },
                "since": {
                    "type": "string",
                    "description": "可选，按日期范围查询的起始日期，格式 YYYY-MM-DD（不能与 date 同时传）"
                },
                "until": {
                    "type": "string",
                    "description": "可选，按日期范围查询的结束日期，格式 YYYY-MM-DD（不能与 date 同时传）"
                },
                "limit": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": 50,
                    "default": 10,
                    "description": "可选，最多返回多少份周报，默认 10，最大 50"
                },
                "include_content": {
                    "type": "boolean",
                    "default": true,
                    "description": "可选，是否返回 Markdown 正文 content，默认 true"
                }
            },
            "additionalProperties": false
        })),
    );
    list_reports.annotations = Some(readonly_annotations("查询已保存的历史周报"));

    let mut get_report = Tool::new(
        "get_report",
        "按周报 ID 读取单份已保存历史周报的完整内容与元信息。",
        json_object(json!({
            "type": "object",
            "properties": {
                "id": {
                    "type": "string",
                    "description": "周报 ID，可从 list_reports 获取"
                }
            },
            "required": ["id"],
            "additionalProperties": false
        })),
    );
    get_report.annotations = Some(readonly_annotations("读取单份历史周报"));

    let mut save_report = Tool::new(
        "save_report",
        "把写好的周报存进历史周报；同一时间范围已有周报时另存一份，不覆盖。",
        json_object(json!({
            "type": "object",
            "properties": {
                "since": {
                    "type": "string",
                    "description": "起始日期，格式 YYYY-MM-DD"
                },
                "until": {
                    "type": "string",
                    "description": "结束日期，格式 YYYY-MM-DD"
                },
                "content": {
                    "type": "string",
                    "description": "周报 Markdown 正文，去掉首尾空白后不能为空"
                },
                "template_id": {
                    "type": "string",
                    "description": "可选，生成该周报使用的模板 ID"
                },
                "projects": {
                    "type": "array",
                    "items": { "type": "string" },
                    "description": "可选，按项目名称或别名指定周报涵盖的项目"
                }
            },
            "required": ["since", "until", "content"],
            "additionalProperties": false
        })),
    );
    save_report.annotations = Some(
        ToolAnnotations::with_title("保存周报到历史周报")
            .read_only(false)
            .destructive(false)
            .idempotent(false)
            .open_world(false),
    );

    vec![
        list_projects,
        get_commits,
        list_prompt_templates,
        get_prompt_template,
        build_report_prompt,
        list_reports,
        get_report,
        save_report,
    ]
}

impl ServerHandler for WeeklyReporterMcpServer {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(Implementation::new(
                "weekly-reporter",
                env!("CARGO_PKG_VERSION"),
            ))
            .with_instructions(MCP_INSTRUCTIONS)
    }

    async fn list_tools(
        &self,
        _request: Option<PaginatedRequestParams>,
        _context: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, ErrorData> {
        Ok(ListToolsResult::with_all_items(build_tool_list()))
    }

    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        context: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, ErrorData> {
        let tool_name = request.name.to_string();
        if !ALLOWED_TOOL_NAMES.contains(&tool_name.as_str()) {
            return Err(ErrorData::invalid_params(
                format!("未知工具: {tool_name}"),
                None,
            ));
        }

        let client_name = context
            .peer
            .peer_info()
            .map(|info| info.client_info.name.clone())
            .filter(|name| !name.trim().is_empty())
            .unwrap_or_else(|| "MCP 客户端".to_string());
        let at = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64;
        if let Ok(mut slot) = self.last_call.lock() {
            *slot = Some(McpLastCall {
                client: client_name.clone(),
                tool: tool_name.clone(),
                at,
            });
        }

        let call_id = uuid::Uuid::new_v4().to_string();
        let (tx, rx) = oneshot::channel();
        {
            let mut map = self
                .pending
                .lock()
                .map_err(|_| ErrorData::internal_error("MCP 工具调用状态不可用", None))?;
            map.insert(call_id.clone(), tx);
        }

        let payload = McpToolCallEvent {
            id: call_id.clone(),
            name: tool_name,
            args: Value::Object(request.arguments.unwrap_or_default()),
            client: client_name,
        };

        if let Err(err) = self.app_handle.emit_to("main", "mcp-tool-call", payload) {
            if let Ok(mut map) = self.pending.lock() {
                map.remove(&call_id);
            }
            return Ok(CallToolResult::error(vec![ContentBlock::text(format!(
                "无法通知应用主窗口执行工具: {err}"
            ))])
            .into());
        }

        match tokio::time::timeout(TOOL_CALL_TIMEOUT, rx).await {
            Ok(Ok(reply)) => {
                if reply.ok {
                    let body = serde_json::to_string_pretty(&reply.result.unwrap_or(Value::Null))
                        .map_err(|err| {
                        ErrorData::internal_error(format!("序列化工具结果失败: {err}"), None)
                    })?;
                    Ok(CallToolResult::success(vec![ContentBlock::text(body)]).into())
                } else {
                    let message = reply
                        .error
                        .filter(|msg| !msg.trim().is_empty())
                        .unwrap_or_else(|| "工具执行失败".to_string());
                    Ok(CallToolResult::error(vec![ContentBlock::text(message)]).into())
                }
            }
            Ok(Err(_)) => {
                if let Ok(mut map) = self.pending.lock() {
                    map.remove(&call_id);
                }
                Ok(CallToolResult::error(vec![ContentBlock::text("工具调用通道意外关闭")]).into())
            }
            Err(_) => {
                if let Ok(mut map) = self.pending.lock() {
                    map.remove(&call_id);
                }
                Ok(CallToolResult::error(vec![ContentBlock::text(
                    "应用没有在 60 秒内返回结果",
                )])
                .into())
            }
        }
    }
}

/// 获取本机局域网 IPv4 地址。
fn detect_lan_ipv4() -> Result<String, String> {
    if let Ok(IpAddr::V4(ip)) = local_ip_address::local_ip() {
        if !ip.is_loopback() {
            return Ok(ip.to_string());
        }
    }
    if let Ok(ifas) = local_ip_address::list_afinet_netifas() {
        for (_name, addr) in ifas {
            if let IpAddr::V4(ip) = addr {
                if !ip.is_loopback() && !ip.is_link_local() {
                    return Ok(ip.to_string());
                }
            }
        }
    }
    Err("未能获取本机局域网 IPv4 地址".to_string())
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct PortOwnerInfo {
    pid: u32,
    name: String,
    path: Option<String>,
}

fn parse_windows_netstat_pid(output: &str, port: u16) -> Option<u32> {
    let suffix = format!(":{port}");
    for line in output.lines() {
        let cols: Vec<&str> = line.split_whitespace().collect();
        if cols.len() < 5 {
            continue;
        }
        if !cols[0].eq_ignore_ascii_case("TCP") {
            continue;
        }
        if !cols[3].eq_ignore_ascii_case("LISTENING") {
            continue;
        }
        let local_addr = cols[1];
        if !local_addr.ends_with(&suffix) {
            continue;
        }
        let prefix = &local_addr[..local_addr.len() - suffix.len()];
        if prefix.is_empty() {
            continue;
        }
        if let Ok(pid) = cols[4].parse::<u32>() {
            if pid > 0 {
                return Some(pid);
            }
        }
    }
    None
}

fn parse_macos_lsof_owner(output: &str) -> Option<(u32, Option<String>)> {
    let mut pid: Option<u32> = None;
    let mut cmd: Option<String> = None;
    for line in output.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix('p') {
            if pid.is_none() {
                if let Ok(parsed) = rest.parse::<u32>() {
                    if parsed > 0 {
                        pid = Some(parsed);
                    }
                }
            }
        } else if let Some(rest) = trimmed.strip_prefix('c') {
            if pid.is_some() && cmd.is_none() && !rest.is_empty() {
                cmd = Some(rest.to_string());
            }
        }
    }
    pid.map(|p| (p, cmd))
}

#[cfg(target_os = "windows")]
fn query_windows_process_path(pid: u32) -> Option<String> {
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;

    const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;

    #[link(name = "kernel32")]
    extern "system" {
        fn OpenProcess(dwDesiredAccess: u32, bInheritHandle: i32, dwProcessId: u32) -> *mut std::ffi::c_void;
        fn QueryFullProcessImageNameW(
            hProcess: *mut std::ffi::c_void,
            dwFlags: u32,
            lpExeName: *mut u16,
            lpdwSize: *mut u32,
        ) -> i32;
        fn CloseHandle(hObject: *mut std::ffi::c_void) -> i32;
    }

    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle.is_null() {
            return None;
        }
        let mut buf = vec![0u16; 1024];
        let mut size = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(handle, 0, buf.as_mut_ptr(), &mut size);
        let _ = CloseHandle(handle);
        if ok == 0 || size == 0 {
            return None;
        }
        let path = OsString::from_wide(&buf[..size as usize])
            .to_string_lossy()
            .trim()
            .to_string();
        if path.is_empty() { None } else { Some(path) }
    }
}

#[cfg(target_os = "windows")]
fn query_windows_tasklist_name(pid: u32) -> Option<String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;
    let out = std::process::Command::new("tasklist")
        .args(["/FI", &format!("PID eq {pid}"), "/FO", "CSV", "/NH"])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok()?;
    let text = String::from_utf8_lossy(&out.stdout);
    let first_line = text.lines().find(|l| !l.trim().is_empty())?;
    let trimmed = first_line.trim();
    if !trimmed.starts_with('"') {
        return None;
    }
    let name = trimmed.trim_start_matches('"').split('"').next()?.trim();
    if name.is_empty() { None } else { Some(name.to_string()) }
}

#[cfg(target_os = "windows")]
fn find_port_owner(port: u16) -> Option<PortOwnerInfo> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;
    let out = std::process::Command::new("netstat")
        .args(["-ano", "-p", "tcp"])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok()?;
    let text = String::from_utf8_lossy(&out.stdout);
    let pid = parse_windows_netstat_pid(&text, port)?;
    let path = query_windows_process_path(pid);
    let name = path
        .as_deref()
        .and_then(|p| std::path::Path::new(p).file_name().map(|s| s.to_string_lossy().to_string()))
        .or_else(|| query_windows_tasklist_name(pid))
        .unwrap_or_else(|| "未知进程".to_string());
    Some(PortOwnerInfo { pid, name, path })
}

#[cfg(target_os = "macos")]
fn find_port_owner(port: u16) -> Option<PortOwnerInfo> {
    let out = std::process::Command::new("lsof")
        .args(["-nP", &format!("-iTCP:{port}"), "-sTCP:LISTEN", "-F", "pc"])
        .output()
        .ok()?;
    let text = String::from_utf8_lossy(&out.stdout);
    let (pid, lsof_cmd) = parse_macos_lsof_owner(&text)?;
    let path = std::process::Command::new("ps")
        .args(["-p", &pid.to_string(), "-o", "comm="])
        .output()
        .ok()
        .and_then(|o| {
            let s = String::from_utf8_lossy(&o.stdout).trim().to_string();
            if s.is_empty() { None } else { Some(s) }
        });
    let name = path
        .as_deref()
        .and_then(|p| std::path::Path::new(p).file_name().map(|s| s.to_string_lossy().to_string()))
        .or(lsof_cmd)
        .unwrap_or_else(|| "未知进程".to_string());
    Some(PortOwnerInfo { pid, name, path })
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn find_port_owner(_port: u16) -> Option<PortOwnerInfo> {
    None
}

fn is_ai_weekly_process(owner: &PortOwnerInfo) -> bool {
    let mut hay = owner.name.to_ascii_lowercase();
    if let Some(ref path) = owner.path {
        hay.push(' ');
        hay.push_str(&path.to_ascii_lowercase());
    }
    hay.contains("ai-weekly") || hay.contains("git-weekly-reporter") || hay.contains("ai周报")
}

fn format_port_in_use_error(port: u16, owner: Option<&PortOwnerInfo>) -> String {
    match owner {
        Some(info) if is_ai_weekly_process(info) => match info.path.as_deref() {
            Some(path) if !path.trim().is_empty() => format!(
                "另一个 AI 周报（路径：{path}，PID {}）正在使用端口 {port}，关掉它或换个端口",
                info.pid
            ),
            _ => format!(
                "另一个 AI 周报（{}，PID {}）正在使用端口 {port}，关掉它或换个端口",
                info.name, info.pid
            ),
        },
        Some(info) => format!(
            "端口 {port} 已被 {}（PID {}）占用，关掉它或换个端口再保存",
            info.name, info.pid
        ),
        None => format!("端口 {port} 已被占用，换一个端口再保存"),
    }
}

#[tauri::command]
pub async fn mcp_start(
    host: String,
    port: u16,
    token: String,
    retry_on_addr_in_use: Option<bool>,
    app: tauri::AppHandle,
    state: tauri::State<'_, McpState>,
) -> Result<String, String> {
    if host != "127.0.0.1" && host != "0.0.0.0" {
        return Err("监听地址仅支持 127.0.0.1 或 0.0.0.0".to_string());
    }
    if port < 1024 {
        return Err("端口要填 1024 到 65535 之间的整数".to_string());
    }
    if token.trim().is_empty() {
        return Err("访问令牌不能为空".to_string());
    }

    let mut guard = state.server.lock().await;
    // 若当前进程已在相同 host/port/token 上监听且未退出（如前端刷新或 HMR 重载触发同步），直接复用现有服务，避免误报“另一个 AI 周报占用端口”及断开已连接的 MCP 会话
    if let Some(existing) = guard.as_ref() {
        if existing.alive.load(std::sync::atomic::Ordering::Acquire)
            && !existing.cancel.is_cancelled()
            && existing.host == host
            && existing.port == port
            && existing.token == token
        {
            return Ok(existing.url.clone());
        }
    }

    // 参数变更或旧服务已结束时先平滑停止，确保端口释放后再按新参数启动。
    if let Some(running) = guard.take() {
        running.cancel.cancel();
        let _ = running.join_handle.await;
    }

    let mut bind_result = tokio::net::TcpListener::bind((host.as_str(), port)).await;
    // 启动自动重试或本进程长连接刚断开尚未释放端口时，短暂等待重试，消除自身 PID 占用竞态
    if matches!(&bind_result, Err(e) if e.kind() == std::io::ErrorKind::AddrInUse) {
        let self_pid = std::process::id();
        let max_retries = if retry_on_addr_in_use.unwrap_or(false) { 6 } else { 3 };
        for attempt in 0..max_retries {
            if attempt == 0 {
                let owner_pid = tauri::async_runtime::spawn_blocking(move || {
                    find_port_owner(port).map(|o| o.pid)
                })
                .await
                .ok()
                .flatten();
                if !retry_on_addr_in_use.unwrap_or(false) && owner_pid != Some(self_pid) {
                    break;
                }
            }
            tokio::time::sleep(std::time::Duration::from_millis(250)).await;
            bind_result = tokio::net::TcpListener::bind((host.as_str(), port)).await;
            if bind_result.is_ok() {
                break;
            }
        }
    }

    let listener = match bind_result {
        Ok(listener) => listener,
        Err(err) => {
            if err.kind() == std::io::ErrorKind::AddrInUse {
                let owner = tauri::async_runtime::spawn_blocking(move || find_port_owner(port))
                    .await
                    .ok()
                    .flatten();
                return Err(format_port_in_use_error(port, owner.as_ref()));
            }
            return Err(format!("启动 MCP 服务失败：{err}"));
        }
    };

    let ct = CancellationToken::new();
    let mut config = StreamableHttpServerConfig::default().with_cancellation_token(ct.clone());
    // 局域网模式允许通过局域网 IP 访问，继续由 Bearer 令牌与 Origin 中间件把关。
    if host == "0.0.0.0" {
        config = config.disable_allowed_hosts();
    }

    let pending = state.pending.clone();
    let last_call = state.last_call.clone();
    let service: StreamableHttpService<WeeklyReporterMcpServer, LocalSessionManager> =
        StreamableHttpService::new(
            move || {
                Ok(WeeklyReporterMcpServer {
                    app_handle: app.clone(),
                    pending: pending.clone(),
                    last_call: last_call.clone(),
                })
            },
            LocalSessionManager::default().into(),
            config,
        );

    let auth_state = AuthState {
        token: Arc::new(token.clone()),
    };
    let router = Router::new()
        .route_service("/mcp", service)
        .layer(middleware::from_fn_with_state(auth_state, security_middleware));

    let ct_serve = ct.clone();
    let alive = Arc::new(std::sync::atomic::AtomicBool::new(true));
    let alive_task = alive.clone();
    let join_handle = tauri::async_runtime::spawn(async move {
        let _ = axum::serve(listener, router)
            .with_graceful_shutdown(async move { ct_serve.cancelled_owned().await })
            .await;
        alive_task.store(false, std::sync::atomic::Ordering::Release);
    });

    let display_host = if host == "0.0.0.0" {
        detect_lan_ipv4().unwrap_or_else(|_| "127.0.0.1".to_string())
    } else {
        host.clone()
    };
    let url = format!("http://{display_host}:{port}/mcp");
    *guard = Some(RunningServer {
        cancel: ct,
        join_handle,
        alive,
        url: url.clone(),
        host,
        port,
        token,
    });
    Ok(url)
}

#[tauri::command]
pub async fn mcp_stop(state: tauri::State<'_, McpState>) -> Result<(), String> {
    let mut guard = state.server.lock().await;
    if let Some(running) = guard.take() {
        running.cancel.cancel();
        let _ = running.join_handle.await;
    }
    Ok(())
}

#[tauri::command]
pub async fn mcp_status(state: tauri::State<'_, McpState>) -> Result<McpStatus, String> {
    let guard = state.server.lock().await;
    let last_call = state
        .last_call
        .lock()
        .map_err(|_| "MCP 状态不可用".to_string())?
        .clone();
    Ok(match guard.as_ref() {
        Some(running) => McpStatus {
            running: true,
            url: Some(running.url.clone()),
            last_call,
        },
        None => McpStatus {
            running: false,
            url: None,
            last_call,
        },
    })
}

#[tauri::command]
pub fn mcp_lan_ip() -> Result<String, String> {
    detect_lan_ipv4()
}

#[tauri::command]
pub fn mcp_tool_result(
    id: String,
    ok: bool,
    result: Option<Value>,
    error: Option<String>,
    state: tauri::State<'_, McpState>,
) -> Result<(), String> {
    let tx = state
        .pending
        .lock()
        .map_err(|_| "MCP 工具结果通道不可用".to_string())?
        .remove(&id);
    if let Some(tx) = tx {
        let _ = tx.send(McpToolReply { ok, result, error });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::routing::post;

    #[test]
    fn bearer_token_validation_checks_exact_token_in_constant_time() {
        let token = "gwr_mcp_0123456789abcdef0123456789abcdef";
        assert!(verify_bearer_token(Some(&format!("Bearer {token}")), token));
        assert!(!verify_bearer_token(None, token));
        assert!(!verify_bearer_token(Some(""), token));
        assert!(!verify_bearer_token(Some(token), token));
        assert!(!verify_bearer_token(Some(&format!("bearer {token}")), token));
        assert!(!verify_bearer_token(Some(&format!("Basic {token}")), token));
        assert!(!verify_bearer_token(
            Some("Bearer gwr_mcp_0123456789abcdef0123456789abcde0"),
            token
        ));
        assert!(!verify_bearer_token(Some("Bearer short"), token));
        assert!(!verify_bearer_token(Some("Bearer "), ""));
    }

    #[test]
    fn origin_validation_allows_only_loopback_http_origins() {
        for allowed in [
            "http://127.0.0.1",
            "http://127.0.0.1:1420",
            "http://127.0.0.1:3917",
            "http://localhost",
            "http://localhost:3000",
            "http://localhost:65535",
        ] {
            assert!(is_allowed_origin(allowed), "应允许来源: {allowed}");
        }

        for denied in [
            "",
            "null",
            "https://localhost",
            "https://127.0.0.1:3917",
            "http://localhost.evil.com",
            "http://127.0.0.1.evil.com",
            "http://localhost:3917/path",
            "http://localhost:",
            "http://localhost:0",
            "http://localhost:70000",
            "http://localhost:abc",
            "http://192.168.1.10:3917",
            "https://evil.example",
        ] {
            assert!(!is_allowed_origin(denied), "应拒绝来源: {denied}");
        }
    }

    #[tokio::test]
    async fn middleware_enforces_origin_and_bearer_without_echoing_token() {
        let secret = "gwr_mcp_deadbeefcafebabe0123456789abcdef";
        let auth_state = AuthState {
            token: Arc::new(secret.to_string()),
        };
        let app = Router::new()
            .route("/mcp", post(|| async { "ok" }))
            .layer(middleware::from_fn_with_state(auth_state, security_middleware));

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let ct = CancellationToken::new();
        let ct_serve = ct.clone();
        tokio::spawn(async move {
            let _ = axum::serve(listener, app)
                .with_graceful_shutdown(async move { ct_serve.cancelled_owned().await })
                .await;
        });

        let client = reqwest::Client::new();
        let url = format!("http://{addr}/mcp");

        // 无令牌 -> 401 且不回显令牌
        let res_no_token = client.post(&url).send().await.unwrap();
        assert_eq!(res_no_token.status(), StatusCode::UNAUTHORIZED);
        let body_no_token = res_no_token.text().await.unwrap();
        assert!(!body_no_token.contains(secret));

        // 错误令牌 -> 401 且不回显令牌
        let bad_token = "gwr_mcp_wrong_token_value";
        let res_bad_token = client
            .post(&url)
            .header(header::AUTHORIZATION, format!("Bearer {bad_token}"))
            .send()
            .await
            .unwrap();
        assert_eq!(res_bad_token.status(), StatusCode::UNAUTHORIZED);
        let body_bad_token = res_bad_token.text().await.unwrap();
        assert!(!body_bad_token.contains(secret));
        assert!(!body_bad_token.contains(bad_token));

        // 非法 Origin -> 403
        let res_bad_origin = client
            .post(&url)
            .header(header::ORIGIN, "https://evil.example")
            .header(header::AUTHORIZATION, format!("Bearer {secret}"))
            .send()
            .await
            .unwrap();
        assert_eq!(res_bad_origin.status(), StatusCode::FORBIDDEN);

        // 合法 Origin + 合法令牌 -> 200
        let res_ok = client
            .post(&url)
            .header(header::ORIGIN, "http://localhost:1420")
            .header(header::AUTHORIZATION, format!("Bearer {secret}"))
            .send()
            .await
            .unwrap();
        assert_eq!(res_ok.status(), StatusCode::OK);
        assert_eq!(res_ok.text().await.unwrap(), "ok");

        ct.cancel();
    }

    #[test]
    fn parse_windows_netstat_matches_exact_listening_port() {
        let sample = "\
  Proto  Local Address          Foreign Address        State           PID
  TCP    0.0.0.0:39170          0.0.0.0:0              LISTENING       1111
  TCP    127.0.0.1:3917         127.0.0.1:51234        ESTABLISHED     2222
  TCP    127.0.0.1:3917         0.0.0.0:0              LISTENING       34567
  TCP    [::]:3917              [::]:0                 LISTENING       45678
";
        assert_eq!(parse_windows_netstat_pid(sample, 3917), Some(34567));
        assert_eq!(parse_windows_netstat_pid(sample, 39170), Some(1111));
        assert_eq!(parse_windows_netstat_pid(sample, 9999), None);
    }

    #[test]
    fn parse_macos_lsof_extracts_pid_and_command() {
        let sample = "p81234\ncnode\nf14\n";
        assert_eq!(
            parse_macos_lsof_owner(sample),
            Some((81234, Some("node".to_string())))
        );
        assert_eq!(parse_macos_lsof_owner(""), None);
    }

    #[test]
    fn format_port_in_use_error_distinguishes_ai_weekly_other_process_and_unknown() {
        let ai_owner = PortOwnerInfo {
            pid: 67020,
            name: "ai-weekly-reporter.exe".to_string(),
            path: Some(r"C:\Apps\ai-weekly-reporter.exe".to_string()),
        };
        let ai_msg = format_port_in_use_error(3917, Some(&ai_owner));
        assert!(ai_msg.contains("另一个 AI 周报"));
        assert!(ai_msg.contains(r"C:\Apps\ai-weekly-reporter.exe"));
        assert!(ai_msg.contains("67020"));
        assert!(ai_msg.contains("3917"));

        let node_owner = PortOwnerInfo {
            pid: 4242,
            name: "node.exe".to_string(),
            path: Some(r"C:\Program Files\nodejs\node.exe".to_string()),
        };
        let node_msg = format_port_in_use_error(3917, Some(&node_owner));
        assert!(node_msg.contains("node.exe"));
        assert!(node_msg.contains("4242"));
        assert!(node_msg.contains("3917"));

        let unknown_msg = format_port_in_use_error(3917, None);
        assert!(unknown_msg.contains("端口 3917 已被占用"));
    }

    #[test]
    fn find_port_owner_detects_current_process_listener() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let owner = find_port_owner(port).expect("应能查到当前测试进程监听的端口占用者");
        assert_eq!(owner.pid, std::process::id());
        assert!(!owner.name.is_empty());
        drop(listener);
    }
}
