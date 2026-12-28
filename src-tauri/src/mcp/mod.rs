//! Access for an AI assistant: an MCP server inside the app (computers only), off until the admin
//! turns it on. The assistant's program connects over HTTP with a token (http.rs) and calls tools
//! (tools.rs) that go to the server through `crate::signed_request`, like the panel itself: only
//! while the key is unlocked, and without ever seeing it. What it did is kept in log.rs.
//!
//! An assistant at work does not count as use of the app: it locks itself after the chosen time
//! without a person, and the tools stop with it.

mod http;
pub mod log;
mod tools;

use std::net::{Ipv4Addr, SocketAddr};
use std::path::Path;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use base64::Engine;
use rand::Rng;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::{AdminState, CmdResult};
use log::{Change, Changed, Entry, Log, Outcome};

pub const DEFAULT_PORT: u16 = 7790;
/// Told to the window when the log has a new entry.
const ACTIVITY_EVENT: &str = "mcp_activity";
/// Calls in a minute; more are refused.
const MAX_CALLS: u32 = 120;
const MINUTE: Duration = Duration::from_secs(60);

pub const LOCKED: &str = "The Dialog Admin app is locked. Its owner has to unlock it first.";
const NOT_ALLOWED: &str = "This tool changes something, and the owner of Dialog Admin allows reading only. They can change that in the app: Settings, AI access.";

/// What the assistant may do.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug, Default)]
#[serde(rename_all = "snake_case")]
pub enum Level {
    #[default]
    Read,
    Change,
}

/// Saved in the app's configuration. Not the token: only its hash.
#[derive(Serialize, Deserialize, Clone, PartialEq, Eq, Debug)]
#[serde(default)]
pub struct Settings {
    enabled: bool,
    port: u16,
    /// Other computers of the network can connect.
    network: bool,
    level: Level,
    /// SHA-256 of the token, hex.
    token_sha256: Option<String>,
}

impl Default for Settings {
    fn default() -> Self {
        Self { enabled: false, port: DEFAULT_PORT, network: false, level: Level::Read, token_sha256: None }
    }
}

impl Settings {
    /// Anything unreadable is "off"; it must not cost the rest of the configuration.
    pub fn read<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        Ok(serde_json::from_value(Value::deserialize(d)?).unwrap_or_default())
    }

    fn address(&self) -> SocketAddr {
        SocketAddr::from((if self.network { Ipv4Addr::UNSPECIFIED } else { Ipv4Addr::LOCALHOST }, self.port))
    }

    fn accepts(&self, token: &str) -> bool {
        let Some(hash) = self.token_sha256.as_ref().and_then(|h| hex::decode(h).ok()) else { return false };
        self.enabled && bool::from(Sha256::digest(token.as_bytes()).as_slice().ct_eq(&hash))
    }
}

/// Count of something within a minute that began with the first of them.
#[derive(Clone, Copy)]
struct Window {
    since: Instant,
    count: u32,
}

impl Window {
    fn new() -> Self {
        Self { since: Instant::now(), count: 0 }
    }

    /// Counts one more and returns how many there were in this minute.
    fn add(&mut self) -> u32 {
        if self.since.elapsed() >= MINUTE {
            *self = Self::new();
        }
        self.count = self.count.saturating_add(1);
        self.count
    }
}

/// The part of the app's state that is about this access.
pub struct Runtime {
    log: Log,
    /// The task that listens; aborting it closes its connections too.
    listener: Mutex<Option<tauri::async_runtime::JoinHandle<()>>>,
    /// Turning on, off and to another port: one at a time.
    switching: tokio::sync::Mutex<()>,
    /// Why nothing listens although it is on ("mcp_port_in_use", ...).
    problem: Mutex<Option<String>>,
    /// Changes go one after another, so that "before" and "after" in the log are of one change.
    changing: tokio::sync::Mutex<()>,
    calls: Mutex<Window>,
    failures: Mutex<http::Failures>,
}

impl Runtime {
    pub fn new(data_dir: &Path) -> Self {
        Self {
            log: Log::new(data_dir),
            listener: Mutex::new(None),
            switching: tokio::sync::Mutex::new(()),
            problem: Mutex::new(None),
            changing: tokio::sync::Mutex::new(()),
            calls: Mutex::new(Window::new()),
            failures: Mutex::default(),
        }
    }
}

/// The app, as this server needs it (tests have one without a window).
trait Host: Clone + Send + Sync + 'static {
    fn admin(&self) -> &AdminState;
    fn version(&self) -> String;
    /// The log has a new entry.
    fn logged(&self);
}

impl Host for AppHandle {
    fn admin(&self) -> &AdminState {
        Manager::state::<AdminState>(self).inner()
    }
    fn version(&self) -> String {
        self.package_info().version.to_string()
    }
    fn logged(&self) {
        let _ = self.emit(ACTIVITY_EVENT, ());
    }
}

fn settings_of(state: &AdminState) -> Settings {
    state.inner.lock().map(|i| i.mcp.clone()).unwrap_or_default()
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

// ------------------------------------------------------------------------------- on and off

/// Closes the port, if one is open, and opens the one of `s` when it is on.
async fn listen<H: Host>(host: &H, s: &Settings) -> CmdResult<()> {
    let runtime = &host.admin().mcp;
    let old = runtime.listener.lock().map_err(|_| "poisoned")?.take();
    if let Some(task) = old {
        task.abort();
        // The port is free only once the task is gone.
        let _ = task.await;
    }
    let result = if s.enabled {
        match tokio::net::TcpListener::bind(s.address()).await {
            Ok(l) => {
                *runtime.listener.lock().map_err(|_| "poisoned")? = Some(tauri::async_runtime::spawn(http::serve(host.clone(), l)));
                Ok(())
            }
            Err(e) if e.kind() == std::io::ErrorKind::AddrInUse => Err("mcp_port_in_use".to_string()),
            Err(e) => Err(format!("mcp_port_failed: {e}")),
        }
    } else {
        Ok(())
    };
    if let Ok(mut p) = runtime.problem.lock() {
        *p = result.as_ref().err().cloned();
    }
    result
}

/// At the start of the app: listens, if the admin left it on.
pub fn start(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let _one = app.admin().mcp.switching.lock().await;
        let s = settings_of(app.admin());
        if let Err(e) = listen(&app, &s).await {
            ::log::warn!("AI access is on, but nothing listens: {e}");
        }
    });
}

/// The key is being removed from this computer: the access given with it ends at once. The log stays.
pub fn revoke(state: &AdminState) {
    if let Ok(mut inner) = state.inner.lock() {
        inner.mcp = Settings::default();
        if let Err(e) = crate::persist(&inner) {
            ::log::warn!("could not save that AI access is off: {e}");
        }
    }
    if let Some(task) = state.mcp.listener.lock().ok().and_then(|mut l| l.take()) {
        task.abort();
    }
}

async fn set<H: Host>(host: &H, enabled: bool, port: u16, network: bool, level: Level) -> CmdResult<()> {
    if port < 1024 {
        return Err("mcp_invalid_port".into());
    }
    let state = host.admin();
    let _one = state.mcp.switching.lock().await;
    let (before, after) = {
        let inner = state.inner.lock().map_err(|_| "poisoned")?;
        inner.key.as_ref().ok_or("locked")?;
        (inner.mcp.clone(), Settings { enabled, port, network, level, ..inner.mcp.clone() })
    };
    if enabled && after.token_sha256.is_none() {
        return Err("mcp_no_token".into());
    }
    let running = state.mcp.listener.lock().map_err(|_| "poisoned")?.is_some();
    let move_port = running != enabled || before.address() != after.address();
    if move_port {
        if let Err(e) = listen(host, &after).await {
            // As it was before, port included.
            let _ = listen(host, &before).await;
            return Err(e);
        }
    }
    let saved = {
        let mut inner = state.inner.lock().map_err(|_| "poisoned")?;
        // The token may have been replaced meanwhile.
        let token_sha256 = inner.mcp.token_sha256.clone();
        inner.mcp = Settings { token_sha256, ..after };
        crate::persist(&inner).inspect_err(|_| inner.mcp = before.clone())
    };
    if saved.is_err() && move_port {
        let _ = listen(host, &before).await;
    }
    saved
}

fn new_token(state: &AdminState) -> CmdResult<String> {
    let token = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(rand::rng().random::<[u8; 32]>());
    let mut inner = state.inner.lock().map_err(|_| "poisoned")?;
    inner.key.as_ref().ok_or("locked")?;
    let before = inner.mcp.token_sha256.replace(hex::encode(Sha256::digest(token.as_bytes())));
    crate::persist(&inner).inspect_err(|_| inner.mcp.token_sha256 = before)?;
    Ok(token)
}

/// The address of this computer in its network: the one it would use to reach another. Nothing is
/// sent (connecting a UDP socket only picks the route; 192.0.2.1 is an address of nobody).
fn network_address() -> Option<Ipv4Addr> {
    let s = std::net::UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).ok()?;
    s.connect((Ipv4Addr::new(192, 0, 2, 1), 9)).ok()?;
    match s.local_addr().ok()? {
        SocketAddr::V4(a) if !a.ip().is_loopback() && !a.ip().is_unspecified() => Some(*a.ip()),
        _ => None,
    }
}

// ------------------------------------------------------------------------------- commands

#[derive(Serialize)]
pub struct McpStatus {
    enabled: bool,
    port: u16,
    network: bool,
    level: Level,
    has_token: bool,
    /// Whether it answers now.
    running: bool,
    problem: Option<String>,
    /// What to give to a client: this computer's own address, then the one in the network.
    addresses: Vec<String>,
}

#[tauri::command]
pub fn mcp_status(state: State<'_, AdminState>) -> McpStatus {
    let s = settings_of(&state);
    let mut addresses = vec![format!("http://127.0.0.1:{}/mcp", s.port)];
    if s.network {
        addresses.extend(network_address().map(|ip| format!("http://{ip}:{}/mcp", s.port)));
    }
    McpStatus {
        enabled: s.enabled,
        port: s.port,
        network: s.network,
        level: s.level,
        has_token: s.token_sha256.is_some(),
        running: state.mcp.listener.lock().is_ok_and(|l| l.is_some()),
        problem: state.mcp.problem.lock().ok().and_then(|p| p.clone()),
        addresses,
    }
}

/// Asked only while the app is unlocked, like the new token.
#[tauri::command]
pub async fn mcp_set(app: AppHandle, enabled: bool, port: u16, network: bool, level: Level) -> CmdResult<()> {
    set(&app, enabled, port, network, level).await
}

/// Makes a token and returns it, once: only its hash is kept. The one before stops working.
#[tauri::command]
pub fn mcp_new_token(state: State<'_, AdminState>) -> CmdResult<String> {
    new_token(&state)
}

#[tauri::command]
pub async fn mcp_activity(app: AppHandle, changes_only: bool) -> CmdResult<Vec<Entry>> {
    tauri::async_runtime::spawn_blocking(move || app.admin().mcp.log.newest(changes_only)).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub fn mcp_clear_activity(state: State<'_, AdminState>) -> CmdResult<()> {
    state.mcp.log.clear().map_err(|e| format!("io: {e}"))
}

// ------------------------------------------------------------------------------- a call

/// Who is asking, for the log. The token is known only to be taken out of what is written.
#[derive(Clone, Default)]
struct Caller {
    name: String,
    version: String,
    address: String,
    token: String,
}

enum Answer {
    /// What the server said, and the address of that server.
    Data { server: String, data: Value },
    /// For the assistant: the call was refused or failed.
    Error { code: String, message: String },
    /// There is no such tool.
    Unknown,
}

fn entry_for(state: &AdminState, caller: &Caller, tool: &str, arguments: Value) -> Entry {
    Entry {
        id: hex::encode(rand::random::<[u8; 8]>()),
        at: now_ms(),
        client_name: caller.name.clone(),
        client_version: caller.version.clone(),
        address: caller.address.clone(),
        server: state.inner.lock().map(|i| i.server_url.clone()).unwrap_or_default(),
        tool: tool.to_string(),
        arguments,
        outcome: Outcome::Refused,
        code: String::new(),
        error: String::new(),
        changed: Changed::No,
        changes: vec![],
    }
}

fn write<H: Host>(host: &H, e: &Entry, is_change: bool, secret: &str) -> bool {
    let written = host.admin().mcp.log.append(e, is_change, secret);
    if let Err(e) = &written {
        ::log::warn!("could not write the log of the AI access: {e}");
    }
    host.logged();
    written.is_ok()
}

/// Runs a tool, if it may run now, and writes down what happened.
async fn call<H: Host>(host: H, caller: Caller, name: String, arguments: Value) -> Answer {
    let state = host.admin();
    let mut entry = entry_for(state, &caller, &name, arguments.clone());
    let refuse = |mut entry: Entry, code: &str, message: String| {
        (entry.code, entry.error) = (code.into(), message.clone());
        write(&host, &entry, false, &caller.token);
        Answer::Error { code: code.into(), message }
    };

    if state.mcp.calls.lock().map(|mut w| w.add()).unwrap_or(u32::MAX) > MAX_CALLS {
        return refuse(entry, "too_many_calls", format!("More than {MAX_CALLS} calls in a minute. Wait a little."));
    }
    let Some(tool) = tools::all().iter().find(|t| t.name == name) else {
        refuse(entry, "unknown_tool", "There is no such tool.".into());
        return Answer::Unknown;
    };
    if !tool.allowed(settings_of(state).level) {
        return refuse(entry, "not_allowed", NOT_ALLOWED.into());
    }
    if !state.inner.lock().is_ok_and(|i| i.key.is_some()) {
        return refuse(entry, "locked", LOCKED.into());
    }
    if let Err(e) = tools::check(&tool.schema(), &arguments, "arguments") {
        return refuse(entry, "invalid_arguments", format!("{e}."));
    }
    let empty = Map::new();
    let arguments = arguments.as_object().unwrap_or(&empty);

    let _one = if tool.changes() { Some(state.mcp.changing.lock().await) } else { None };
    // It may have waited behind another change: the owner may have locked the app or taken the
    // permission back meanwhile.
    if !tool.allowed(settings_of(state).level) {
        return refuse(entry, "not_allowed", NOT_ALLOWED.into());
    }
    let mut result = Ok(Value::Null);
    if tool.is_settings() {
        match tools::settings(state).await {
            Ok(now) => {
                let wanted = arguments["settings"].as_object().unwrap_or(&empty);
                entry.changes = wanted.iter().map(|(k, v)| Change { key: k.clone(), before: now[k].clone(), after: json!({ "value": v }) }).collect();
            }
            // Nothing was sent that changes anything.
            Err(e) => result = Err(tools::Failure { maybe_done: false, ..e }),
        }
    }
    if result.is_ok() {
        if tool.changes() {
            (entry.outcome, entry.changed) = (Outcome::Started, Changed::Unknown);
            if !write(&host, &entry, true, &caller.token) {
                return Answer::Error { code: "log_failed".into(), message: "The app could not write its log, so nothing was changed.".into() };
            }
        }
        result = tools::run(state, tool, arguments).await;
    }

    let answer = match result {
        Ok(data) => {
            entry.outcome = Outcome::Ok;
            entry.changed = if tool.changes() { Changed::Yes } else { Changed::No };
            if tool.is_settings() {
                for c in &mut entry.changes {
                    c.after = data[&c.key].clone();
                }
                // Asked to be what it already was.
                if entry.changes.iter().all(|c| c.before == c.after) {
                    entry.changed = Changed::No;
                }
            }
            Answer::Data { server: entry.server.clone(), data }
        }
        Err(e) => {
            entry.outcome = Outcome::Error;
            (entry.code, entry.error) = (e.code.clone(), e.message.clone());
            entry.changed = if tool.changes() && e.maybe_done { Changed::Unknown } else { Changed::No };
            if entry.changed == Changed::No {
                entry.changes.clear();
            }
            let doubt = if entry.changed == Changed::Unknown { " It is not known whether the change was made: read the current state before trying again." } else { "" };
            Answer::Error { code: e.code, message: format!("{}{doubt}", e.message) }
        }
    };
    write(&host, &entry, tool.changes(), &caller.token);
    answer
}

#[cfg(test)]
mod tests;
