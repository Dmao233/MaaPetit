//! Local 06:00-game-day fishing statistics reader and management commands.
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use chrono::{DateTime, Local, NaiveDateTime, TimeZone};
use serde_json::{json, Value};

use crate::events::{CoreEvent, EventBus};

use super::account_state::{read_json, valid_account_key};
use super::utils::{get_app_data_dir, write_atomic};

const POLLUTED_NEW_CATCHES_MIGRATION_ID: &str = "cleanup_v026_beta1_new_catches";
// 2026-12-10T15:00:00Z (shortly before v0.2.6-beta.1 release tag 2026-12-10T15:46:00Z).
const POLLUTED_NEW_CATCHES_WINDOW_START_EPOCH: i64 = 1_796_914_800;
const POLLUTED_NEW_CATCHES_HIGH_COUNT_THRESHOLD: u64 = 10;

fn stats_file_path(root: &Path, key: &str) -> Result<PathBuf, String> {
    if key == "default" {
        return Ok(root.join("config/fishing_stats/default.json"));
    }
    if valid_account_key(key) {
        return Ok(root
            .join("config/fishing_stats/CN")
            .join(format!("{}.json", &key[3..])));
    }
    Err("无效的钓鱼统计账号标识。".into())
}

fn empty_stats(key: &str) -> Value {
    json!({
        "schema_version": 1,
        "scope": "fishing_stats",
        "account_key": key,
        "updated_at": Value::Null,
        "migrations": [POLLUTED_NEW_CATCHES_MIGRATION_ID],
        "totals": {
            "first_recorded_at": Value::Null,
            "active_days": 0,
            "total_sessions": 0,
            "completed_sessions": 0,
            "total_casts": 0,
            "total_catches": 0,
            "total_gold_catches": 0,
            "total_purple_catches": 0,
            "total_gold_rarity_catches": 0,
            "total_radiant_catches": 0,
            "total_new_catches": 0,
            "total_unidentified_catches": 0,
            "total_eats": 0,
            "total_escaped": 0,
            "total_timeouts": 0,
            "total_duration_secs": 0,
            "best_catches_per_hour": 0.0,
            "fish": {},
            "by_mode": {},
        },
        "days": {},
    })
}

fn parse_iso_millis(value: Option<&Value>) -> Option<i64> {
    let text = value?.as_str()?.trim();
    if text.is_empty() {
        return None;
    }
    if let Ok(dt) = DateTime::parse_from_rfc3339(text) {
        return Some(dt.timestamp_millis());
    }
    if let Ok(naive) = NaiveDateTime::parse_from_str(text, "%Y-%m-%dT%H:%M:%S%.f") {
        return Some(naive.and_utc().timestamp_millis());
    }
    None
}

/// Prefer the start timestamp, falling back to later lifecycle events.
fn session_timestamp(entry: &Value) -> Option<i64> {
    ["started_at", "updated_at", "ended_at"]
        .into_iter()
        .find_map(|field| parse_iso_millis(entry.get(field)))
}

/// Normalize stale `running` sessions on read so at most the single
/// chronologically newest session in a ledger can remain `running`.
/// Any older `running` session already superseded by a newer record (e.g.
/// after a sudden crash or power outage) is surfaced as `interrupted` with
/// `ended_at` backfilled from `updated_at` / `started_at`.
pub(crate) fn normalize_stale_running_sessions(doc: &mut Value) {
    let Some(days) = doc.get_mut("days").and_then(Value::as_object_mut) else {
        return;
    };

    // Break timestamp ties by day and position. Only copy the winning key.
    let newest = days
        .iter()
        .filter_map(|(day, doc)| Some((day, doc.get("sessions")?.as_array()?)))
        .flat_map(|(day, sessions)| {
            sessions
                .iter()
                .enumerate()
                .filter(|(_, entry)| entry.is_object())
                .map(move |(idx, entry)| (session_timestamp(entry), day, idx))
        })
        .max();
    let Some((_, newest_day, newest_idx)) = newest else {
        return;
    };
    let newest_day = newest_day.clone();

    for (day_key, day_doc) in days.iter_mut() {
        let Some(sessions) = day_doc.get_mut("sessions").and_then(Value::as_array_mut) else {
            continue;
        };
        for (idx, entry) in sessions.iter_mut().enumerate() {
            if day_key == &newest_day && idx == newest_idx {
                continue;
            }
            let Some(obj) = entry.as_object_mut() else {
                continue;
            };
            if obj.get("status").and_then(Value::as_str) != Some("running") {
                continue;
            }
            obj.insert(
                "status".to_string(),
                Value::String("interrupted".to_string()),
            );
            let has_ended = obj
                .get("ended_at")
                .and_then(Value::as_str)
                .map(|s| !s.trim().is_empty())
                .unwrap_or(false);
            if !has_ended {
                let fallback = ["updated_at", "started_at"].iter().find_map(|field| {
                    obj.get(*field)
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(str::to_string)
                });
                if let Some(ts) = fallback {
                    obj.insert("ended_at".to_string(), Value::String(ts));
                }
            }
        }
    }
}

fn read_stats_file(path: &Path, key: &str) -> Result<Value, String> {
    let Some(mut doc) = read_json(path)? else {
        return Ok(empty_stats(key));
    };
    if doc["schema_version"] != 1 || !doc["days"].is_object() {
        return Ok(empty_stats(key));
    }
    normalize_stale_running_sessions(&mut doc);
    Ok(doc)
}

fn has_migration_marker(doc: &Value, migration_id: &str) -> bool {
    doc.get("migrations")
        .and_then(Value::as_array)
        .map(|items| items.iter().any(|v| v.as_str() == Some(migration_id)))
        .unwrap_or(false)
}

fn add_migration_marker(doc: &mut Value, migration_id: &str) {
    let Some(obj) = doc.as_object_mut() else {
        return;
    };
    let mut list: Vec<String> = obj
        .get("migrations")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default();
    if !list.iter().any(|m| m == migration_id) {
        list.push(migration_id.to_string());
    }
    obj.insert("migrations".to_string(), json!(list));
}

fn parse_iso_epoch(raw: &str) -> Option<i64> {
    let text = raw.trim();
    if text.is_empty() {
        return None;
    }
    if let Ok(dt) = DateTime::parse_from_rfc3339(text) {
        return Some(dt.timestamp());
    }
    for fmt in ["%Y-%m-%dT%H:%M:%S%.f", "%Y-%m-%dT%H:%M:%S"] {
        if let Ok(naive) = NaiveDateTime::parse_from_str(text, fmt) {
            if let Some(local_dt) = Local.from_local_datetime(&naive).earliest() {
                return Some(local_dt.timestamp());
            }
        }
    }
    None
}

fn session_timestamp_epoch(entry: &Value) -> Option<i64> {
    for field in ["updated_at", "ended_at", "started_at"] {
        if let Some(raw) = entry.get(field).and_then(Value::as_str) {
            if let Some(epoch) = parse_iso_epoch(raw) {
                return Some(epoch);
            }
        }
    }
    None
}

fn is_polluted_new_catches_session(entry: &Value) -> bool {
    let catches = entry.get("catches").and_then(Value::as_u64).unwrap_or(0);
    let new_catches = entry
        .get("new_catches")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    if catches == 0 || new_catches != catches {
        return false;
    }

    if let Some(fish_obj) = entry.get("fish").and_then(Value::as_object) {
        let mut sanitized: BTreeMap<String, u64> = BTreeMap::new();
        for (raw_name, raw_qty) in fish_obj {
            let name = raw_name.trim();
            if name.is_empty() || name.chars().count() > 24 {
                continue;
            }
            let qty = raw_qty.as_u64().unwrap_or(0);
            if qty > 0 {
                *sanitized.entry(name.to_string()).or_insert(0) += qty;
            }
        }
        if !sanitized.is_empty() {
            let named_total: u64 = sanitized.values().copied().sum();
            let unidentified = catches.saturating_sub(named_total);
            let max_possible_new = (sanitized.len() as u64).saturating_add(unidentified);
            if new_catches > max_possible_new {
                return true;
            }
        }
    }

    if catches >= POLLUTED_NEW_CATCHES_HIGH_COUNT_THRESHOLD {
        if let Some(epoch) = session_timestamp_epoch(entry) {
            if epoch >= POLLUTED_NEW_CATCHES_WINDOW_START_EPOCH {
                return true;
            }
        }
    }

    false
}

fn has_polluted_new_catches_sessions(doc: &Value) -> bool {
    if doc["schema_version"] != 1 || has_migration_marker(doc, POLLUTED_NEW_CATCHES_MIGRATION_ID) {
        return false;
    }
    let Some(days) = doc.get("days").and_then(Value::as_object) else {
        return false;
    };
    days.values().any(|day_doc| {
        day_doc
            .get("sessions")
            .and_then(Value::as_array)
            .map(|sessions| sessions.iter().any(is_polluted_new_catches_session))
            .unwrap_or(false)
    })
}

fn clean_polluted_new_catches_in_doc(doc: &mut Value) -> usize {
    if doc["schema_version"] != 1 || has_migration_marker(doc, POLLUTED_NEW_CATCHES_MIGRATION_ID) {
        return 0;
    }

    let mut cleaned = 0usize;
    let mut total_new_all = 0u64;
    let mut total_new_by_mode: BTreeMap<String, u64> = BTreeMap::new();

    if let Some(days) = doc.get_mut("days").and_then(Value::as_object_mut) {
        for day_doc in days.values_mut() {
            let mut day_dirty = false;
            let mut day_new = 0u64;
            let mut day_new_by_mode: BTreeMap<String, u64> = BTreeMap::new();

            if let Some(sessions) = day_doc.get_mut("sessions").and_then(Value::as_array_mut) {
                for entry in sessions.iter_mut() {
                    if is_polluted_new_catches_session(entry) {
                        if let Some(entry_obj) = entry.as_object_mut() {
                            entry_obj.insert("new_catches".to_string(), json!(0));
                            cleaned += 1;
                            day_dirty = true;
                        }
                    }
                    let new_c = entry
                        .get("new_catches")
                        .and_then(Value::as_u64)
                        .unwrap_or(0);
                    let mode = entry
                        .get("mode")
                        .and_then(Value::as_str)
                        .filter(|s| !s.is_empty())
                        .unwrap_or("spot")
                        .to_string();
                    day_new = day_new.saturating_add(new_c);
                    *day_new_by_mode.entry(mode.clone()).or_insert(0) += new_c;
                    total_new_all = total_new_all.saturating_add(new_c);
                    *total_new_by_mode.entry(mode).or_insert(0) += new_c;
                }
            }

            if day_dirty {
                if let Some(summary) = day_doc.get_mut("summary").and_then(Value::as_object_mut) {
                    summary.insert("new_catches".to_string(), json!(day_new));
                    if let Some(by_mode) = summary.get_mut("by_mode").and_then(Value::as_object_mut)
                    {
                        for (mode, bucket) in by_mode.iter_mut() {
                            if let Some(bucket_obj) = bucket.as_object_mut() {
                                let mode_new = day_new_by_mode.get(mode).copied().unwrap_or(0);
                                bucket_obj.insert("new_catches".to_string(), json!(mode_new));
                            }
                        }
                    }
                }
            }
        }
    }

    if cleaned > 0 {
        if let Some(totals) = doc.get_mut("totals").and_then(Value::as_object_mut) {
            totals.insert("total_new_catches".to_string(), json!(total_new_all));
            if let Some(by_mode) = totals.get_mut("by_mode").and_then(Value::as_object_mut) {
                for (mode, bucket) in by_mode.iter_mut() {
                    if let Some(bucket_obj) = bucket.as_object_mut() {
                        let mode_new = total_new_by_mode.get(mode).copied().unwrap_or(0);
                        bucket_obj.insert("new_catches".to_string(), json!(mode_new));
                    }
                }
            }
        }
        add_migration_marker(doc, POLLUTED_NEW_CATCHES_MIGRATION_ID);
    }

    cleaned
}

fn next_backup_archive_path(path: &Path, suffix: &str) -> PathBuf {
    let parent = path.parent().unwrap_or_else(|| Path::new("."));
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("default");
    let stamp = Local::now().format("%Y%m%d-%H%M%S").to_string();
    let candidate = parent.join(format!("{stem}.{suffix}-{stamp}.json"));
    if !candidate.exists() {
        return candidate;
    }
    for idx in 1..1000 {
        let alt = parent.join(format!("{stem}.{suffix}-{stamp}-{idx}.json"));
        if !alt.exists() {
            return alt;
        }
    }
    parent.join(format!("{stem}.{suffix}-{stamp}-extra.json"))
}

fn read_stats_file_with_cleanup(root: &Path, path: &Path, key: &str) -> Result<Value, String> {
    let doc = read_stats_file(path, key)?;
    if !path.is_file() || !has_polluted_new_catches_sessions(&doc) {
        return Ok(doc);
    }

    let dir = root.join("config/fishing_stats");
    if std::fs::create_dir_all(&dir).is_err() {
        return Ok(doc);
    }
    let Ok(lock) = std::fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(dir.join("store.lock"))
    else {
        return Ok(doc);
    };
    if lock.lock().is_err() {
        return Ok(doc);
    }

    let Ok(raw_bytes) = std::fs::read(path) else {
        return Ok(doc);
    };
    let Ok(mut locked_doc) = serde_json::from_slice::<Value>(&raw_bytes) else {
        return Ok(doc);
    };
    if locked_doc["schema_version"] != 1 || !locked_doc["days"].is_object() {
        return Ok(empty_stats(key));
    }

    if clean_polluted_new_catches_in_doc(&mut locked_doc) > 0 {
        let backup_path = next_backup_archive_path(path, "new-catches-backup");
        if write_atomic(&backup_path, &raw_bytes).is_ok() {
            if let Ok(updated_bytes) = serde_json::to_vec_pretty(&locked_doc) {
                let _ = write_atomic(path, updated_bytes);
            }
        }
    }

    Ok(locked_doc)
}

fn collect_stats_keys(root: &Path) -> Vec<String> {
    let mut keys = BTreeSet::new();
    let cn_dir = root.join("config/fishing_stats/CN");
    if let Ok(entries) = std::fs::read_dir(cn_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|v| v.to_str()) != Some("json") {
                continue;
            }
            if let Some(uid) = path.file_stem().and_then(|v| v.to_str()) {
                let key = format!("CN:{uid}");
                if valid_account_key(&key) {
                    keys.insert(key);
                }
            }
        }
    }
    let mut list: Vec<String> = keys.into_iter().collect();
    if list.is_empty() || root.join("config/fishing_stats/default.json").is_file() {
        list.push("default".to_string());
    }
    list
}

fn resolve_key(root: &Path, account_key: Option<String>) -> String {
    let requested = account_key
        .as_deref()
        .map(str::trim)
        .filter(|k| !k.is_empty() && (*k == "default" || valid_account_key(k)))
        .map(str::to_string);
    requested.unwrap_or_else(|| {
        let keys = collect_stats_keys(root);
        keys.into_iter()
            .next()
            .unwrap_or_else(|| "default".to_string())
    })
}

fn build_fishing_stats_response_in_root(
    root: &Path,
    account_key: Option<String>,
) -> Result<Value, String> {
    let keys = collect_stats_keys(root);
    let selected_key = resolve_key(root, account_key);

    let mut accounts = Vec::new();
    let mut selected_stats: Option<Value> = None;
    for key in &keys {
        let path = stats_file_path(root, key)?;
        let doc = read_stats_file_with_cleanup(root, &path, key)?;
        let days_count = doc["days"].as_object().map(|d| d.len()).unwrap_or(0);
        let label = key
            .strip_prefix("CN:")
            .map(|uid| format!("UID {uid}"))
            .unwrap_or_else(|| "默认记录".to_string());
        accounts.push(json!({
            "key": key,
            "uid": key.strip_prefix("CN:"),
            "label": label,
            "days_count": days_count,
            "updated_at": doc["updated_at"],
        }));
        if key == &selected_key {
            selected_stats = Some(doc);
        }
    }

    let selected_stats = match selected_stats {
        Some(doc) => doc,
        None => {
            let selected_path = stats_file_path(root, &selected_key)?;
            read_stats_file_with_cleanup(root, &selected_path, &selected_key)?
        }
    };

    Ok(json!({
        "selected_key": selected_key,
        "accounts": accounts,
        "stats": selected_stats,
    }))
}

pub fn build_fishing_stats_response(account_key: Option<String>) -> Result<Value, String> {
    let root = get_app_data_dir()?;
    build_fishing_stats_response_in_root(&root, account_key)
}

pub fn clear_fishing_stats_file(account_key: Option<String>) -> Result<Value, String> {
    let root = get_app_data_dir()?;
    let selected_key = resolve_key(&root, account_key);
    let dir = root.join("config/fishing_stats");
    std::fs::create_dir_all(&dir).map_err(|_| "无法创建钓鱼统计目录。")?;
    let lock = std::fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(dir.join("store.lock"))
        .map_err(|_| "无法打开钓鱼统计锁文件。")?;
    lock.lock().map_err(|_| "无法锁定钓鱼统计文件。")?;

    let path = stats_file_path(&root, &selected_key)?;
    let blank = empty_stats(&selected_key);
    let bytes = serde_json::to_vec_pretty(&blank).map_err(|_| "钓鱼统计编码失败。")?;
    write_atomic(&path, bytes).map_err(|_| "无法重置钓鱼统计文件。")?;
    build_fishing_stats_response(Some(selected_key))
}

/// 获取本地钓鱼统计数据的核心实现（不依赖 Tauri）。
pub async fn get_fishing_stats_impl(account_key: Option<String>) -> Result<Value, String> {
    tokio::task::spawn_blocking(move || build_fishing_stats_response(account_key))
        .await
        .map_err(|error| error.to_string())?
}

/// 清空指定账号钓鱼统计并通过事件总线广播变更的核心实现（不依赖 Tauri）。
pub async fn clear_fishing_stats_impl(
    events: &EventBus,
    account_key: Option<String>,
) -> Result<Value, String> {
    let result = tokio::task::spawn_blocking(move || clear_fishing_stats_file(account_key))
        .await
        .map_err(|error| error.to_string())??;
    events.emit(CoreEvent::FishingStatsChanged);
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn marks_older_same_day_running_session_interrupted() {
        let mut doc = json!({
            "schema_version": 1,
            "days": {
                "2026-04-17": {
                    "sessions": [
                        {
                            "session_id": "s1",
                            "started_at": "2026-04-17T10:00:00+08:00",
                            "updated_at": "2026-04-17T10:25:00+08:00",
                            "ended_at": null,
                            "status": "running"
                        },
                        {
                            "session_id": "s2",
                            "started_at": "2026-04-17T11:00:00+08:00",
                            "updated_at": "2026-04-17T11:05:00+08:00",
                            "ended_at": null,
                            "status": "running"
                        }
                    ]
                }
            }
        });

        normalize_stale_running_sessions(&mut doc);

        let sessions = doc["days"]["2026-04-17"]["sessions"].as_array().unwrap();
        assert_eq!(sessions[0]["status"], "interrupted");
        assert_eq!(sessions[0]["ended_at"], "2026-04-17T10:25:00+08:00");
        assert_eq!(sessions[1]["status"], "running");
        assert!(sessions[1]["ended_at"].is_null());
    }

    #[test]
    fn marks_cross_day_stale_running_session_interrupted_when_newer_completed_exists() {
        let mut doc = json!({
            "schema_version": 1,
            "days": {
                "2026-04-16": {
                    "sessions": [
                        {
                            "session_id": "old-crash",
                            "started_at": "2026-04-16T22:00:00+08:00",
                            "ended_at": null,
                            "status": "running"
                        }
                    ]
                },
                "2026-04-17": {
                    "sessions": [
                        {
                            "session_id": "new-done",
                            "started_at": "2026-04-17T08:00:00+08:00",
                            "ended_at": "2026-04-17T08:40:00+08:00",
                            "status": "completed"
                        }
                    ]
                }
            }
        });

        normalize_stale_running_sessions(&mut doc);

        let old = &doc["days"]["2026-04-16"]["sessions"][0];
        let newer = &doc["days"]["2026-04-17"]["sessions"][0];
        assert_eq!(old["status"], "interrupted");
        assert_eq!(old["ended_at"], "2026-04-16T22:00:00+08:00");
        assert_eq!(newer["status"], "completed");
    }

    #[test]
    fn keeps_single_newest_running_session_intact() {
        let mut doc = json!({
            "schema_version": 1,
            "days": {
                "2026-04-17": {
                    "sessions": [
                        {
                            "session_id": "done-1",
                            "started_at": "2026-04-17T08:00:00+08:00",
                            "ended_at": "2026-04-17T08:30:00+08:00",
                            "status": "completed"
                        },
                        {
                            "session_id": "live-1",
                            "started_at": "2026-04-17T09:00:00+08:00",
                            "updated_at": "2026-04-17T09:10:00+08:00",
                            "ended_at": null,
                            "status": "running"
                        }
                    ]
                }
            }
        });

        normalize_stale_running_sessions(&mut doc);

        let sessions = doc["days"]["2026-04-17"]["sessions"].as_array().unwrap();
        assert_eq!(sessions[0]["status"], "completed");
        assert_eq!(sessions[1]["status"], "running");
        assert!(sessions[1]["ended_at"].is_null());
    }

    fn make_temp_root(tag: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "maapetit_fishing_stats_{tag}_{}_{nanos}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn count_backups(dir: &Path, prefix: &str) -> usize {
        std::fs::read_dir(dir)
            .ok()
            .into_iter()
            .flatten()
            .flatten()
            .filter(|entry| {
                entry
                    .file_name()
                    .to_str()
                    .map(|name| name.starts_with(prefix) && name.ends_with(".json"))
                    .unwrap_or(false)
            })
            .count()
    }

    #[test]
    fn build_response_cleans_polluted_new_catches_once_with_backup() {
        let root = make_temp_root("cleanup");
        let cn_dir = root.join("config/fishing_stats/CN");
        std::fs::create_dir_all(&cn_dir).unwrap();
        let ledger_path = cn_dir.join("100000001.json");

        let seeded = json!({
            "schema_version": 1,
            "scope": "fishing_stats",
            "account_key": "CN:100000001",
            "updated_at": "2026-12-11T09:00:00+08:00",
            "totals": {
                "total_catches": 420,
                "total_new_catches": 420,
                "by_mode": {
                    "coastal": { "catches": 418, "new_catches": 418 },
                    "spot": { "catches": 2, "new_catches": 2 }
                }
            },
            "days": {
                "2026-12-11": {
                    "summary": {
                        "catches": 420,
                        "new_catches": 420,
                        "by_mode": {
                            "coastal": { "catches": 418, "new_catches": 418 },
                            "spot": { "catches": 2, "new_catches": 2 }
                        }
                    },
                    "fish": { "沙丁鱼": 200, "红衫鱼": 193, "东星斑": 1 },
                    "sessions": [
                        {
                            "session_id": "coastal-polluted-math",
                            "mode": "coastal",
                            "started_at": "2026-12-11T01:00:00+08:00",
                            "updated_at": "2026-12-11T02:00:00+08:00",
                            "catches": 392,
                            "new_catches": 392,
                            "fish": { "沙丁鱼": 200, "红衫鱼": 192 }
                        },
                        {
                            "session_id": "coastal-polluted-window",
                            "mode": "coastal",
                            "started_at": "2026-12-11T03:00:00+08:00",
                            "updated_at": "2026-12-11T04:00:00+08:00",
                            "catches": 26,
                            "new_catches": 26,
                            "fish": {}
                        },
                        {
                            "session_id": "spot-beginner",
                            "mode": "spot",
                            "started_at": "2026-12-11T08:00:00+08:00",
                            "updated_at": "2026-12-11T08:10:00+08:00",
                            "catches": 2,
                            "new_catches": 2,
                            "fish": { "红衫鱼": 1, "东星斑": 1 }
                        }
                    ]
                }
            }
        });
        std::fs::write(&ledger_path, serde_json::to_vec_pretty(&seeded).unwrap()).unwrap();

        let res1 = build_fishing_stats_response_in_root(&root, None).unwrap();
        let stats1 = &res1["stats"];
        assert_eq!(stats1["totals"]["total_catches"], 420);
        assert_eq!(stats1["totals"]["total_new_catches"], 2);
        assert_eq!(stats1["totals"]["by_mode"]["coastal"]["new_catches"], 0);
        assert_eq!(stats1["totals"]["by_mode"]["spot"]["new_catches"], 2);
        assert_eq!(stats1["days"]["2026-12-11"]["summary"]["new_catches"], 2);
        assert_eq!(
            stats1["days"]["2026-12-11"]["sessions"][0]["new_catches"],
            0
        );
        assert_eq!(
            stats1["days"]["2026-12-11"]["sessions"][1]["new_catches"],
            0
        );
        assert_eq!(
            stats1["days"]["2026-12-11"]["sessions"][2]["new_catches"],
            2
        );
        assert!(has_migration_marker(
            stats1,
            POLLUTED_NEW_CATCHES_MIGRATION_ID
        ));
        assert_eq!(count_backups(&cn_dir, "100000001.new-catches-backup-"), 1);
        // Backup file must not be listed as an account.
        assert_eq!(res1["accounts"].as_array().unwrap().len(), 1);

        // Second read must be idempotent: no second backup.
        let res2 = build_fishing_stats_response_in_root(&root, None).unwrap();
        assert_eq!(res2["stats"]["totals"]["total_new_catches"], 2);
        assert_eq!(count_backups(&cn_dir, "100000001.new-catches-backup-"), 1);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn clean_beginner_and_pre_bug_sessions_are_untouched_without_backup() {
        let root = make_temp_root("clean");
        let stats_dir = root.join("config/fishing_stats");
        std::fs::create_dir_all(&stats_dir).unwrap();
        let ledger_path = stats_dir.join("default.json");

        let seeded = json!({
            "schema_version": 1,
            "scope": "fishing_stats",
            "account_key": "default",
            "updated_at": "2026-12-11T09:00:00+08:00",
            "totals": {
                "total_catches": 62,
                "total_new_catches": 15,
                "by_mode": {
                    "spot": { "catches": 62, "new_catches": 15 }
                }
            },
            "days": {
                "2026-12-09": {
                    "summary": {
                        "catches": 10,
                        "new_catches": 10,
                        "by_mode": { "spot": { "catches": 10, "new_catches": 10 } }
                    },
                    "fish": {},
                    "sessions": [
                        {
                            "session_id": "pre-bug-session",
                            "mode": "spot",
                            "started_at": "2026-12-09T10:00:00+08:00",
                            "updated_at": "2026-12-09T10:30:00+08:00",
                            "catches": 10,
                            "new_catches": 10,
                            "fish": {}
                        }
                    ]
                },
                "2026-12-11": {
                    "summary": {
                        "catches": 52,
                        "new_catches": 5,
                        "by_mode": { "spot": { "catches": 52, "new_catches": 5 } }
                    },
                    "fish": { "沙丁鱼": 51, "东星斑": 1 },
                    "sessions": [
                        {
                            "session_id": "beginner-2",
                            "mode": "spot",
                            "started_at": "2026-12-11T08:00:00+08:00",
                            "updated_at": "2026-12-11T08:10:00+08:00",
                            "catches": 2,
                            "new_catches": 2,
                            "fish": { "沙丁鱼": 1, "东星斑": 1 }
                        },
                        {
                            "session_id": "normal-50",
                            "mode": "spot",
                            "started_at": "2026-12-11T08:20:00+08:00",
                            "updated_at": "2026-12-11T08:50:00+08:00",
                            "catches": 50,
                            "new_catches": 3,
                            "fish": { "沙丁鱼": 50 }
                        }
                    ]
                }
            }
        });
        std::fs::write(&ledger_path, serde_json::to_vec_pretty(&seeded).unwrap()).unwrap();

        let res = build_fishing_stats_response_in_root(&root, None).unwrap();
        assert_eq!(res["stats"]["totals"]["total_new_catches"], 15);
        assert_eq!(count_backups(&stats_dir, "default.new-catches-backup-"), 0);

        let _ = std::fs::remove_dir_all(&root);
    }
}
