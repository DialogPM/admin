//! What an AI assistant did, kept by the app on this computer (the "AI activity" page).
//!
//! One JSON object per line, only ever appended. Calls that change something, calls that read and
//! calls that were refused are in files of their own, each with its own limit: reading a lot, or
//! knocking with wrong tokens, cannot push a change out of the log.
//!
//! A change has two lines with the same id, one written before it is sent to the server and one
//! after: whatever happens in between, the log says that it was tried. No tool reads or clears
//! any of this.

use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// A file larger than this becomes the older one, which is replaced.
const MAX_BYTES: u64 = 1024 * 1024;
/// How many entries the page shows.
pub const SHOWN: usize = 500;
/// Longer texts are cut in the log (a notice may have 2000 characters, and is kept whole).
const MAX_TEXT: usize = 2000;
const MAX_ITEMS: usize = 100;
const MAX_DEPTH: usize = 6;
const REMOVED: &str = "[removed]";

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "snake_case")]
pub enum Outcome {
    /// A change about to be sent. It stays so only if the app stopped before the answer.
    Started,
    Ok,
    Error,
    /// Not even tried: wrong token, locked app, not allowed at this level.
    Refused,
}

/// Whether something was changed on the server. `Unknown`: the request was sent and no usable
/// answer came back.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "snake_case")]
pub enum Changed {
    Yes,
    No,
    Unknown,
}

/// One setting, as the server had it and as it has it now.
#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct Change {
    pub key: String,
    pub before: Value,
    pub after: Value,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct Entry {
    pub id: String,
    /// Unix milliseconds.
    pub at: u64,
    /// As the program calls itself: nothing checks it.
    pub client_name: String,
    pub client_version: String,
    pub address: String,
    /// The Dialog server the app was connected to.
    pub server: String,
    /// Empty when the request was refused before it was read.
    pub tool: String,
    pub arguments: Value,
    pub outcome: Outcome,
    /// A short code of the app ("locked", "not_allowed", "unauthorized", ...), or empty.
    pub code: String,
    /// The error, in the words given to the assistant.
    pub error: String,
    pub changed: Changed,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub changes: Vec<Change>,
}

pub struct Log {
    dir: PathBuf,
    max_bytes: u64,
    /// One writer at a time.
    lock: Mutex<()>,
}

const FILES: [&str; 3] = ["ai-changes.jsonl", "ai-calls.jsonl", "ai-refused.jsonl"];

fn older(path: &Path) -> PathBuf {
    path.with_extension("old.jsonl")
}

impl Log {
    pub fn new(dir: &Path) -> Self {
        Self::with_limit(dir, MAX_BYTES)
    }

    pub fn with_limit(dir: &Path, max_bytes: u64) -> Self {
        Self { dir: dir.to_path_buf(), max_bytes, lock: Mutex::new(()) }
    }

    fn file_of(&self, e: &Entry) -> PathBuf {
        self.dir.join(match (e.outcome, e.changed) {
            (Outcome::Refused, _) => FILES[2],
            (Outcome::Started, _) | (_, Changed::Yes | Changed::Unknown) => FILES[0],
            _ => FILES[1],
        })
    }

    /// Adds an entry. `secret` (the token of the request) is taken out of every text in it.
    /// `is_change`: a change that failed goes next to its first line.
    pub fn append(&self, entry: &Entry, is_change: bool, secret: &str) -> std::io::Result<()> {
        let mut value = serde_json::to_value(entry)?;
        clean(&mut value, secret, 0);
        let mut line = serde_json::to_vec(&value)?;
        line.push(b'\n');
        let path = if is_change && entry.outcome != Outcome::Refused { self.dir.join(FILES[0]) } else { self.file_of(entry) };

        let _one = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        std::fs::create_dir_all(&self.dir)?;
        if std::fs::metadata(&path).is_ok_and(|m| m.len() + line.len() as u64 > self.max_bytes) {
            std::fs::rename(&path, older(&path))?;
        }
        let mut opts = std::fs::OpenOptions::new();
        opts.read(true).append(true).create(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut f = opts.open(&path)?;
        // A line cut short (the computer lost power) must not take the next one with it.
        if f.metadata()?.len() > 0 {
            let mut last = [0u8; 1];
            f.seek(SeekFrom::End(-1))?;
            f.read_exact(&mut last)?;
            if last[0] != b'\n' {
                line.insert(0, b'\n');
            }
        }
        f.write_all(&line)?;
        if is_change {
            f.sync_data()?;
        }
        Ok(())
    }

    /// The newest entries first, at most [`SHOWN`]; lines that cannot be read are skipped.
    pub fn newest(&self, changes_only: bool) -> Vec<Entry> {
        let _one = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        let mut all: Vec<Entry> = Vec::new();
        let mut at = std::collections::HashMap::new();
        for name in FILES {
            let path = self.dir.join(name);
            for path in [older(&path), path] {
                let Ok(bytes) = std::fs::read(&path) else { continue };
                for line in bytes.split(|b| *b == b'\n') {
                    let Ok(entry) = serde_json::from_slice::<Entry>(line) else { continue };
                    // The second line of a change replaces its first.
                    match at.get(&entry.id) {
                        Some(&i) => all[i] = entry,
                        None => {
                            at.insert(entry.id.clone(), all.len());
                            all.push(entry);
                        }
                    }
                }
            }
        }
        if changes_only {
            all.retain(|e| e.changed != Changed::No);
        }
        // Stable: entries of the same millisecond stay in the order they were written, reversed.
        all.reverse();
        all.sort_by_key(|e| std::cmp::Reverse(e.at));
        all.truncate(SHOWN);
        all
    }

    pub fn clear(&self) -> std::io::Result<()> {
        let _one = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        for name in FILES {
            let path = self.dir.join(name);
            for path in [older(&path), path] {
                match std::fs::remove_file(path) {
                    Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e),
                    _ => {}
                }
            }
        }
        Ok(())
    }
}

/// Names under which a program might send something secret by mistake; no tool has such an argument.
fn is_secret_name(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    ["token", "password", "passphrase", "secret", "authorization", "api_key", "apikey", "private"].iter().any(|s| name.contains(s))
}

fn shorten(s: &str) -> String {
    match s.char_indices().nth(MAX_TEXT) {
        Some((i, _)) => format!("{}…", &s[..i]),
        None => s.to_string(),
    }
}

/// Takes the token and anything named like a secret out, and cuts what is too large.
fn clean(v: &mut Value, secret: &str, depth: usize) {
    match v {
        Value::String(s) => {
            if !secret.is_empty() && s.contains(secret) {
                *s = s.replace(secret, REMOVED);
            }
            *s = shorten(s);
        }
        Value::Array(a) => {
            a.truncate(MAX_ITEMS);
            a.iter_mut().for_each(|x| clean(x, secret, depth + 1));
        }
        Value::Object(_) if depth >= MAX_DEPTH => *v = Value::String("…".into()),
        Value::Object(o) => {
            let old = std::mem::take(o);
            for (k, mut x) in old.into_iter().take(MAX_ITEMS) {
                if is_secret_name(&k) {
                    x = Value::String(REMOVED.into());
                } else {
                    clean(&mut x, secret, depth + 1);
                }
                let k = if secret.is_empty() { k } else { k.replace(secret, REMOVED) };
                o.insert(shorten(&k), x);
            }
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("dialog-admin-ailog-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    fn entry(id: &str, at: u64, outcome: Outcome, changed: Changed) -> Entry {
        Entry {
            id: id.into(),
            at,
            client_name: "probe".into(),
            client_version: "1".into(),
            address: "127.0.0.1".into(),
            server: "https://x.org".into(),
            tool: "t".into(),
            arguments: json!({}),
            outcome,
            code: String::new(),
            error: String::new(),
            changed,
            changes: vec![],
        }
    }

    #[test]
    fn newest_first_and_a_change_is_one_entry() {
        let d = dir("order");
        let log = Log::new(&d);
        log.append(&entry("a", 1, Outcome::Ok, Changed::No), false, "").unwrap();
        log.append(&entry("b", 2, Outcome::Started, Changed::Unknown), true, "").unwrap();
        assert_eq!(log.newest(true)[0].outcome, Outcome::Started, "seen before it is over");
        log.append(&entry("b", 2, Outcome::Ok, Changed::Yes), true, "").unwrap();
        log.append(&entry("c", 3, Outcome::Refused, Changed::No), false, "").unwrap();
        let ids = |v: Vec<Entry>| v.into_iter().map(|e| (e.id, e.outcome)).collect::<Vec<_>>();
        assert_eq!(ids(log.newest(false)), [("c".into(), Outcome::Refused), ("b".into(), Outcome::Ok), ("a".into(), Outcome::Ok)]);
        assert_eq!(ids(log.newest(true)), [("b".into(), Outcome::Ok)]);
        // A change that turned out not to happen is no change any more.
        log.append(&entry("d", 4, Outcome::Started, Changed::Unknown), true, "").unwrap();
        log.append(&entry("d", 4, Outcome::Error, Changed::No), true, "").unwrap();
        assert_eq!(ids(log.newest(true)), [("b".into(), Outcome::Ok)]);
        log.clear().unwrap();
        assert!(log.newest(false).is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_files_stay_small_and_reading_does_not_push_changes_out() {
        let d = dir("rotate");
        let log = Log::with_limit(&d, 4000);
        log.append(&entry("change", 1, Outcome::Ok, Changed::Yes), true, "").unwrap();
        for i in 0..200u64 {
            log.append(&entry(&format!("r{i}"), 2 + i, Outcome::Ok, Changed::No), false, "").unwrap();
            log.append(&entry(&format!("x{i}"), 2 + i, Outcome::Refused, Changed::No), false, "").unwrap();
        }
        for f in std::fs::read_dir(&d).unwrap() {
            assert!(f.unwrap().metadata().unwrap().len() <= 4000);
        }
        let all = log.newest(false);
        assert!(all.len() < 100, "{}", all.len());
        assert!(all.iter().any(|e| e.id == "r199") && all.iter().any(|e| e.id == "x199"));
        assert_eq!(all.last().unwrap().id, "change");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_cut_line_loses_only_itself() {
        let d = dir("cut");
        let log = Log::new(&d);
        log.append(&entry("a", 1, Outcome::Ok, Changed::No), false, "").unwrap();
        std::fs::OpenOptions::new().append(true).open(d.join(FILES[1])).unwrap().write_all(b"{\"id\":\"half").unwrap();
        log.append(&entry("b", 2, Outcome::Ok, Changed::No), false, "").unwrap();
        assert_eq!(log.newest(false).len(), 2);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn secrets_are_taken_out() {
        let d = dir("secret");
        let log = Log::new(&d);
        let mut e = entry("a", 1, Outcome::Error, Changed::No);
        e.arguments = json!({"query": "x SECRET-TOKEN y", "password": "hunter2", "deep": {"Api_Key": ["k3y"]}, "SECRET-TOKEN": 1, "long": "é".repeat(5000)});
        e.error = "SECRET-TOKEN".into();
        e.client_name = "SECRET-TOKEN".into();
        log.append(&e, false, "SECRET-TOKEN").unwrap();
        let text = std::fs::read_to_string(d.join(FILES[1])).unwrap();
        for s in ["SECRET-TOKEN", "hunter2", "k3y"] {
            assert!(!text.contains(s), "{text}");
        }
        let got = &log.newest(false)[0];
        assert_eq!(got.arguments["query"], "x [removed] y");
        assert_eq!(got.arguments["long"].as_str().unwrap().chars().count(), MAX_TEXT + 1);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(d.join(FILES[1])).unwrap().permissions().mode() & 0o777, 0o600);
        }
        let _ = std::fs::remove_dir_all(&d);
    }
}
