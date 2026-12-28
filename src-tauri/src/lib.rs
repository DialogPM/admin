//! Dialog Admin: Tauri shell. The Ed25519 admin key lives only here (Rust memory, zeroized on
//! lock and on drop; in the Keychain too when the admin turned Touch ID on, quick.rs); the web
//! UI never sees it. Every call to the server's admin API goes
//! through [`admin_request`], which signs it (signing.rs).

pub mod autolock;
pub mod keyfile;
#[cfg(desktop)]
pub mod mcp;
pub mod push;
pub mod quick;
pub mod signing;
pub mod updater;
pub mod upload;

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use ed25519_dalek::SigningKey;
use serde::{Deserialize, Serialize};
use tauri::{Manager, RunEvent, State};

/// The official Dialog server: the one the app starts with. An admin of another server enters
/// its address (setup and unlock screens, settings); that address is kept next to this one,
/// so switching between the two never loses either.
pub const DEFAULT_SERVER_URL: &str = "https://chat.dialog.pm";
/// Names this installation in every signed request (`Inner::device_id`).
const DEVICE_HEADER: &str = "X-Admin-Device";
const CONFIG_FILE: &str = "config.json";

struct Inner {
    data_dir: PathBuf,
    server_url: String,
    /// The last address entered that is not the official one ("" when none): kept while the
    /// official server is the one in use.
    other_server_url: String,
    /// Present only while unlocked. `SigningKey` zeroizes its secret on drop.
    key: Option<SigningKey>,
    /// Set while "unlock with Touch ID" is on (quick.rs).
    touch_id: Option<TouchId>,
    /// The name of this app's items in the system keyring: the bundle identifier.
    keyring_service: String,
    /// Minutes without use after which the app locks itself (autolock.rs).
    auto_lock_minutes: u32,
    /// Tells the server this installation from the admin's others (X-Admin-Device): random, made
    /// at the first start. It opens nothing and is no secret.
    device_id: String,
    /// Access for an AI assistant (mcp/): off until the admin turns it on.
    #[cfg(desktop)]
    mcp: mcp::Settings,
}

/// "Unlock with Touch ID" as saved in the configuration: which key is in the Keychain and
/// which fingerprints were enrolled when the admin turned the option on. Nothing secret.
#[derive(Serialize, Deserialize, Clone, PartialEq, Eq, Debug)]
struct TouchId {
    public_key: String,
    fingerprints: String,
}

pub struct AdminState {
    inner: Mutex<Inner>,
    http: reqwest::Client,
    /// The video of the notice being sent (upload.rs).
    upload: Mutex<Option<upload::Staged>>,
    activity: autolock::Use,
    /// Whether the server at an address takes signatures that name it (signing.rs, version 2),
    /// and when that was asked.
    signature_v2: Mutex<Option<(String, bool, std::time::Instant)>>,
    #[cfg(desktop)]
    mcp: mcp::Runtime,
}

/// How long "this server only takes the first version" is believed: it may be updated meanwhile.
const SIGNATURE_V1_RECHECK: Duration = Duration::from_secs(600);

/// Whether `base` takes signatures that name the server (`admin_signature_version` in
/// GET /v1/info). A server from before them refuses the header, so it is asked first; one that
/// cannot be asked gets the first version, which every server takes.
async fn signs_for_server(state: &AdminState, base: &str) -> bool {
    if let Ok(known) = state.signature_v2.lock() {
        if let Some((url, v2, at)) = known.as_ref() {
            if url == base && (*v2 || at.elapsed() < SIGNATURE_V1_RECHECK) {
                return *v2;
            }
        }
    }
    let Ok(resp) = state.http.get(format!("{base}/v1/info")).header("Accept", "application/json").send().await else { return false };
    let Ok(info) = resp.json::<serde_json::Value>().await else { return false };
    let v2 = info["admin_signature_version"].as_u64() == Some(2);
    if let Ok(mut known) = state.signature_v2.lock() {
        *known = Some((base.to_string(), v2, std::time::Instant::now()));
    }
    v2
}

#[derive(Serialize, Deserialize, Default)]
struct Config {
    server_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    other_server_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    touch_id: Option<TouchId>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    auto_lock_minutes: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    device_id: Option<String>,
    #[cfg(desktop)]
    #[serde(default, deserialize_with = "mcp::Settings::read")]
    mcp: mcp::Settings,
}

#[derive(Serialize)]
pub struct Status {
    has_key: bool,
    unlocked: bool,
    public_key: Option<String>,
    server_url: String,
    default_server_url: &'static str,
    /// The admin's own server, when one was entered ("" when none).
    other_server_url: String,
    /// This computer can unlock with Touch ID (a Mac with a fingerprint enrolled).
    touch_id_available: bool,
    /// The admin turned "unlock with Touch ID" on for the key of this computer.
    touch_id_enabled: bool,
    /// What that unlock reads here: "touch" (a fingerprint), "face" (Face ID) or "".
    biometry: &'static str,
    /// The app locks itself after this many minutes without use.
    auto_lock_minutes: u32,
    auto_lock_choices: [u32; 5],
    /// This copy can let an AI assistant in (mcp/): computers only.
    mcp_supported: bool,
}

#[derive(Serialize)]
pub struct Response {
    status: u16,
    json: serde_json::Value,
}

type CmdResult<T> = Result<T, String>;

fn key_path(dir: &Path) -> PathBuf {
    dir.join(keyfile::FILE_NAME)
}

fn read_key_file(dir: &Path) -> CmdResult<Option<keyfile::KeyFile>> {
    match std::fs::read(key_path(dir)) {
        Ok(bytes) => serde_json::from_slice(&bytes).map(Some).map_err(|e| format!("corrupt_key_file: {e}")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("io: {e}")),
    }
}

/// Writes atomically (temp file + rename), owner-only permissions on Unix.
fn write_private(path: &Path, data: &[u8]) -> CmdResult<()> {
    let tmp = path.with_extension("tmp");
    {
        use std::io::Write;
        let mut opts = std::fs::OpenOptions::new();
        opts.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut f = opts.open(&tmp).map_err(|e| format!("io: {e}"))?;
        f.write_all(data).map_err(|e| format!("io: {e}"))?;
        f.sync_all().map_err(|e| format!("io: {e}"))?;
    }
    std::fs::rename(&tmp, path).map_err(|e| format!("io: {e}"))
}

fn write_key_file(dir: &Path, file: &keyfile::KeyFile) -> CmdResult<()> {
    std::fs::create_dir_all(dir).map_err(|e| format!("io: {e}"))?;
    let json = serde_json::to_vec_pretty(file).map_err(|e| e.to_string())?;
    write_private(&key_path(dir), &json)
}

fn load_config(dir: &Path) -> Config {
    std::fs::read(dir.join(CONFIG_FILE)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

fn save_config(dir: &Path, cfg: &Config) -> CmdResult<()> {
    std::fs::create_dir_all(dir).map_err(|e| format!("io: {e}"))?;
    write_private(&dir.join(CONFIG_FILE), &serde_json::to_vec_pretty(cfg).map_err(|e| e.to_string())?)
}

/// Saves what `inner` holds of the configuration.
fn persist(inner: &Inner) -> CmdResult<()> {
    save_config(
        &inner.data_dir,
        &Config {
            server_url: Some(inner.server_url.clone()),
            other_server_url: Some(inner.other_server_url.clone()).filter(|o| !o.is_empty()),
            touch_id: inner.touch_id.clone(),
            auto_lock_minutes: Some(inner.auto_lock_minutes),
            device_id: Some(inner.device_id.clone()),
            #[cfg(desktop)]
            mcp: inner.mcp.clone(),
        },
    )
}

/// The saved id of this installation, or a new one.
fn device_id_of(cfg: &Config) -> String {
    let valid = |d: &&String| d.len() == 32 && d.bytes().all(|c| c.is_ascii_hexdigit());
    cfg.device_id.as_ref().filter(valid).cloned().unwrap_or_else(|| hex::encode(rand::random::<[u8; 16]>()))
}

/// The server in use and the admin's other server ("" when none) of a saved configuration.
/// A configuration written before the two were kept apart has only the one in use: when it
/// is not the official server, it is also the other one.
fn servers_of(cfg: &Config) -> (String, String) {
    let valid = |u: &Option<String>| u.as_deref().and_then(|u| normalize_server_url(u).ok());
    let current = valid(&cfg.server_url).unwrap_or_else(|| DEFAULT_SERVER_URL.to_string());
    let other = valid(&cfg.other_server_url)
        .or_else(|| Some(current.clone()))
        .filter(|o| o != DEFAULT_SERVER_URL)
        .unwrap_or_default();
    (current, other)
}

/// Accepts `https://host[:port]`, or plain http only for localhost / 127.0.0.1 / [::1].
/// Returns the normalized origin without a trailing slash.
pub fn normalize_server_url(input: &str) -> CmdResult<String> {
    let u = url::Url::parse(input.trim()).map_err(|_| "invalid_url".to_string())?;
    let host = u.host_str().ok_or("invalid_url")?.to_string();
    match u.scheme() {
        "https" => {}
        "http" if host == "localhost" || host == "127.0.0.1" || host == "[::1]" => {}
        _ => return Err("https_required".into()),
    }
    if !u.username().is_empty() || u.password().is_some() || u.query().is_some() || u.fragment().is_some() {
        return Err("invalid_url".into());
    }
    if u.path() != "/" && !u.path().is_empty() {
        return Err("url_path_not_allowed".into());
    }
    let mut out = format!("{}://{}", u.scheme(), host);
    if let Some(p) = u.port() {
        out.push_str(&format!(":{p}"));
    }
    Ok(out)
}

/// Only admin API paths, relative, with nothing in them that could lead to another path: no dot
/// segments or empty ones, and no dot, slash or backslash written as `%2e`, `%2f`, `%5c`, which
/// the URL parser or the server may read as the character itself. The query is not a path.
pub fn validate_path(path: &str) -> CmdResult<()> {
    let route = path.split('?').next().unwrap_or("");
    let lower = route.to_ascii_lowercase();
    let ok = route.starts_with("/v1/admin/")
        && !path.contains('#')
        && !route.contains('\\')
        && !route[1..].split('/').any(|s| matches!(s, "" | "." | ".."))
        && !["%2e", "%2f", "%5c"].iter().any(|e| lower.contains(e))
        && path.bytes().all(|b| (0x21..0x7f).contains(&b));
    if ok {
        Ok(())
    } else {
        Err("invalid_path".into())
    }
}

/// The URL of an admin call and its request target, exactly as reqwest will send it: that is
/// what gets signed, so it is checked again after the URL parser had its say.
fn request_target(base: &str, path: &str) -> CmdResult<(url::Url, String)> {
    validate_path(path)?;
    let url = url::Url::parse(&format!("{base}{path}")).map_err(|_| "invalid_path")?;
    let target = match url.query() {
        Some(q) => format!("{}?{q}", url.path()),
        None => url.path().to_string(),
    };
    validate_path(&target)?;
    Ok((url, target))
}

#[tauri::command]
fn admin_status(state: State<'_, AdminState>) -> CmdResult<Status> {
    let inner = state.inner.lock().map_err(|_| "poisoned")?;
    let file = read_key_file(&inner.data_dir)?;
    let public_key = inner.key.as_ref().map(keyfile::public_key_b64).or_else(|| file.as_ref().map(|f| f.public_key.clone()));
    let touch_id_available = quick::available();
    Ok(Status {
        has_key: file.is_some(),
        unlocked: inner.key.is_some(),
        touch_id_available,
        biometry: if touch_id_available { quick::biometry() } else { "" },
        touch_id_enabled: touch_id_available && public_key.is_some() && inner.touch_id.as_ref().map(|t| &t.public_key) == public_key.as_ref(),
        public_key,
        server_url: inner.server_url.clone(),
        default_server_url: DEFAULT_SERVER_URL,
        other_server_url: inner.other_server_url.clone(),
        auto_lock_minutes: inner.auto_lock_minutes,
        auto_lock_choices: autolock::CHOICES,
        mcp_supported: cfg!(desktop),
    })
}

#[tauri::command]
async fn admin_create_key(state: State<'_, AdminState>, password: String) -> CmdResult<String> {
    let dir = state.inner.lock().map_err(|_| "poisoned")?.data_dir.clone();
    if read_key_file(&dir)?.is_some() {
        return Err("key_exists".into());
    }
    let (key, file) = tauri::async_runtime::spawn_blocking(move || {
        let key = keyfile::generate();
        keyfile::seal(&key, &password, keyfile::KdfParams::DEFAULT).map(|f| (key, f))
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())?;
    write_key_file(&dir, &file)?;
    let public = file.public_key.clone();
    state.activity.unlocked();
    state.inner.lock().map_err(|_| "poisoned")?.key = Some(key);
    Ok(public)
}

#[tauri::command]
async fn admin_unlock(state: State<'_, AdminState>, password: String) -> CmdResult<String> {
    let dir = state.inner.lock().map_err(|_| "poisoned")?.data_dir.clone();
    let file = read_key_file(&dir)?.ok_or("no_key")?;
    let key = tauri::async_runtime::spawn_blocking(move || keyfile::open(&file, &password))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
    let public = keyfile::public_key_b64(&key);
    state.activity.unlocked();
    state.inner.lock().map_err(|_| "poisoned")?.key = Some(key);
    Ok(public)
}

#[tauri::command]
fn admin_lock(state: State<'_, AdminState>) -> CmdResult<()> {
    // Dropping the SigningKey zeroizes it.
    state.inner.lock().map_err(|_| "poisoned")?.key = None;
    Ok(())
}

/// Someone is using the window (sent now and then, not for every key).
#[tauri::command]
fn admin_activity(state: State<'_, AdminState>) {
    state.activity.used();
}

/// Chooses after how many minutes without use the app locks itself (one of `autolock::CHOICES`).
#[tauri::command]
fn admin_set_auto_lock(state: State<'_, AdminState>, minutes: u32) -> CmdResult<()> {
    if !autolock::CHOICES.contains(&minutes) {
        return Err("invalid_minutes".into());
    }
    let mut inner = state.inner.lock().map_err(|_| "poisoned")?;
    let before = std::mem::replace(&mut inner.auto_lock_minutes, minutes);
    persist(&inner).inspect_err(|_| inner.auto_lock_minutes = before)
}

#[tauri::command]
async fn admin_change_password(state: State<'_, AdminState>, old_password: String, new_password: String) -> CmdResult<()> {
    let dir = state.inner.lock().map_err(|_| "poisoned")?.data_dir.clone();
    let file = read_key_file(&dir)?.ok_or("no_key")?;
    let new_file = tauri::async_runtime::spawn_blocking(move || {
        let key = keyfile::open(&file, &old_password)?;
        keyfile::seal(&key, &new_password, keyfile::KdfParams::DEFAULT)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())?;
    write_key_file(&dir, &new_file)
}

#[tauri::command]
fn admin_reset_key(app: tauri::AppHandle, state: State<'_, AdminState>) -> CmdResult<()> {
    // Notifications were for the admin whose key this was.
    push::stop(&app);
    // So was the access given to an AI assistant.
    #[cfg(desktop)]
    mcp::revoke(&state);
    let mut inner = state.inner.lock().map_err(|_| "poisoned")?;
    inner.key = None;
    // The copy in the Keychain goes with the key.
    if let Some(t) = inner.touch_id.take() {
        let _ = quick::forget(&inner.keyring_service, &t.public_key);
        let _ = persist(&inner);
    }
    match std::fs::remove_file(key_path(&inner.data_dir)) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("io: {e}")),
    }
}

/// The code another device scans to take this key: the encrypted key file and the server.
/// It is shown only while the key is unlocked, so a locked app does not hand it out.
#[tauri::command]
fn admin_export_key(state: State<'_, AdminState>) -> CmdResult<String> {
    let inner = state.inner.lock().map_err(|_| "poisoned")?;
    if inner.key.is_none() {
        return Err("locked".into());
    }
    let key = read_key_file(&inner.data_dir)?.ok_or("no_key")?;
    let transfer = keyfile::Transfer { dialog_admin_key: keyfile::TRANSFER_VERSION, server: inner.server_url.clone(), key };
    serde_json::to_string(&transfer).map_err(|e| e.to_string())
}

/// Takes the key of another device from its code. The key stays locked: the password of the
/// other device opens it. Never replaces a key that is already here.
#[tauri::command]
fn admin_import_key(state: State<'_, AdminState>, code: String) -> CmdResult<String> {
    let mut inner = state.inner.lock().map_err(|_| "poisoned")?;
    if read_key_file(&inner.data_dir)?.is_some() {
        return Err("key_exists".into());
    }
    let transfer = keyfile::parse_transfer(&code).map_err(|_| "invalid_key_code")?;
    write_key_file(&inner.data_dir, &transfer.key)?;
    // The server comes along when it is a valid address; otherwise the one set here stays.
    if let Ok(url) = normalize_server_url(&transfer.server) {
        let other = if url == DEFAULT_SERVER_URL { inner.other_server_url.clone() } else { url.clone() };
        let before = (std::mem::replace(&mut inner.server_url, url), std::mem::replace(&mut inner.other_server_url, other));
        if persist(&inner).is_err() {
            (inner.server_url, inner.other_server_url) = before;
        }
    }
    Ok(transfer.key.public_key)
}

#[tauri::command]
fn admin_set_server(app: tauri::AppHandle, state: State<'_, AdminState>, url: String) -> CmdResult<String> {
    let url = normalize_server_url(&url)?;
    let mut inner = state.inner.lock().map_err(|_| "poisoned")?;
    // Choosing the official server keeps the other address; a new other address replaces it.
    let other = if url == DEFAULT_SERVER_URL { inner.other_server_url.clone() } else { url.clone() };
    let before = (std::mem::replace(&mut inner.server_url, url.clone()), std::mem::replace(&mut inner.other_server_url, other));
    if let Err(e) = persist(&inner) {
        (inner.server_url, inner.other_server_url) = before;
        return Err(e);
    }
    // The server left behind no longer notifies this device.
    if before.0 != url {
        push::stop(&app);
    }
    Ok(url)
}

/// Turns "unlock with Touch ID" on: asks for a fingerprint, then keeps the unlocked key in
/// the Keychain (quick.rs). `reason` is the line of the system prompt, in the app's language.
#[tauri::command]
async fn admin_touch_id_enable(state: State<'_, AdminState>, reason: String) -> CmdResult<()> {
    let (service, key) = {
        let inner = state.inner.lock().map_err(|_| "poisoned")?;
        (inner.keyring_service.clone(), inner.key.as_ref().ok_or("locked")?.clone())
    };
    let public_key = keyfile::public_key_b64(&key);
    let pk = public_key.clone();
    let fingerprints = tauri::async_runtime::spawn_blocking(move || quick::enable(&service, &pk, &key, &reason))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
    let mut inner = state.inner.lock().map_err(|_| "poisoned")?;
    inner.touch_id = Some(TouchId { public_key, fingerprints });
    persist(&inner)
}

/// Turns it off and deletes the key from the Keychain. Works locked too.
#[tauri::command]
fn admin_touch_id_disable(state: State<'_, AdminState>) -> CmdResult<()> {
    let mut inner = state.inner.lock().map_err(|_| "poisoned")?;
    let Some(t) = inner.touch_id.take() else { return Ok(()) };
    let removed = quick::forget(&inner.keyring_service, &t.public_key).map_err(|e| e.to_string());
    persist(&inner)?;
    removed
}

/// Unlocks with a fingerprint instead of the password.
#[tauri::command]
async fn admin_touch_id_unlock(state: State<'_, AdminState>, reason: String) -> CmdResult<String> {
    let (dir, service, saved) = {
        let inner = state.inner.lock().map_err(|_| "poisoned")?;
        (inner.data_dir.clone(), inner.keyring_service.clone(), inner.touch_id.clone())
    };
    let file = read_key_file(&dir)?.ok_or("no_key")?;
    let saved = saved.filter(|t| t.public_key == file.public_key).ok_or_else(|| quick::QuickError::Missing.to_string())?;
    let public_key = file.public_key;
    let pk = public_key.clone();
    let result = tauri::async_runtime::spawn_blocking(move || quick::unlock(&service, &pk, &saved.fingerprints, &reason))
        .await
        .map_err(|e| e.to_string())?;
    let mut inner = state.inner.lock().map_err(|_| "poisoned")?;
    match result {
        Ok(key) => {
            state.activity.unlocked();
            inner.key = Some(key);
            Ok(public_key)
        }
        Err(e) => {
            // Nothing left to unlock with: the option is off until the admin turns it on again.
            if matches!(e, quick::QuickError::Changed | quick::QuickError::Missing) {
                inner.touch_id = None;
                let _ = persist(&inner);
            }
            Err(e.to_string())
        }
    }
}

#[tauri::command]
async fn admin_request(
    state: State<'_, AdminState>,
    method: String,
    path: String,
    body: Option<serde_json::Value>,
) -> CmdResult<Response> {
    signed_request(&state, &method, &path, body).await
}

/// The one way to the server's admin API, for the panel and for an AI assistant (mcp/) alike:
/// signs with the unlocked key and sends. `locked` when there is none.
async fn signed_request(state: &AdminState, method: &str, path: &str, body: Option<serde_json::Value>) -> CmdResult<Response> {
    let method = method.to_ascii_uppercase();
    let m = match method.as_str() {
        "GET" => reqwest::Method::GET,
        "POST" => reqwest::Method::POST,
        "PUT" => reqwest::Method::PUT,
        "DELETE" => reqwest::Method::DELETE,
        _ => return Err("invalid_method".into()),
    };
    validate_path(path)?;
    let (base, key, device) = {
        let inner = state.inner.lock().map_err(|_| "poisoned")?;
        let key = inner.key.as_ref().ok_or("locked")?.clone();
        (inner.server_url.clone(), key, inner.device_id.clone())
    };
    if base.is_empty() {
        return Err("no_server".into());
    }
    let (url, target) = request_target(&base, path)?;
    let bytes = match &body {
        Some(v) => serde_json::to_vec(v).map_err(|e| e.to_string())?,
        None => Vec::new(),
    };
    let v2 = signs_for_server(state, &base).await;
    let h = if v2 { signing::sign_for(&key, &method, &url, &bytes) } else { signing::sign(&key, &method, &target, &bytes) };
    drop(key);
    let mut req = state
        .http
        .request(m, url)
        .header("X-Admin-Key", h.key)
        .header("X-Admin-Timestamp", h.timestamp)
        .header("X-Admin-Nonce", h.nonce)
        .header("X-Admin-Signature", h.signature)
        .header(DEVICE_HEADER, device)
        .header("Accept", "application/json");
    if v2 {
        req = req.header(signing::VERSION_HEADER.0, signing::VERSION_HEADER.1);
    }
    if body.is_some() {
        req = req.header("Content-Type", "application/json").body(bytes);
    }
    let resp = req.send().await.map_err(|e| {
        if e.is_timeout() {
            "network: timeout".to_string()
        } else if e.is_connect() {
            "network: connect".to_string()
        } else {
            format!("network: {e}")
        }
    })?;
    read_response(resp).await
}

async fn read_response(resp: reqwest::Response) -> CmdResult<Response> {
    let status = resp.status().as_u16();
    let text = resp.text().await.map_err(|e| format!("network: {e}"))?;
    let json = if text.trim().is_empty() {
        serde_json::Value::Null
    } else {
        serde_json::from_str(&text).unwrap_or_else(|_| serde_json::json!({ "raw": text.chars().take(2000).collect::<String>() }))
    };
    Ok(Response { status, json })
}

/// Signs "this account is official" (see signing.rs). The panel sends it to the server with
/// POST /v1/admin/accounts/{id}/badge; the apps verify it.
#[tauri::command]
fn admin_sign_badge(state: State<'_, AdminState>, account_id: String, identity_key: String, label: String) -> CmdResult<signing::Statement> {
    let inner = state.inner.lock().map_err(|_| "poisoned")?;
    let key = inner.key.as_ref().ok_or("locked")?;
    signing::sign_badge(key, &account_id, &identity_key, &label)
}

/// Starts taking over the video of a notice; its pieces follow (admin_media_piece).
#[tauri::command]
fn admin_media_begin(state: State<'_, AdminState>) -> CmdResult<()> {
    let dir = state.inner.lock().map_err(|_| "poisoned")?.data_dir.clone();
    let mut upload = state.upload.lock().map_err(|_| "poisoned")?;
    // The old copy is removed first: the new one has the same name.
    *upload = None;
    *upload = Some(upload::Staged::begin(&dir).map_err(|e| format!("io: {e}"))?);
    Ok(())
}

/// The next piece, as the raw body of the call (Android passes it as a JSON array).
#[tauri::command]
async fn admin_media_piece(state: State<'_, AdminState>, request: tauri::ipc::Request<'_>) -> CmdResult<()> {
    let from_json: Vec<u8>;
    let data = match request.body() {
        tauri::ipc::InvokeBody::Raw(b) => b,
        tauri::ipc::InvokeBody::Json(v) => {
            from_json = serde_json::from_value(v.clone()).map_err(|_| "invalid_media")?;
            &from_json
        }
    };
    let mut upload = state.upload.lock().map_err(|_| "poisoned")?;
    upload.as_mut().ok_or("no_media")?.write(data).map_err(|e| format!("io: {e}"))
}

/// Sends the video to the server (PUT /v1/admin/notices/media/{sha256}); its answer names the
/// file for the notice. The copy here is removed whatever happens.
#[tauri::command]
async fn admin_media_send(app: tauri::AppHandle, state: State<'_, AdminState>, progress: tauri::ipc::Channel<u64>) -> CmdResult<Response> {
    let staged = state.upload.lock().map_err(|_| "poisoned")?.take().ok_or("no_media")?;
    let (base, key, device) = {
        let inner = state.inner.lock().map_err(|_| "poisoned")?;
        (inner.server_url.clone(), inner.key.as_ref().ok_or("locked")?.clone(), inner.device_id.clone())
    };
    if base.is_empty() {
        return Err("no_server".into());
    }
    let media = staged.media();
    let v2 = signs_for_server(&state, &base).await;
    let answer = read_response(
        staged
            .send(&state.http, &base, &key, &device, v2, move |sent| {
                // The notice is signed after its video was sent: not idle meanwhile.
                app.state::<AdminState>().activity.used();
                let _ = progress.send(sent);
            })
            .await?,
    )
    .await?;
    // What gets signed next is what this app read, not what the server says it received.
    if answer.status == 200 {
        return Ok(Response { status: 200, json: serde_json::to_value(media).map_err(|e| e.to_string())? });
    }
    Ok(answer)
}

#[derive(Serialize)]
struct NoticeStatement {
    #[serde(flatten)]
    notice: signing::Statement,
    /// Over the video, when there is one, by the same key and at the same time.
    #[serde(skip_serializing_if = "Option::is_none")]
    media_signature: Option<String>,
}

/// Signs a notice for one account or for everyone (`*`), and its video.
#[tauri::command]
fn admin_sign_notice(state: State<'_, AdminState>, target: String, title: String, body: String, media: Option<signing::Media>) -> CmdResult<NoticeStatement> {
    signed_notice(&state, &target, &title, &body, media)
}

fn signed_notice(state: &AdminState, target: &str, title: &str, body: &str, media: Option<signing::Media>) -> CmdResult<NoticeStatement> {
    let inner = state.inner.lock().map_err(|_| "poisoned")?;
    let key = inner.key.as_ref().ok_or("locked")?;
    let notice = signing::sign_notice(key, target, title, body)?;
    let media_signature = media.map(|m| signing::sign_notice_media(key, target, title, body, &notice, &m)).transpose()?;
    Ok(NoticeStatement { notice, media_signature })
}

/// The app's own pages: the bundled UI (http://tauri.localhost where the webview has no schemes
/// of its own, tauri://localhost elsewhere), or the dev server in debug builds.
fn is_app_url(url: &url::Url, dev_url: Option<&url::Url>) -> bool {
    is_bundled_ui(url, cfg!(any(target_os = "windows", target_os = "android")))
        || (cfg!(debug_assertions) && dev_url.is_some_and(|dev| dev.origin() == url.origin()))
}

fn is_bundled_ui(url: &url::Url, over_http: bool) -> bool {
    let (scheme, host) = if over_http { ("http", "tauri.localhost") } else { ("tauri", "localhost") };
    url.scheme() == scheme && url.host_str() == Some(host) && url.port().is_none()
}

/// Creates the main window (`"create": false` in tauri.conf.json). It never shows another page,
/// which could then call the commands that sign, and never opens a second window: the panel has
/// no links that lead out of it.
fn create_main_window(app: &tauri::App) -> tauri::Result<()> {
    let Some(config) = app.config().app.windows.iter().find(|w| w.label == "main").cloned() else {
        return Err(tauri::Error::WindowNotFound);
    };
    let dev_url = app.config().build.dev_url.clone();
    let builder = tauri::WebviewWindowBuilder::from_config(app.handle(), &config)?.on_navigation(move |url| {
        let allowed = is_app_url(url, dev_url.as_ref());
        if !allowed {
            log::warn!("blocked navigation to {}://{}", url.scheme(), url.host_str().unwrap_or(""));
        }
        allowed
    });
    #[cfg(desktop)]
    let builder = builder.on_new_window(|url, _| {
        log::warn!("blocked new window for {}:", url.scheme());
        tauri::webview::NewWindowResponse::Deny
    });
    builder.build()?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let http = reqwest::Client::builder()
        .use_rustls_tls()
        .https_only(false)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(20))
        .connect_timeout(Duration::from_secs(10))
        .user_agent(concat!("DialogAdmin/", env!("CARGO_PKG_VERSION")))
        .build()
        .expect("http client");

    // Signed self-updates, in the builds and copies that have them (updater.rs).
    let mut context = tauri::generate_context!();
    let updates = updater::configure(&mut context);
    #[allow(unused_mut)]
    let mut builder = tauri::Builder::default();
    #[cfg(desktop)]
    if updates {
        builder = builder.plugin(updater::plugin());
    }
    let app = builder
        .setup(move |app| {
            push::start(app.handle().clone());
            #[cfg(desktop)]
            if updates {
                updater::spawn_check(app.handle().clone());
            }
            #[cfg(mobile)]
            let _ = updates;
            let data_dir = match std::env::var_os("DIALOG_ADMIN_DATA_DIR").filter(|v| !v.is_empty()) {
                Some(d) => PathBuf::from(d),
                None => app.path().app_data_dir()?,
            };
            upload::clean(&data_dir);
            let cfg = load_config(&data_dir);
            let (server_url, other_server_url) = servers_of(&cfg);
            let keyring_service = app.config().identifier.clone();
            let auto_lock_minutes = cfg.auto_lock_minutes.filter(|m| autolock::CHOICES.contains(m)).unwrap_or(autolock::DEFAULT_MINUTES);
            let device_id = device_id_of(&cfg);
            let new_device = cfg.device_id.as_ref() != Some(&device_id);
            #[cfg(desktop)]
            let mcp_runtime = mcp::Runtime::new(&data_dir);
            let inner = Inner {
                data_dir,
                server_url,
                other_server_url,
                key: None,
                touch_id: cfg.touch_id,
                keyring_service,
                auto_lock_minutes,
                device_id,
                #[cfg(desktop)]
                mcp: cfg.mcp,
            };
            if new_device {
                if let Err(e) = persist(&inner) {
                    log::warn!("could not save the id of this installation: {e}");
                }
            }
            app.manage(AdminState {
                inner: Mutex::new(inner),
                http,
                upload: Mutex::new(None),
                activity: autolock::Use::default(),
                signature_v2: Mutex::new(None),
                #[cfg(desktop)]
                mcp: mcp_runtime,
            });
            #[cfg(desktop)]
            mcp::start(app.handle());
            autolock::watch(app.handle().clone());
            // Last: its page asks for the state as soon as it loads.
            create_main_window(app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            admin_status,
            admin_create_key,
            admin_unlock,
            admin_lock,
            admin_activity,
            admin_set_auto_lock,
            admin_change_password,
            admin_reset_key,
            admin_set_server,
            admin_export_key,
            admin_import_key,
            admin_request,
            admin_sign_badge,
            admin_sign_notice,
            admin_media_begin,
            admin_media_piece,
            admin_media_send,
            admin_touch_id_enable,
            admin_touch_id_disable,
            admin_touch_id_unlock,
            push::push_status,
            push::push_token,
            push::push_stop,
            push::push_opened,
            updater::update_status,
            updater::update_check,
            updater::update_install,
            #[cfg(desktop)]
            mcp::mcp_status,
            #[cfg(desktop)]
            mcp::mcp_set,
            #[cfg(desktop)]
            mcp::mcp_new_token,
            #[cfg(desktop)]
            mcp::mcp_activity,
            #[cfg(desktop)]
            mcp::mcp_clear_activity
        ])
        .build(context)
        .expect("error while building Dialog Admin");

    push::prepare();
    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            if let Some(state) = handle.try_state::<AdminState>() {
                if let Ok(mut inner) = state.inner.lock() {
                    inner.key = None;
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_other_server_is_kept() {
        let cfg = |a: Option<&str>, b: Option<&str>| Config { server_url: a.map(str::to_string), other_server_url: b.map(str::to_string), ..Default::default() };
        // Nothing saved: the official server, and no other.
        assert_eq!(servers_of(&cfg(None, None)), (DEFAULT_SERVER_URL.to_string(), String::new()));
        // An older configuration with a server of the admin's own.
        assert_eq!(servers_of(&cfg(Some("https://my.example.org"), None)), ("https://my.example.org".into(), "https://my.example.org".into()));
        // Back on the official server, the other one is still there.
        assert_eq!(
            servers_of(&cfg(Some(DEFAULT_SERVER_URL), Some("https://my.example.org/"))),
            (DEFAULT_SERVER_URL.to_string(), "https://my.example.org".into())
        );
        assert_eq!(servers_of(&cfg(Some("nonsense"), Some("also nonsense"))), (DEFAULT_SERVER_URL.to_string(), String::new()));
        assert_eq!(normalize_server_url(DEFAULT_SERVER_URL).unwrap(), DEFAULT_SERVER_URL);
    }

    #[test]
    fn an_installation_keeps_its_id() {
        let id = device_id_of(&Config::default());
        assert_eq!(id.len(), 32);
        assert_ne!(id, device_id_of(&Config::default()));
        assert_eq!(device_id_of(&Config { device_id: Some(id.clone()), ..Default::default() }), id);
        assert_ne!(device_id_of(&Config { device_id: Some("x\r\ny".into()), ..Default::default() }), "x\r\ny");
    }

    #[test]
    fn server_urls() {
        assert_eq!(normalize_server_url("https://chat.example.org/").unwrap(), "https://chat.example.org");
        assert_eq!(normalize_server_url("https://x.org:8443").unwrap(), "https://x.org:8443");
        assert_eq!(normalize_server_url("http://localhost:8080").unwrap(), "http://localhost:8080");
        assert_eq!(normalize_server_url("http://127.0.0.1:8080/").unwrap(), "http://127.0.0.1:8080");
        assert!(normalize_server_url("http://example.org").is_err());
        assert!(normalize_server_url("ftp://example.org").is_err());
        assert!(normalize_server_url("https://example.org/api").is_err());
        assert!(normalize_server_url("https://u:p@example.org").is_err());
        assert!(normalize_server_url("nonsense").is_err());
    }

    #[test]
    fn paths() {
        assert!(validate_path("/v1/admin/overview").is_ok());
        assert!(validate_path("/v1/admin/accounts?query=abc&limit=20").is_ok());
        assert!(validate_path("/v1/accounts").is_err());
        assert!(validate_path("/v1/admin/../keys").is_err());
        assert!(validate_path("https://evil/v1/admin/x").is_err());
        assert!(validate_path("/v1/admin/a b").is_err());
        for path in [
            "/v1/admin/bots/%2e%2e/%2E%2E/keys",
            "/v1/admin/bots/.%2e/x",
            "/v1/admin/bots/./x",
            "/v1/admin/bots//x",
            "/v1/admin/bots/a%2fb/disable",
            "/v1/admin/bots/a%5Cb",
            "/v1/admin/bots/a\\..\\b",
            "/v1/admin/x#y",
            "/v1/admin/",
            "/v1/admin",
            "",
        ] {
            assert!(validate_path(path).is_err(), "{path}");
        }
        // Text searched for is not a path.
        assert!(validate_path("/v1/admin/bots?q=a..b%2Fc//d").is_ok());
        assert!(validate_path("/v1/admin/groups/0b6c8a52-3c1e-4f0e-9a43-2d4f7d1e8b11").is_ok());
    }

    #[test]
    fn what_is_signed_is_what_was_checked() {
        let target = |p: &str| request_target("https://x.org", p).map(|(url, t)| (url.to_string(), t));
        let path = "/v1/admin/accounts?query=%40ana&limit=20";
        assert_eq!(target(path).unwrap(), (format!("https://x.org{path}"), path.to_string()));
        assert!(target("/v1/admin/bots/%2e%2e/%2e%2e/%2e%2e/v1/keys").is_err());
        assert!(target("/v1/admin/bots/%2e%2e%2fkeys").is_err());
    }

    #[test]
    fn the_window_stays_on_the_app() {
        let url = |u: &str| url::Url::parse(u).unwrap();
        assert!(is_bundled_ui(&url("tauri://localhost/"), false));
        assert!(is_bundled_ui(&url("http://tauri.localhost/"), true));
        for (u, over_http) in [("http://tauri.localhost/", false), ("tauri://localhost/", true), ("http://tauri.localhost:81/", true), ("https://chat.dialog.pm/", true)] {
            assert!(!is_bundled_ui(&url(u), over_http), "{u}");
        }
        let dev = url("http://localhost:1430");
        assert_eq!(is_app_url(&url("http://localhost:1430/x"), Some(&dev)), cfg!(debug_assertions));
        assert!(!is_app_url(&url("http://localhost:1431/"), Some(&dev)));
    }
}
