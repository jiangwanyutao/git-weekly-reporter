// Learn more about Tauri commands at https://tauri.app/develop/calling-rust/
mod backup;
mod computer;
mod mcp;

use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::Manager;

#[derive(Default)]
struct ModelRequests(Arc<Mutex<HashMap<String, tauri::async_runtime::JoinHandle<()>>>>);

#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum ModelHttpEvent {
    Headers { status: u16, headers: HashMap<String, String> },
    Chunk { data: Vec<u8> },
    End,
    Error { message: String },
}

// 校验并构造 HTTP/HTTPS 代理（不输出原始地址，避免泄露代理凭据或查询参数）
fn parse_http_proxy(proxy_url: &str) -> Result<reqwest::Proxy, String> {
    let proxy = reqwest::Url::parse(proxy_url.trim()).map_err(|_| "代理地址无效".to_string())?;
    if !matches!(proxy.scheme(), "http" | "https")
        || proxy.host_str().is_none()
        || proxy.query().is_some()
        || proxy.fragment().is_some()
        || proxy.path() != "/"
    {
        return Err("代理地址必须是 HTTP/HTTPS 代理，不能包含路径、查询或片段".to_string());
    }
    reqwest::Proxy::all(proxy).map_err(|_| "代理地址无效".to_string())
}

fn build_http_client(
    proxy_url: Option<&str>,
    connect_timeout_secs: u64,
    total_timeout_secs: Option<u64>,
    no_redirect: bool,
) -> Result<reqwest::Client, String> {
    let mut builder = reqwest::Client::builder()
        .user_agent(concat!("AI-Weekly-Reporter/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(connect_timeout_secs));
    if no_redirect {
        builder = builder.redirect(reqwest::redirect::Policy::none());
    }
    if let Some(secs) = total_timeout_secs {
        builder = builder.timeout(Duration::from_secs(secs));
    }
    if let Some(raw) = proxy_url.filter(|value| !value.trim().is_empty()) {
        builder = builder.proxy(parse_http_proxy(raw)?);
    }
    builder
        .build()
        .map_err(|error| format!("初始化 HTTP 客户端失败: {}", error.without_url()))
}

fn model_request(url: &str, api_key: &str, body: &Value, headers: Option<HashMap<String, String>>, method: Option<&str>, proxy_url: Option<&str>) -> Result<reqwest::RequestBuilder, String> {
    let method = match method.unwrap_or("POST") {
        "GET" => reqwest::Method::GET,
        "POST" => reqwest::Method::POST,
        _ => return Err("模型请求仅支持 GET 或 POST".to_string()),
    };
    let url = reqwest::Url::parse(url).map_err(|_| "模型接口地址无效".to_string())?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
        return Err("模型接口地址必须使用 HTTP 或 HTTPS".to_string());
    }
    // 不跟随重定向，避免把模型密钥交给其他端点。
    let client = build_http_client(proxy_url, 30, None, true)
        .map_err(|error| error.replace("初始化 HTTP 客户端失败", "初始化模型 HTTP 客户端失败"))?;
    let mut request = client.request(method.clone(), url);
    if method == reqwest::Method::POST { request = request.json(body); }
    if let Some(headers) = headers {
        let mut parsed = reqwest::header::HeaderMap::new();
        for (name, value) in headers {
            let name = name.to_ascii_lowercase();
            if matches!(name.as_str(), "host" | "content-length" | "transfer-encoding" | "connection" |
                "cookie" | "set-cookie" | "origin" | "referer" | "accept-encoding" | "upgrade" |
                "te" | "trailer" | "expect") || name.starts_with("proxy-") || name.starts_with("sec-") {
                return Err("不能覆盖 HTTP 客户端管理的请求头".to_string());
            }
            let name = reqwest::header::HeaderName::from_bytes(name.as_bytes())
                .map_err(|_| "请求头名称无效".to_string())?;
            if parsed.contains_key(&name) { return Err("请求头名称重复".to_string()); }
            if !value.bytes().all(|b| b == b'\t' || (0x20..=0x7e).contains(&b)) {
                return Err("请求头必须使用单行 ASCII 值".to_string());
            }
            if name == reqwest::header::CONTENT_TYPE && !value.to_ascii_lowercase().split(';').next().unwrap_or("").trim().eq("application/json") {
                return Err("模型请求必须使用 application/json".to_string());
            }
            let value = reqwest::header::HeaderValue::from_str(&value)
                .map_err(|_| "请求头值无效".to_string())?;
            parsed.insert(name, value);
        }
        request = request.headers(parsed);
    } else {
        request = request.bearer_auth(api_key);
    }
    Ok(request)
}

fn model_network_error(error: reqwest::Error) -> String {
    if error.is_timeout() {
        "模型请求超时，请检查网络或代理设置后重试".to_string()
    } else if error.is_connect() {
        "无法连接模型服务，请检查接口地址、网络和代理设置".to_string()
    } else {
        format!("模型网络请求失败: {}", error.without_url())
    }
}

async fn stream_model_request(
    request: reqwest::RequestBuilder,
    on_event: &tauri::ipc::Channel<ModelHttpEvent>,
) -> Result<(), String> {
    let mut response = request.send().await
        .map_err(model_network_error)?;
    on_event.send(ModelHttpEvent::Headers {
        status: response.status().as_u16(),
        headers: response.headers().iter().filter_map(|(name, value)| {
            value.to_str().ok().map(|value| (name.to_string(), value.to_string()))
        }).collect(),
    }).map_err(|_| "模型响应通道已关闭".to_string())?;
    while let Some(chunk) = response.chunk().await
        .map_err(model_network_error)? {
        on_event.send(ModelHttpEvent::Chunk { data: chunk.to_vec() })
            .map_err(|_| "模型响应通道已关闭".to_string())?;
    }
    on_event.send(ModelHttpEvent::End).map_err(|_| "模型响应通道已关闭".to_string())
}

#[tauri::command]
fn start_model_request(
    request_id: String,
    url: String,
    api_key: String,
    body: Value,
    headers: Option<HashMap<String, String>>,
    method: Option<String>,
    proxy_url: Option<String>,
    on_event: tauri::ipc::Channel<ModelHttpEvent>,
    state: tauri::State<'_, ModelRequests>,
) -> Result<(), String> {
    let request = model_request(&url, &api_key, &body, headers, method.as_deref(), proxy_url.as_deref())?;
    let requests = state.0.clone();
    let mut active = state.0.lock().map_err(|_| "模型请求状态不可用".to_string())?;
    if active.contains_key(&request_id) {
        return Err("模型请求标识重复".to_string());
    }
    let task_id = request_id.clone();
    // 持锁到句柄登记完成，避免快速响应先清理、后登记造成泄漏。
    let handle = tauri::async_runtime::spawn(async move {
        if let Err(message) = stream_model_request(request, &on_event).await {
            let _ = on_event.send(ModelHttpEvent::Error { message });
        }
        if let Ok(mut active) = requests.lock() {
            active.remove(&task_id);
        }
    });
    active.insert(request_id, handle);
    Ok(())
}

#[tauri::command]
fn cancel_model_request(request_id: String, state: tauri::State<'_, ModelRequests>) -> Result<(), String> {
    if let Some(handle) = state.0.lock().map_err(|_| "模型请求状态不可用".to_string())?.remove(&request_id) {
        handle.abort();
    }
    Ok(())
}

#[cfg(test)]
mod model_http_tests {
    use super::*;
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::TcpListener;

    // 手动诊断：配置只从进程环境读取，绝不输出凭据、正文或原始服务端错误。
    #[test]
    #[ignore]
    fn live_model_network_diagnostic() {
        let config: Value = match std::env::var("APP_MODEL_DIAGNOSTIC_JSON") {
            Ok(raw) => match serde_json::from_str(&raw) {
                Ok(value) => value,
                Err(_) => { println!("error=config"); return; }
            },
            Err(_) => return,
        };
        let Some(url) = config["url"].as_str() else { println!("error=config"); return; };
        let key = config["apiKey"].as_str().unwrap_or("");
        let body = match config["model"].as_str() {
            Some(model) => json!({"model":model,"messages":[{"role":"user","content":"Reply with exactly OK"}],"stream":false,"max_tokens":64,"temperature":1.0}),
            None => json!({}),
        };
        for proxy in [None, config["proxyUrl"].as_str()] {
            let events = Arc::new(Mutex::new(Vec::<Value>::new()));
            let captured = events.clone();
            let channel = tauri::ipc::Channel::new(move |event| {
                captured.lock().unwrap().push(event.deserialize().unwrap());
                Ok(())
            });
            let headers = HashMap::from([
                ("authorization".to_string(), format!("Bearer {key}")),
                ("x-opencode-session".to_string(), "weekly-network-diagnostic".to_string()),
            ]);
            let result = match model_request(url, key, &body, Some(headers), Some("POST"), proxy) {
                Ok(request) => tauri::async_runtime::block_on(stream_model_request(request.timeout(Duration::from_secs(30)), &channel)),
                Err(_) => Err("configuration".to_string()),
            };
            let events = events.lock().unwrap();
            let status = events.iter().find(|event| event["type"] == "headers").and_then(|event| event["status"].as_u64());
            let bytes: Vec<u8> = events.iter().filter(|event| event["type"] == "chunk")
                .flat_map(|event| serde_json::from_value::<Vec<u8>>(event["data"].clone()).unwrap()).collect();
            let mut has_content = false;
            let mut finish = "none";
            if let Ok(value) = serde_json::from_slice::<Value>(&bytes) {
                has_content = value["choices"][0]["message"]["content"].as_str().is_some_and(|text| !text.is_empty());
                if let Some(reason) = value["choices"][0]["finish_reason"].as_str() {
                    finish = match reason { "stop" => "stop", "length" => "length", "content_filter" => "content_filter", _ => "other" };
                }
            }
            for line in String::from_utf8_lossy(&bytes).lines() {
                if let Some(raw) = line.strip_prefix("data:") {
                    if let Ok(value) = serde_json::from_str::<Value>(raw.trim()) {
                        has_content |= value["choices"][0]["delta"]["content"].as_str().is_some_and(|text| !text.is_empty());
                        if let Some(reason) = value["choices"][0]["finish_reason"].as_str() {
                            finish = match reason { "stop" => "stop", "length" => "length", "content_filter" => "content_filter", _ => "other" };
                        }
                    }
                }
            }
            let category = match result { Ok(()) => "none", Err(ref error) if error.contains("超时") => "timeout", Err(ref error) if error.contains("无法连接") => "connect", Err(_) => "network_or_config" };
            println!("explicit_proxy={} status={status:?} hasContent={has_content} finishReason={finish} error={category}", proxy.is_some());
        }
    }

    #[test]
    fn rejects_invalid_proxy_addresses() {
        for proxy in ["socks5://localhost:7897", "file:///secret", "invalid", "http://proxy.test/path", "http://proxy.test?key=secret"] {
            let error = model_request("https://example.test", "", &json!({}), None, None, Some(proxy)).err().unwrap();
            assert!(error.contains("代理"));
            assert!(!error.contains("secret"));
        }
    }

    #[test]
    fn explicit_proxy_carries_get_and_post_with_headers_and_body() {
        for method in ["GET", "POST"] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let proxy = format!("http://{}", listener.local_addr().unwrap());
            let server = std::thread::spawn(move || {
                let (mut socket, _) = listener.accept().unwrap();
                socket.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
                let mut reader = BufReader::new(&mut socket);
                let mut first = String::new();
                reader.read_line(&mut first).unwrap();
                assert_eq!(first, format!("{method} http://provider.invalid/v1/models HTTP/1.1\r\n"));
                let mut headers = String::new();
                let mut length = 0;
                loop {
                    let mut line = String::new();
                    assert!(reader.read_line(&mut line).unwrap() > 0);
                    if line == "\r\n" { break; }
                    if let Some(value) = line.to_lowercase().strip_prefix("content-length:") { length = value.trim().parse().unwrap(); }
                    headers.push_str(&line.to_lowercase());
                }
                assert!(headers.contains("x-api-key: proxy-test-key\r\n"));
                assert!(!headers.contains("authorization:"));
                let mut body = vec![0; length];
                reader.read_exact(&mut body).unwrap();
                if method == "POST" { assert_eq!(serde_json::from_slice::<Value>(&body).unwrap(), json!({"model":"test"})); }
                else { assert!(body.is_empty()); }
                write!(socket, "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nOK").unwrap();
            });
            let headers = HashMap::from([("x-api-key".to_string(), "proxy-test-key".to_string())]);
            let request = model_request("http://provider.invalid/v1/models", "", &json!({"model":"test"}), Some(headers), Some(method), Some(&proxy)).unwrap();
            let response = tauri::async_runtime::block_on(async { request.timeout(Duration::from_secs(5)).send().await.unwrap().text().await.unwrap() });
            assert_eq!(response, "OK");
            server.join().unwrap();
        }
    }

    #[test]
    fn rejects_unsupported_model_methods() {
        for method in ["DELETE", "PATCH", "get", "", "POST\r\n"] {
            assert!(model_request("https://example.test", "test", &json!({}), None, Some(method), None).is_err());
        }
        let request = model_request("https://example.test", "test", &json!({}), None, None, None).unwrap().build().unwrap();
        assert_eq!(request.method(), reqwest::Method::POST);
    }

    #[test]
    fn get_model_request_sends_headers_without_body() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/models", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            socket.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
            let mut reader = BufReader::new(&mut socket);
            let mut request_headers = String::new();
            loop {
                let mut line = String::new();
                assert!(reader.read_line(&mut line).unwrap() > 0);
                if line == "\r\n" { break; }
                request_headers.push_str(&line);
            }
            let headers = request_headers.to_lowercase();
            assert!(request_headers.starts_with("GET /models HTTP/1.1\r\n"));
            assert!(headers.contains("x-api-key: discovery-key\r\n"));
            assert!(!headers.contains("authorization:"));
            assert!(!headers.contains("content-length:"));
            assert!(!headers.contains("transfer-encoding:"));
            assert!(reader.buffer().is_empty());
            write!(socket, "HTTP/1.1 200 OK\r\nContent-Length: 11\r\nConnection: close\r\n\r\n{{\"data\":[]}}").unwrap();
        });
        let headers = HashMap::from([("x-api-key".to_string(), "discovery-key".to_string())]);
        let request = model_request(&url, "unused", &json!({"ignored":true}), Some(headers), Some("GET"), None).unwrap();
        let built = request.build().unwrap();
        assert!(built.body().is_none());
        let response = tauri::async_runtime::block_on(async {
            reqwest::Client::new().execute(built).await.unwrap().text().await.unwrap()
        });
        assert_eq!(response, "{\"data\":[]}");
        server.join().unwrap();
    }

    #[test]
    fn rejects_non_http_model_endpoints() {
        for url in ["file:///secret", "ftp://example.com", "not a url"] {
            assert!(model_request(url, "test", &json!({}), None, None, None).is_err());
        }
    }

    #[test]
    fn custom_headers_replace_bearer_and_validate_at_native_boundary() {
        let headers = HashMap::from([
            ("X-Api-Key".to_string(), "test-key".to_string()),
            ("x-opencode-session".to_string(), "report-id".to_string()),
        ]);
        let request = model_request("https://example.test/v1/messages", "unused", &json!({}), Some(headers), None, None).unwrap().build().unwrap();
        assert_eq!(request.headers()["x-api-key"], "test-key");
        assert_eq!(request.headers()["x-opencode-session"], "report-id");
        assert!(!request.headers().contains_key("authorization"));
        let no_auth = model_request("https://example.test", "unused", &json!({}), Some(HashMap::new()), None, None).unwrap().build().unwrap();
        assert!(!no_auth.headers().contains_key("authorization"));
        for (name, value) in [("Host", "evil"), ("X-Token", "secret\r\nHost: evil"), ("Content-Type", "text/plain")] {
            let headers = HashMap::from([(name.to_string(), value.to_string())]);
            assert!(model_request("https://example.test", "test", &json!({}), Some(headers), None, None).is_err());
        }
        let duplicate = HashMap::from([("X-Token".to_string(), "a".to_string()), ("x-token".to_string(), "b".to_string())]);
        assert!(model_request("https://example.test", "test", &json!({}), Some(duplicate), None, None).is_err());
    }

    #[test]
    fn aborting_request_closes_the_active_stream() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/chat/completions", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            socket.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
            let mut reader = BufReader::new(&mut socket);
            let mut length = 0;
            loop {
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                if line == "\r\n" { break; }
                if let Some(value) = line.to_lowercase().strip_prefix("content-length:") {
                    length = value.trim().parse().unwrap();
                }
            }
            reader.read_exact(&mut vec![0; length]).unwrap();
            write!(socket, "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n1\r\nx\r\n").unwrap();
            assert_eq!(socket.read(&mut [0; 1]).unwrap(), 0);
        });
        let (sent, received) = std::sync::mpsc::channel();
        let channel = tauri::ipc::Channel::new(move |event| {
            let value: Value = event.deserialize().unwrap();
            if value["type"] == "chunk" { sent.send(()).unwrap(); }
            Ok(())
        });
        let request = model_request(&url, "test", &json!({}), None, None, None).unwrap();
        let handle = tauri::async_runtime::spawn(async move {
            stream_model_request(request, &channel).await
        });
        received.recv_timeout(Duration::from_secs(5)).unwrap();
        handle.abort();
        assert!(tauri::async_runtime::block_on(handle).is_err());
        server.join().unwrap();
    }

    #[test]
    fn preserves_http_errors_and_stream_bytes_without_following_redirects() {
        for (status, extra_headers, body) in [
            (200, "Content-Type: text/event-stream\r\n", "data: 中文\n\n"),
            (401, "Content-Type: application/json\r\n", "{\"error\":\"invalid key\"}"),
            (307, "Location: http://127.0.0.1:1/private\r\n", "redirect"),
        ] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let url = format!("http://{}/chat/completions", listener.local_addr().unwrap());
            let server = std::thread::spawn(move || {
                let (mut socket, _) = listener.accept().unwrap();
                socket.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
                let mut reader = BufReader::new(&mut socket);
                let mut request_headers = String::new();
                let mut length = 0;
                loop {
                    let mut line = String::new();
                    reader.read_line(&mut line).unwrap();
                    if line == "\r\n" { break; }
                    if let Some(value) = line.to_lowercase().strip_prefix("content-length:") {
                        length = value.trim().parse().unwrap();
                    }
                    request_headers.push_str(&line);
                }
                let mut request_body = vec![0; length];
                reader.read_exact(&mut request_body).unwrap();
                assert!(request_headers.to_lowercase().contains("authorization: bearer test"));
                assert_eq!(serde_json::from_slice::<Value>(&request_body).unwrap(), json!({"model":"test"}));
                write!(socket, "HTTP/1.1 {} Test\r\n{}Content-Length: {}\r\nConnection: close\r\n\r\n{}", status, extra_headers, body.len(), body).unwrap();
            });
            let events = Arc::new(Mutex::new(Vec::<Value>::new()));
            let received = events.clone();
            let channel = tauri::ipc::Channel::new(move |event| {
                received.lock().unwrap().push(event.deserialize().unwrap());
                Ok(())
            });
            tauri::async_runtime::block_on(stream_model_request(
                model_request(&url, "test", &json!({"model":"test"}), None, None, None).unwrap(), &channel,
            )).unwrap();
            server.join().unwrap();
            let events = events.lock().unwrap();
            assert_eq!(events[0]["type"], "headers");
            assert_eq!(events[0]["status"], status);
            let bytes: Vec<u8> = events.iter().filter(|event| event["type"] == "chunk")
                .flat_map(|event| serde_json::from_value::<Vec<u8>>(event["data"].clone()).unwrap()).collect();
            assert_eq!(bytes, body.as_bytes());
            assert_eq!(events.last().unwrap()["type"], "end");
        }
    }
}

#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}! You've been greeted from Rust!", name)
}

#[derive(Serialize)]
struct NotionSyncResult {
    id: String,
    url: Option<String>,
}

// Notion API 单次请求最多允许 100 个 children 块。
const NOTION_MAX_CHILDREN_PER_REQUEST: usize = 100;

// 向 Notion 发送一次请求（POST 创建页面 / PATCH 追加块），解析并校验响应。
async fn send_notion_request(
    client: &reqwest::Client,
    use_patch: bool,
    endpoint: &str,
    token: &str,
    payload: &Value,
) -> Result<Value, String> {
    let request_builder = if use_patch {
        // Notion 追加块接口必须使用 PATCH
        client.patch(endpoint)
    } else {
        client.post(endpoint)
    };

    let response = request_builder
        .header("Authorization", format!("Bearer {}", token))
        .header("Content-Type", "application/json")
        .header("Notion-Version", "2022-06-28")
        .json(payload)
        .send()
        .await
        .map_err(|error| {
            format!(
                "Notion 请求失败: {}。端点: {}。请检查网络或代理设置（Notion 在部分网络环境可能不可直连）",
                error, endpoint,
            )
        })?;

    let status = response.status();
    let body: Value = response
        .json()
        .await
        .unwrap_or_else(|_| json!({ "message": "无法解析 Notion 响应" }));

    if !status.is_success() {
        let message = body
            .get("message")
            .and_then(Value::as_str)
            .unwrap_or("未知错误");
        return Err(format!("Notion 同步失败: {}", message));
    }

    Ok(body)
}

#[tauri::command]
async fn create_notion_page(
    token: String,
    parent_page_id: String,
    title: String,
    sync_mode: String,
    children: Value,
    proxy_url: Option<String>,
) -> Result<NotionSyncResult, String> {
    let children_blocks = match children {
        Value::Array(items) => items,
        _ => {
            return Err("Notion 同步失败: children 参数格式无效".to_string());
        }
    };

    let mode = sync_mode.trim().to_lowercase();
    let is_subpage_mode = mode == "subpage";

    let client = build_http_client(proxy_url.as_deref(), 30, None, false)
        .map_err(|error| error.replace("初始化 HTTP 客户端失败", "初始化 Notion HTTP 客户端失败"))?;

    // 按每 100 个块分批，避免超过 Notion 单次请求的 children 上限。
    let mut chunks = children_blocks.chunks(NOTION_MAX_CHILDREN_PER_REQUEST);

    if is_subpage_mode {
        // 首个请求创建子页面，携带第一批块（可能为空）。
        let first_chunk: Vec<Value> = chunks.next().map(|c| c.to_vec()).unwrap_or_default();
        let create_payload = json!({
            "parent": {
                "type": "page_id",
                "page_id": parent_page_id,
            },
            "properties": {
                "title": {
                    "title": [
                        {
                            "type": "text",
                            "text": { "content": title }
                        }
                    ]
                }
            },
            "children": first_chunk
        });

        let body = send_notion_request(
            &client,
            false,
            "https://api.notion.com/v1/pages",
            &token,
            &create_payload,
        )
        .await?;

        let new_page_id = body
            .get("id")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let url = body.get("url").and_then(Value::as_str).map(str::to_string);

        // 剩余批次追加到刚创建的子页面。
        if !new_page_id.is_empty() {
            let append_endpoint =
                format!("https://api.notion.com/v1/blocks/{}/children", new_page_id);
            for chunk in chunks {
                let append_payload = json!({ "children": chunk.to_vec() });
                send_notion_request(&client, true, &append_endpoint, &token, &append_payload)
                    .await?;
            }
        }

        return Ok(NotionSyncResult {
            id: new_page_id,
            url,
        });
    }

    // 追加模式：逐批 PATCH 到目标父页面。
    let append_endpoint = format!("https://api.notion.com/v1/blocks/{}/children", parent_page_id);
    for chunk in chunks {
        let append_payload = json!({ "children": chunk.to_vec() });
        send_notion_request(&client, true, &append_endpoint, &token, &append_payload).await?;
    }

    let normalized_id = parent_page_id.replace('-', "");
    Ok(NotionSyncResult {
        id: parent_page_id,
        url: Some(format!("https://www.notion.so/{}", normalized_id)),
    })
}

#[derive(Serialize)]
struct NotionVerifyResult {
    id: String,
    title: String,
}

#[derive(Serialize)]
struct ProxyTestResult {
    status: u16,
    latency_ms: u64,
}

fn extract_notion_page_title(body: &Value) -> String {
    if let Some(props) = body.get("properties").and_then(Value::as_object) {
        for prop in props.values() {
            if prop.get("type").and_then(Value::as_str) == Some("title") {
                if let Some(items) = prop.get("title").and_then(Value::as_array) {
                    let title: String = items
                        .iter()
                        .filter_map(|item| item.get("plain_text").and_then(Value::as_str))
                        .collect();
                    let trimmed = title.trim();
                    if !trimmed.is_empty() {
                        return trimmed.to_string();
                    }
                }
            }
        }
    }
    "未命名页面".to_string()
}

async fn verify_notion_page_inner(
    endpoint: &str,
    token: &str,
    proxy_url: Option<&str>,
) -> Result<NotionVerifyResult, String> {
    let client = build_http_client(proxy_url, 15, Some(20), false)
        .map_err(|error| error.replace("初始化 HTTP 客户端失败", "初始化 Notion HTTP 客户端失败"))?;

    let response = client
        .get(endpoint)
        .header("Authorization", format!("Bearer {}", token.trim()))
        .header("Notion-Version", "2022-06-28")
        .send()
        .await
        .map_err(|error| {
            if error.is_timeout() {
                "连接 Notion 超时，请检查网络或代理设置".to_string()
            } else if error.is_connect() {
                "无法连接 Notion，请检查网络或代理设置（部分网络环境需要开启代理）".to_string()
            } else {
                format!("Notion 请求失败: {}", error.without_url())
            }
        })?;

    let status = response.status();
    let body: Value = response
        .json()
        .await
        .unwrap_or_else(|_| json!({ "message": "无法解析 Notion 响应" }));

    if !status.is_success() {
        let server_msg = body.get("message").and_then(Value::as_str).unwrap_or("");
        return Err(match status.as_u16() {
            401 => "401：Token 无效或已过期，请确认复制的是内部集成的 Integration Token".to_string(),
            403 => "403：没有访问权限，请确认该集成具备目标页面的读取与写入权限".to_string(),
            404 => "404：找不到目标页面，请确认页面 ID 正确，并已在 Notion 页面的「Connections / 关联」中添加该集成".to_string(),
            code if !server_msg.is_empty() => format!("{}：{}", code, server_msg),
            code => format!("Notion 验证失败（HTTP {}）", code),
        });
    }

    let id = body
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let title = extract_notion_page_title(&body);
    Ok(NotionVerifyResult { id, title })
}

#[tauri::command]
async fn verify_notion_page(
    token: String,
    page_id: String,
    proxy_url: Option<String>,
) -> Result<NotionVerifyResult, String> {
    let endpoint = format!("https://api.notion.com/v1/pages/{}", page_id.trim());
    verify_notion_page_inner(&endpoint, &token, proxy_url.as_deref()).await
}

async fn test_proxy_inner(target_url: &str, proxy_url: &str) -> Result<ProxyTestResult, String> {
    if proxy_url.trim().is_empty() {
        return Err("请先填写代理地址".to_string());
    }
    let client = build_http_client(Some(proxy_url), 10, Some(15), false)?;
    let started = Instant::now();
    let response = client
        .get(target_url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|error| {
            if error.is_timeout() {
                "通过代理连接超时（15 秒内未响应），请检查代理节点是否可用".to_string()
            } else if error.is_connect() {
                "无法连接到代理服务器（连接被拒绝或不可达），请确认代理软件已启动且端口与设置一致".to_string()
            } else {
                format!("通过代理请求失败: {}", error.without_url())
            }
        })?;

    let status = response.status().as_u16();
    let latency_ms = started.elapsed().as_millis() as u64;
    if status == 407 {
        return Err("代理需要身份认证（HTTP 407）".to_string());
    }
    if matches!(status, 502 | 503 | 504) {
        return Err(format!("代理转发失败（HTTP {}），请检查代理节点是否可用", status));
    }

    Ok(ProxyTestResult { status, latency_ms })
}

#[tauri::command]
async fn test_proxy(proxy_url: String) -> Result<ProxyTestResult, String> {
    test_proxy_inner("https://api.github.com", &proxy_url).await
}

fn is_git_repo(dir: &Path) -> bool {
    // 普通仓库的 .git 是目录；子模块、worktree 的 .git 是文件，两种都算
    dir.join(".git").exists()
}

// 找出可导入的 Git 仓库：所选文件夹本身是仓库就只返回它；
// 否则只看下一层子文件夹，跳过隐藏目录和 node_modules。结果按路径排序。
fn find_git_repos(root: &Path) -> std::io::Result<Vec<PathBuf>> {
    if is_git_repo(root) {
        return Ok(vec![root.to_path_buf()]);
    }
    let mut repos: Vec<PathBuf> = std::fs::read_dir(root)?
        .filter_map(|entry| entry.ok())
        .filter(|entry| entry.file_type().map(|t| t.is_dir()).unwrap_or(false))
        .filter(|entry| {
            let name = entry.file_name();
            let name = name.to_string_lossy();
            !name.starts_with('.') && name != "node_modules"
        })
        .map(|entry| entry.path())
        .filter(|path| is_git_repo(path))
        .collect();
    repos.sort();
    Ok(repos)
}

#[tauri::command]
fn scan_git_repos(path: String) -> Result<Vec<String>, String> {
    let repos = find_git_repos(Path::new(&path)).map_err(|error| format!("读取文件夹失败: {}", error))?;
    Ok(repos.into_iter().map(|p| p.to_string_lossy().into_owned()).collect())
}

#[cfg(test)]
mod scan_tests {
    use super::find_git_repos;
    use std::fs;
    use std::path::{Path, PathBuf};

    // 每个用例一个独立临时目录，结束后删除
    fn temp_root(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("gwr-scan-{}-{}", name, std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn make_repo(dir: &Path) {
        fs::create_dir_all(dir.join(".git")).unwrap();
    }

    #[test]
    fn selected_folder_is_repo_returns_only_itself() {
        let root = temp_root("self");
        make_repo(&root);
        make_repo(&root.join("nested"));
        assert_eq!(find_git_repos(&root).unwrap(), vec![root.clone()]);
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn finds_repos_one_level_down_sorted_skipping_hidden_and_node_modules() {
        let root = temp_root("children");
        make_repo(&root.join("b-app"));
        make_repo(&root.join("a-api"));
        fs::create_dir_all(root.join("docs")).unwrap();
        make_repo(&root.join(".cache"));
        make_repo(&root.join("node_modules"));
        make_repo(&root.join("docs").join("deep-repo"));
        // 子模块或 worktree 的 .git 是文件而不是目录，也算仓库
        fs::create_dir_all(root.join("c-worktree")).unwrap();
        fs::write(root.join("c-worktree").join(".git"), "gitdir: ../elsewhere").unwrap();

        assert_eq!(
            find_git_repos(&root).unwrap(),
            vec![root.join("a-api"), root.join("b-app"), root.join("c-worktree")]
        );
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn folder_without_repos_returns_empty() {
        let root = temp_root("empty");
        fs::create_dir_all(root.join("notes")).unwrap();
        assert!(find_git_repos(&root).unwrap().is_empty());
        fs::remove_dir_all(&root).unwrap();
    }
}

#[cfg(test)]
mod settings_network_tests {
    use super::*;
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;

    fn serve_once(status_line: &'static str, body: &'static str) -> (String, std::thread::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let handle = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            socket.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
            let mut reader = BufReader::new(&mut socket);
            let mut req = String::new();
            loop {
                let mut line = String::new();
                if reader.read_line(&mut line).unwrap() == 0 || line == "\r\n" {
                    break;
                }
                req.push_str(&line);
            }
            write!(
                socket,
                "HTTP/1.1 {status_line}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            )
            .unwrap();
            req
        });
        (format!("http://{addr}"), handle)
    }

    #[test]
    fn verify_notion_page_extracts_title_and_sends_headers() {
        let (base, server) = serve_once(
            "200 OK",
            r#"{"id":"1f2a3b4c-5d6e-7f80-91a2-b3c4d5e6f708","properties":{"title":{"type":"title","title":[{"plain_text":"周报归档"}]}}}"#,
        );
        let result = tauri::async_runtime::block_on(verify_notion_page_inner(
            &format!("{base}/v1/pages/1f2a3b4c-5d6e-7f80-91a2-b3c4d5e6f708"),
            "ntn_test_token",
            None,
        ))
        .unwrap();
        let raw_req = server.join().unwrap().to_lowercase();
        assert!(raw_req.contains("authorization: bearer ntn_test_token\r\n"));
        assert!(raw_req.contains("notion-version: 2022-06-28\r\n"));
        assert_eq!(result.id, "1f2a3b4c-5d6e-7f80-91a2-b3c4d5e6f708");
        assert_eq!(result.title, "周报归档");
    }

    #[test]
    fn verify_notion_page_returns_actionable_errors_for_401_and_404() {
        let (base401, s401) = serve_once("401 Unauthorized", r#"{"message":"API token is invalid."}"#);
        let err401 = tauri::async_runtime::block_on(verify_notion_page_inner(&base401, "bad", None))
            .err()
            .unwrap();
        s401.join().unwrap();
        assert!(err401.contains("401"));

        let (base404, s404) = serve_once("404 Not Found", r#"{"message":"Could not find page"}"#);
        let err404 = tauri::async_runtime::block_on(verify_notion_page_inner(&base404, "ntn_ok", None))
            .err()
            .unwrap();
        s404.join().unwrap();
        assert!(err404.contains("404"));
    }

    #[test]
    fn verify_notion_page_rejects_socks_proxy() {
        let err = tauri::async_runtime::block_on(verify_notion_page_inner(
            "https://api.notion.com/v1/pages/123",
            "ntn_ok",
            Some("socks5://127.0.0.1:7897"),
        ))
        .err()
        .unwrap();
        assert!(err.contains("代理"));
    }

    #[test]
    fn test_proxy_succeeds_through_http_proxy_and_reports_status() {
        let (proxy_url, server) = serve_once("200 OK", r#"{"current_user_url":"https://api.github.com/user"}"#);
        let res = tauri::async_runtime::block_on(test_proxy_inner(
            "http://api.github.invalid/",
            &proxy_url,
        ))
        .unwrap();
        let req = server.join().unwrap();
        assert!(req.starts_with("GET http://api.github.invalid/ HTTP/1.1\r\n"));
        assert_eq!(res.status, 200);
    }

    #[test]
    fn test_proxy_rejects_socks_and_reports_refused_port() {
        let err_socks = tauri::async_runtime::block_on(test_proxy_inner(
            "https://api.github.com",
            "socks5://127.0.0.1:7897",
        ))
        .err()
        .unwrap();
        assert!(err_socks.contains("代理"));

        // 绑定后立即释放一个未监听端口，模拟代理软件未启动的连接拒绝
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let closed_port = listener.local_addr().unwrap().port();
        drop(listener);
        let err_refused = tauri::async_runtime::block_on(test_proxy_inner(
            "https://api.github.com",
            &format!("http://127.0.0.1:{closed_port}"),
        ))
        .err()
        .unwrap();
        assert!(err_refused.contains("无法连接到代理") || err_refused.contains("代理"));
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(ModelRequests::default())
        .manage(mcp::McpState::default())
        .manage(computer::ComputerState::default())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            if let Some(window) = app.get_webview_window("main") {
                if let Some(icon) = app.default_window_icon().cloned() {
                    let _ = window.set_icon(icon);
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            greet,
            create_notion_page,
            verify_notion_page,
            test_proxy,
            scan_git_repos,
            start_model_request,
            cancel_model_request,
            mcp::mcp_start,
            mcp::mcp_stop,
            mcp::mcp_status,
            mcp::mcp_lan_ip,
            mcp::mcp_tool_result,
            backup::backup_get_dir,
            backup::backup_write,
            backup::backup_list,
            backup::backup_read,
            backup::backup_delete,
            backup::backup_read_external,
            backup::backup_write_external,
            backup::backup_open_dir,
            computer::computer_list_windows,
            computer::computer_find_dingtalk,
            computer::computer_capture_window,
            computer::computer_observe_window,
            computer::computer_get_uia_tree,
            computer::computer_click_element,
            computer::computer_click_point,
            computer::computer_paste_text,
            computer::computer_press_key,
            computer::computer_type_text,
            computer::computer_scroll,
            computer::computer_drag,
            computer::computer_batch_click,
            computer::computer_batch_click_points,
            computer::computer_batch_fill_rows,
            computer::computer_update_hud,
            computer::computer_hide_hud,
            computer::computer_warmup,
            computer::computer_reset_session
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
