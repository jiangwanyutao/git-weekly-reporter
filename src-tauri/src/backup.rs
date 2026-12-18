use serde::Serialize;
use serde_json::Value;
use std::fs;
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::Manager;
use tauri_plugin_opener::OpenerExt;

/// 备份目录内所有读写/删除操作共用同一把锁，避免并发写或清理产生竞态。
static BACKUP_DIR_LOCK: Mutex<()> = Mutex::new(());

const BACKUP_TEMP_PREFIX: &str = ".gwr-backup-";
const ORPHAN_TEMP_MIN_AGE: Duration = Duration::from_secs(24 * 3600);
/// 外部导入备份文件上限（64 MB），防止损坏或异常超大文件耗尽内存。
const MAX_IMPORT_BYTES: u64 = 64 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupFileMeta {
    pub filename: String,
    pub size_bytes: u64,
    pub modified_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupListEntry {
    pub filename: String,
    pub size_bytes: u64,
    pub modified_at: String,
    pub created_at: Option<String>,
    pub kind: Option<String>,
    pub app_version: Option<String>,
    pub schema_version: Option<u64>,
    pub report_count: usize,
    pub conversation_count: usize,
    pub corrupted: bool,
    pub error: Option<String>,
}

/// 校验备份文件名：必须是单段普通 `.json` 文件名，禁止路径分隔符、穿越段、隐藏前缀、NUL 与 Windows 冒号。
pub(crate) fn validate_backup_filename(filename: &str) -> Result<(), String> {
    if filename.is_empty()
        || filename.len() > 160
        || filename.starts_with('.')
        || filename.contains("..")
        || filename.contains('/')
        || filename.contains('\\')
        || filename.contains('\0')
        || (cfg!(windows) && filename.contains(':'))
        || !filename.ends_with(".json")
        || filename == ".json"
    {
        return Err("无效的备份文件名（不允许包含路径或非法字符）".to_string());
    }

    let mut components = Path::new(filename).components();
    let is_single_normal = matches!(
        (components.next(), components.next()),
        (Some(Component::Normal(part)), None) if part == filename
    );
    if !is_single_normal {
        return Err("无效的备份文件名（不允许包含路径或非法字符）".to_string());
    }
    Ok(())
}

fn format_system_time_iso(time: SystemTime) -> String {
    let millis = time
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    format_unix_millis_iso(millis as u64)
}

/// 将 Unix 毫秒时间戳格式化为 UTC ISO-8601 字符串，无需额外引入日期依赖。
fn format_unix_millis_iso(millis: u64) -> String {
    let total_secs = millis / 1000;
    let ms = millis % 1000;
    let days = (total_secs / 86_400) as i64;
    let secs_of_day = total_secs % 86_400;
    let hour = secs_of_day / 3600;
    let min = (secs_of_day % 3600) / 60;
    let sec = secs_of_day % 60;

    // Howard Hinnant civil_from_days 算法
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };

    format!("{year:04}-{m:02}-{d:02}T{hour:02}:{min:02}:{sec:02}.{ms:03}Z")
}

#[cfg(unix)]
fn restrict_file_permissions(path: &Path) -> Result<(), String> {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(path, fs::Permissions::from_mode(0o600))
        .map_err(|e| format!("设置备份文件权限失败: {e}"))
}

#[cfg(not(unix))]
fn restrict_file_permissions(_path: &Path) -> Result<(), String> {
    Ok(())
}

#[cfg(unix)]
fn restrict_dir_permissions(path: &Path) -> Result<(), String> {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(path, fs::Permissions::from_mode(0o700))
        .map_err(|e| format!("设置备份目录权限失败: {e}"))
}

#[cfg(not(unix))]
fn restrict_dir_permissions(_path: &Path) -> Result<(), String> {
    Ok(())
}

fn ensure_backup_dir_exists(dir: &Path) -> Result<(), String> {
    if !dir.exists() {
        fs::create_dir_all(dir)
            .map_err(|e| format!("创建备份目录失败 ({}): {e}", dir.display()))?;
        restrict_dir_permissions(dir)?;
    }
    Ok(())
}

fn resolve_backup_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("获取应用数据目录失败: {e}"))?;
    Ok(app_data.join("backups"))
}

/// 在目标目录内以「先写临时文件、再原子改名」方式写入内容。
fn write_file_atomic(target_path: &Path, content: &[u8]) -> Result<(), String> {
    let parent = target_path
        .parent()
        .ok_or_else(|| "无法确定目标文件的父目录".to_string())?;
    fs::create_dir_all(parent)
        .map_err(|e| format!("创建目录失败 ({}): {e}", parent.display()))?;

    let temp_name = format!("{BACKUP_TEMP_PREFIX}{}.tmp", uuid::Uuid::new_v4());
    let temp_path = parent.join(temp_name);

    let write_res = (|| -> Result<(), String> {
        let mut file = fs::File::create(&temp_path)
            .map_err(|e| format!("创建临时文件失败 ({}): {e}", temp_path.display()))?;
        restrict_file_permissions(&temp_path)?;
        file.write_all(content)
            .map_err(|e| format!("写入临时文件失败 ({}): {e}", temp_path.display()))?;
        file.sync_all()
            .map_err(|e| format!("落盘临时文件失败 ({}): {e}", temp_path.display()))?;
        Ok(())
    })();

    if let Err(err) = write_res {
        let _ = fs::remove_file(&temp_path);
        return Err(err);
    }

    if let Err(err) = fs::rename(&temp_path, target_path) {
        let _ = fs::remove_file(&temp_path);
        return Err(format!("替换目标文件失败 ({}): {err}", target_path.display()));
    }
    Ok(())
}

/// 在备份目录内寻找不冲突的最终文件名（重名时追加 _1、_2...），再原子写入。
pub(crate) fn write_backup_in_dir(
    dir: &Path,
    requested_filename: &str,
    content: &str,
) -> Result<BackupFileMeta, String> {
    validate_backup_filename(requested_filename)?;
    ensure_backup_dir_exists(dir)?;

    let stem = requested_filename
        .strip_suffix(".json")
        .ok_or_else(|| "备份文件名必须以 .json 结尾".to_string())?;

    let mut suffix = 0usize;
    let (final_name, final_path) = loop {
        let candidate = if suffix == 0 {
            requested_filename.to_string()
        } else {
            format!("{stem}_{suffix}.json")
        };
        validate_backup_filename(&candidate)?;
        let path = dir.join(&candidate);
        if !path.exists() {
            break (candidate, path);
        }
        suffix += 1;
        if suffix > 1000 {
            return Err("无法生成唯一的备份文件名".to_string());
        }
    };

    write_file_atomic(&final_path, content.as_bytes())?;

    let meta = fs::metadata(&final_path)
        .map_err(|e| format!("读取备份文件元信息失败 ({}): {e}", final_path.display()))?;
    let modified_at = meta
        .modified()
        .map(format_system_time_iso)
        .unwrap_or_else(|_| format_system_time_iso(SystemTime::now()));

    Ok(BackupFileMeta {
        filename: final_name,
        size_bytes: meta.len(),
        modified_at,
    })
}

/// 清理超过 24 小时未修改的崩溃遗留临时文件。
pub(crate) fn cleanup_orphan_temp_files(dir: &Path, min_age: Duration) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if !name.starts_with(BACKUP_TEMP_PREFIX) || !name.ends_with(".tmp") {
            continue;
        }
        let stale = entry
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.elapsed().ok())
            .is_some_and(|age| age >= min_age);
        if stale {
            let _ = fs::remove_file(entry.path());
        }
    }
}

fn summarize_backup_file(path: &Path, filename: String, size_bytes: u64, modified_at: String) -> BackupListEntry {
    let raw = match fs::read_to_string(path) {
        Ok(text) => text,
        Err(err) => {
            return BackupListEntry {
                filename,
                size_bytes,
                modified_at,
                created_at: None,
                kind: None,
                app_version: None,
                schema_version: None,
                report_count: 0,
                conversation_count: 0,
                corrupted: true,
                error: Some(format!("读取文件失败: {err}")),
            };
        }
    };

    let parsed: Value = match serde_json::from_str(&raw) {
        Ok(val) => val,
        Err(err) => {
            return BackupListEntry {
                filename,
                size_bytes,
                modified_at,
                created_at: None,
                kind: None,
                app_version: None,
                schema_version: None,
                report_count: 0,
                conversation_count: 0,
                corrupted: true,
                error: Some(format!("JSON 解析失败: {err}")),
            };
        }
    };

    let app = parsed.get("app").and_then(Value::as_str);
    let schema_version = parsed.get("schemaVersion").and_then(Value::as_u64);
    let app_version = parsed
        .get("appVersion")
        .and_then(Value::as_str)
        .map(str::to_string);
    let created_at = parsed
        .get("createdAt")
        .and_then(Value::as_str)
        .map(str::to_string);
    let kind = parsed
        .get("kind")
        .and_then(Value::as_str)
        .map(str::to_string);
    let state = parsed.get("data").and_then(|d| d.get("state"));

    let report_count = state
        .and_then(|s| s.get("reports"))
        .and_then(Value::as_array)
        .map(Vec::len)
        .unwrap_or(0);
    let conversation_count = state
        .and_then(|s| s.get("conversations"))
        .and_then(Value::as_array)
        .map(Vec::len)
        .unwrap_or(0);

    let mut err_msg: Option<String> = None;
    if app != Some("git-weekly-reporter") {
        err_msg = Some("备份文件 app 字段不匹配".to_string());
    } else if schema_version.is_none() {
        err_msg = Some("备份文件缺少有效的 schemaVersion".to_string());
    } else if !matches!(kind.as_deref(), Some("auto" | "manual" | "pre-restore")) {
        err_msg = Some("备份文件 kind 字段无效".to_string());
    } else if !state.is_some_and(Value::is_object) {
        err_msg = Some("备份文件缺少有效的 data.state".to_string());
    }

    BackupListEntry {
        filename,
        size_bytes,
        modified_at,
        created_at,
        kind,
        app_version,
        schema_version,
        report_count,
        conversation_count,
        corrupted: err_msg.is_some(),
        error: err_msg,
    }
}

pub(crate) fn list_backups_in_dir(dir: &Path) -> Result<Vec<BackupListEntry>, String> {
    if !dir.exists() {
        return Ok(vec![]);
    }
    cleanup_orphan_temp_files(dir, ORPHAN_TEMP_MIN_AGE);

    let mut entries = Vec::new();
    let iter = fs::read_dir(dir)
        .map_err(|e| format!("读取备份目录失败 ({}): {e}", dir.display()))?;
    for entry in iter.flatten() {
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if !file_type.is_file() {
            continue;
        }
        let filename = entry.file_name().to_string_lossy().into_owned();
        if validate_backup_filename(&filename).is_err() {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        let modified_at = meta
            .modified()
            .map(format_system_time_iso)
            .unwrap_or_default();
        entries.push(summarize_backup_file(
            &entry.path(),
            filename,
            meta.len(),
            modified_at,
        ));
    }

    // 最新优先排序：优先按文件内 createdAt，缺省按文件修改时间
    entries.sort_by(|a, b| {
        let key_a = a.created_at.as_deref().unwrap_or(a.modified_at.as_str());
        let key_b = b.created_at.as_deref().unwrap_or(b.modified_at.as_str());
        key_b.cmp(key_a).then_with(|| b.filename.cmp(&a.filename))
    });
    Ok(entries)
}

pub(crate) fn read_backup_in_dir(dir: &Path, filename: &str) -> Result<String, String> {
    validate_backup_filename(filename)?;
    let path = dir.join(filename);
    if !path.exists() {
        return Err(format!("找不到备份文件：{filename}"));
    }
    read_file_bounded(&path, MAX_IMPORT_BYTES)
}

pub(crate) fn delete_backup_in_dir(dir: &Path, filename: &str) -> Result<(), String> {
    validate_backup_filename(filename)?;
    let path = dir.join(filename);
    if !path.exists() {
        return Err(format!("找不到要删除的备份文件：{filename}"));
    }
    fs::remove_file(&path).map_err(|e| format!("删除备份文件失败 ({filename}): {e}"))
}

fn read_file_bounded(path: &Path, max_bytes: u64) -> Result<String, String> {
    let meta = fs::metadata(path)
        .map_err(|e| format!("无法读取文件信息 ({}): {e}", path.display()))?;
    if meta.len() > max_bytes {
        return Err(format!(
            "备份文件过大（超过 {} MB 上限）",
            max_bytes / 1024 / 1024
        ));
    }
    let file = fs::File::open(path)
        .map_err(|e| format!("打开备份文件失败 ({}): {e}", path.display()))?;
    let mut buf = Vec::new();
    file.take(max_bytes.saturating_add(1))
        .read_to_end(&mut buf)
        .map_err(|e| format!("读取备份文件失败 ({}): {e}", path.display()))?;
    if buf.len() as u64 > max_bytes {
        return Err(format!(
            "备份文件过大（超过 {} MB 上限）",
            max_bytes / 1024 / 1024
        ));
    }
    String::from_utf8(buf).map_err(|_| "备份文件不是有效的 UTF-8 文本".to_string())
}

#[tauri::command]
pub fn backup_get_dir(app: tauri::AppHandle) -> Result<String, String> {
    let _guard = BACKUP_DIR_LOCK
        .lock()
        .map_err(|_| "备份目录锁不可用".to_string())?;
    let dir = resolve_backup_dir(&app)?;
    ensure_backup_dir_exists(&dir)?;
    Ok(dir.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn backup_write(
    app: tauri::AppHandle,
    filename: String,
    content: String,
) -> Result<BackupFileMeta, String> {
    let _guard = BACKUP_DIR_LOCK
        .lock()
        .map_err(|_| "备份目录锁不可用".to_string())?;
    let dir = resolve_backup_dir(&app)?;
    write_backup_in_dir(&dir, &filename, &content)
}

#[tauri::command]
pub fn backup_list(app: tauri::AppHandle) -> Result<Vec<BackupListEntry>, String> {
    let _guard = BACKUP_DIR_LOCK
        .lock()
        .map_err(|_| "备份目录锁不可用".to_string())?;
    let dir = resolve_backup_dir(&app)?;
    list_backups_in_dir(&dir)
}

#[tauri::command]
pub fn backup_read(app: tauri::AppHandle, filename: String) -> Result<String, String> {
    let _guard = BACKUP_DIR_LOCK
        .lock()
        .map_err(|_| "备份目录锁不可用".to_string())?;
    let dir = resolve_backup_dir(&app)?;
    read_backup_in_dir(&dir, &filename)
}

#[tauri::command]
pub fn backup_delete(app: tauri::AppHandle, filename: String) -> Result<(), String> {
    let _guard = BACKUP_DIR_LOCK
        .lock()
        .map_err(|_| "备份目录锁不可用".to_string())?;
    let dir = resolve_backup_dir(&app)?;
    delete_backup_in_dir(&dir, &filename)
}

#[tauri::command]
pub fn backup_read_external(path: String) -> Result<String, String> {
    let p = PathBuf::from(path.trim());
    if !p.is_absolute() {
        return Err("导入文件路径必须是绝对路径".to_string());
    }
    if !p.exists() {
        return Err(format!("所选文件不存在：{}", p.display()));
    }
    read_file_bounded(&p, MAX_IMPORT_BYTES)
}

#[tauri::command]
pub fn backup_write_external(path: String, content: String) -> Result<(), String> {
    let p = PathBuf::from(path.trim());
    if !p.is_absolute() {
        return Err("导出文件路径必须是绝对路径".to_string());
    }
    write_file_atomic(&p, content.as_bytes())
}

#[tauri::command]
pub fn backup_open_dir(app: tauri::AppHandle) -> Result<(), String> {
    let dir = {
        let _guard = BACKUP_DIR_LOCK
            .lock()
            .map_err(|_| "备份目录锁不可用".to_string())?;
        let dir = resolve_backup_dir(&app)?;
        ensure_backup_dir_exists(&dir)?;
        dir
    };
    app.opener()
        .open_path(dir.to_string_lossy().into_owned(), None::<&str>)
        .map_err(|e| format!("打开备份目录失败: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "gwr-backup-test-{}-{}-{}",
            name,
            std::process::id(),
            uuid::Uuid::new_v4()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn rejects_path_traversal_and_invalid_backup_filenames() {
        let bad_names = [
            "",
            ".json",
            ".hidden.json",
            "../evil.json",
            "..\\evil.json",
            "sub/backup.json",
            "sub\\backup.json",
            "backup..json",
            "backup.db",
            "backup.json.tmp",
            "bad\0name.json",
        ];
        for name in bad_names {
            assert!(
                validate_backup_filename(name).is_err(),
                "expected rejection for filename: {name:?}"
            );
        }
        if cfg!(windows) {
            assert!(validate_backup_filename("C:evil.json").is_err());
            assert!(validate_backup_filename("backup.json:stream").is_err());
        }

        assert!(validate_backup_filename("backup_auto_20261218_120000.json").is_ok());
        assert!(validate_backup_filename("backup_pre-restore_20261218_120000_1.json").is_ok());

        let dir = temp_dir("traversal");
        assert!(write_backup_in_dir(&dir, "../outside.json", "{}").is_err());
        assert!(read_backup_in_dir(&dir, "../outside.json").is_err());
        assert!(delete_backup_in_dir(&dir, "../outside.json").is_err());
        assert!(!dir.parent().unwrap().join("outside.json").exists());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn atomic_write_renames_temp_file_without_leaving_tmp_or_clobbering() {
        let dir = temp_dir("atomic");
        let payload1 = r#"{"app":"git-weekly-reporter","schemaVersion":1,"appVersion":"1.4.0","createdAt":"2026-12-18T10:00:00.000Z","kind":"manual","data":{"state":{"reports":[{}],"conversations":[{},{}]},"version":0}}"#;
        let payload2 = r#"{"app":"git-weekly-reporter","schemaVersion":1,"appVersion":"1.4.0","createdAt":"2026-12-18T10:00:01.000Z","kind":"auto","data":{"state":{"reports":[],"conversations":[]},"version":0}}"#;

        let m1 = write_backup_in_dir(&dir, "backup_manual_20261218_100000.json", payload1).unwrap();
        assert_eq!(m1.filename, "backup_manual_20261218_100000.json");

        // 同名写入不覆盖原文件，自动追加 _1 后缀
        let m2 = write_backup_in_dir(&dir, "backup_manual_20261218_100000.json", payload2).unwrap();
        assert_eq!(m2.filename, "backup_manual_20261218_100000_1.json");

        // 目录内不应残留 .tmp 文件
        let tmp_leftovers: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().ends_with(".tmp"))
            .collect();
        assert!(tmp_leftovers.is_empty());

        assert_eq!(read_backup_in_dir(&dir, &m1.filename).unwrap(), payload1);
        assert_eq!(read_backup_in_dir(&dir, &m2.filename).unwrap(), payload2);

        let list = list_backups_in_dir(&dir).unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].filename, m2.filename);
        assert_eq!(list[1].report_count, 1);
        assert_eq!(list[1].conversation_count, 2);
        assert!(!list[1].corrupted);

        delete_backup_in_dir(&dir, &m1.filename).unwrap();
        assert_eq!(list_backups_in_dir(&dir).unwrap().len(), 1);

        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn cleanup_removes_only_stale_orphan_temp_files() {
        let dir = temp_dir("orphan");
        let tmp_file = dir.join(format!("{BACKUP_TEMP_PREFIX}stale.tmp"));
        let keep_json = dir.join("backup_auto_20261218_100000.json");
        fs::write(&tmp_file, "partial").unwrap();
        fs::write(&keep_json, "{}").unwrap();

        // min_age = 0 模拟超过阈值的孤立临时文件
        cleanup_orphan_temp_files(&dir, Duration::from_secs(0));
        assert!(!tmp_file.exists());
        assert!(keep_json.exists());

        fs::remove_dir_all(&dir).unwrap();
    }
}
