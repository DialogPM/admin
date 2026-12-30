//! The whole way: a client over HTTP, this server, and a stand-in for the Dialog server.

use super::*;
use std::io::{BufRead, BufReader, Read, Write};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

const ID: &str = "0b6c8a52-3c1e-4f0e-9a43-2d4f7d1e8b11";
const PHONE: &str = "+40722123456";

#[derive(Clone)]
struct TestApp(Arc<(AdminState, AtomicUsize)>);

impl Host for TestApp {
    fn admin(&self) -> &AdminState {
        &self.0 .0
    }
    fn version(&self) -> String {
        "9.9.9".into()
    }
    fn logged(&self) {
        self.0 .1.fetch_add(1, Ordering::SeqCst);
    }
}

type Seen = Arc<Mutex<Vec<(String, String, Value)>>>;

/// A stand-in for the server's admin API: remembers what it was asked and keeps two settings.
fn dialog_server() -> (String, Seen) {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let seen: Seen = Arc::default();
    let log = seen.clone();
    std::thread::spawn(move || {
        let mut settings = json!({ "pow_bits": { "value": 20, "source": "env" }, "max_devices": { "value": 6, "source": "env" } });
        for stream in listener.incoming() {
            let Ok(mut c) = stream else { continue };
            let mut r = BufReader::new(c.try_clone().unwrap());
            let mut first = String::new();
            r.read_line(&mut first).unwrap();
            let (mut length, mut signed) = (0, false);
            loop {
                let mut line = String::new();
                r.read_line(&mut line).unwrap();
                let line = line.trim().to_ascii_lowercase();
                if let Some(n) = line.strip_prefix("content-length:") {
                    length = n.trim().parse().unwrap();
                }
                signed |= line.starts_with("x-admin-signature:");
                if line.is_empty() {
                    break;
                }
            }
            let mut body = vec![0; length];
            r.read_exact(&mut body).unwrap();
            let body: Value = serde_json::from_slice(&body).unwrap_or_default();
            let mut words = first.split(' ');
            let (method, path) = (words.next().unwrap().to_string(), words.next().unwrap().to_string());
            let (status, answer) = match (method.as_str(), path.as_str()) {
                ("GET", "/v1/info") => (200, json!({})),
                _ if !signed => (401, json!({ "error": "unauthorized" })),
                ("GET", "/v1/admin/overview") => (200, json!({ "accounts": { "total": 91 } })),
                ("GET", "/v1/admin/accounts?limit=5") => (200, json!({ "total": 1, "items": [{ "id": ID, "username": "ana", "phone": PHONE, "discoverable": true }] })),
                ("GET", p) if p == format!("/v1/admin/accounts/{ID}") => (200, json!({ "id": ID, "username": "ana", "phone": PHONE, "discoverable": true })),
                ("GET", "/v1/admin/settings") => (200, settings.clone()),
                ("PUT", "/v1/admin/settings") if body["max_devices"] == 13 => (500, json!({ "error": "internal", "message": "no" })),
                ("PUT", "/v1/admin/settings") => {
                    for (k, v) in body.as_object().unwrap() {
                        settings[k] = json!({ "value": v, "source": "override" });
                    }
                    (200, settings.clone())
                }
                ("POST", p) if p.contains(ID) => (204, Value::Null),
                ("POST", "/v1/admin/notices") => (200, json!({ "id": 7 })),
                ("POST", "/v1/admin/usernames/block") => (200, json!({ "released": 0 })),
                _ => (404, json!({ "error": "not_found", "message": "unknown" })),
            };
            if path != "/v1/info" {
                log.lock().unwrap().push((method, path, body));
            }
            let text = if answer.is_null() { String::new() } else { answer.to_string() };
            let _ = write!(c, "HTTP/1.1 {status} X\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{text}", text.len());
        }
    });
    (base, seen)
}

struct Fixture {
    app: TestApp,
    url: String,
    token: String,
    seen: Seen,
    dir: std::path::PathBuf,
    http: reqwest::Client,
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn free_port() -> u16 {
    std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port()
}

async fn fixture_in(dir: std::path::PathBuf, port: u16, level: Level) -> Fixture {
    let _ = std::fs::remove_dir_all(&dir);
    let (server_url, seen) = dialog_server();
    let state = AdminState {
        inner: Mutex::new(crate::Inner {
            data_dir: dir.clone(),
            server_url,
            other_server_url: String::new(),
            key: Some(ed25519_dalek::SigningKey::from_bytes(&[7; 32])),
            touch_id: None,
            keyring_service: String::new(),
            auto_lock_minutes: 10,
            device_id: "0".repeat(32),
            mcp: Settings::default(),
        }),
        http: reqwest::Client::new(),
        upload: Mutex::new(None),
        activity: Default::default(),
        signature_v2: Mutex::new(None),
        mcp: Runtime::new(&dir),
    };
    let app = TestApp(Arc::new((state, AtomicUsize::new(0))));
    assert_eq!(set(&app, true, port, false, level).await.unwrap_err(), "mcp_no_token");
    let token = new_token(app.admin()).unwrap();
    set(&app, true, port, false, level).await.unwrap();
    Fixture { app, url: format!("http://127.0.0.1:{port}/mcp"), token, seen, dir, http: reqwest::Client::new() }
}

async fn fixture(name: &str, level: Level) -> Fixture {
    fixture_in(std::env::temp_dir().join(format!("dialog-admin-mcp-{name}-{}", std::process::id())), free_port(), level).await
}

impl Fixture {
    fn post(&self, message: Value) -> reqwest::RequestBuilder {
        self.http.post(&self.url).header("Accept", "application/json, text/event-stream").json(&message)
    }

    async fn rpc(&self, method: &str, params: Value) -> Value {
        let r = self.post(json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params })).bearer_auth(&self.token).send().await.unwrap();
        assert_eq!(r.status(), 200);
        assert_eq!(r.headers()["content-type"], "application/json");
        r.json().await.unwrap()
    }

    /// Whether it failed, and the structured part of the result.
    async fn tool(&self, name: &str, arguments: Value) -> (bool, Value) {
        let r = self.rpc("tools/call", json!({ "name": name, "arguments": arguments })).await;
        let r = &r["result"];
        assert_eq!(serde_json::from_str::<Value>(r["content"][0]["text"].as_str().unwrap()).unwrap(), r["structuredContent"]);
        (r["isError"] == true, r["structuredContent"].clone())
    }

    fn log(&self) -> Vec<Entry> {
        self.app.admin().mcp.log.newest(false)
    }

    fn asked(&self) -> Vec<(String, String, Value)> {
        std::mem::take(&mut self.seen.lock().unwrap())
    }

    fn unlocked(&self, on: bool) {
        self.app.admin().inner.lock().unwrap().key = on.then(|| ed25519_dalek::SigningKey::from_bytes(&[7; 32]));
    }
}

fn run<F: std::future::Future>(f: F) -> F::Output {
    tauri::async_runtime::block_on(f)
}

#[test]
fn a_client_with_a_handshake() {
    run(async {
        let f = fixture("handshake", Level::Read).await;
        let hello = |v: &str| json!({ "jsonrpc": "2.0", "id": "a", "method": "initialize", "params": { "protocolVersion": v, "capabilities": {}, "clientInfo": { "name": "Probe\n", "version": "1.2" } } });
        for (asked, given) in [("2025-06-18", "2025-06-18"), ("2025-11-25", "2025-11-25"), ("2024-11-05", "2025-11-25"), ("2099-01-01", "2025-11-25")] {
            let r: Value = f.post(hello(asked)).bearer_auth(&f.token).send().await.unwrap().json().await.unwrap();
            assert_eq!(r["result"]["protocolVersion"], given);
            assert_eq!(r["id"], "a");
            assert_eq!(r["result"]["serverInfo"]["name"], "dialog-admin");
            assert_eq!(r["result"]["capabilities"], json!({ "tools": {} }));
        }
        let r = f.post(hello("2025-11-25")).bearer_auth(&f.token).send().await.unwrap();
        let session = r.headers()["mcp-session-id"].to_str().unwrap().to_string();
        let with = |m: Value| f.post(m).bearer_auth(&f.token).header("Mcp-Session-Id", &session).header("MCP-Protocol-Version", "2025-11-25");
        let r = with(json!({ "jsonrpc": "2.0", "method": "notifications/initialized" })).send().await.unwrap();
        assert_eq!((r.status().as_u16(), r.text().await.unwrap().as_str()), (202, ""));
        assert_eq!(f.rpc("ping", json!({})).await["result"], json!({}));
        assert_eq!(f.rpc("resources/list", json!({})).await["error"]["code"], -32601);

        with(json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": { "name": "get_overview" } })).send().await.unwrap();
        let e = &f.log()[0];
        assert_eq!((e.client_name.as_str(), e.client_version.as_str(), e.address.as_str()), ("Probe", "1.2", "127.0.0.1"));
        // Without the session id, or with a made-up one, only the name is missing.
        assert!(!f.tool("get_overview", json!({})).await.0);
        assert_eq!(f.log()[0].client_name, "");
    });
}

#[test]
fn a_client_without_a_handshake() {
    run(async {
        let f = fixture("stateless", Level::Read).await;
        let msg = |method: &str, mut params: Value, version: &str| {
            params["_meta"] = json!({ "io.modelcontextprotocol/protocolVersion": version, "io.modelcontextprotocol/clientInfo": { "name": "New", "version": "3" }, "io.modelcontextprotocol/clientCapabilities": {} });
            json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params })
        };
        let send = |m: Value, headers: &[(&'static str, &'static str)]| {
            let mut r = f.post(m).bearer_auth(&f.token);
            for (k, v) in headers {
                r = r.header(*k, *v);
            }
            async move {
                let r = r.send().await.unwrap();
                (r.status().as_u16(), r.json::<Value>().await.unwrap())
            }
        };
        const V: (&str, &str) = ("MCP-Protocol-Version", "2026-07-28");
        let (s, r) = send(msg("server/discover", json!({}), V.1), &[V, ("Mcp-Method", "server/discover")]).await;
        assert_eq!((s, &r["result"]["resultType"], &r["result"]["supportedVersions"][0]), (200, &json!("complete"), &json!("2026-07-28")));
        let (s, r) = send(msg("tools/list", json!({}), V.1), &[V, ("Mcp-Method", "tools/list")]).await;
        assert!(s == 200 && r["result"]["ttlMs"] == 0 && r["result"]["_meta"]["io.modelcontextprotocol/serverInfo"]["version"] == "9.9.9");
        let call = || msg("tools/call", json!({ "name": "get_overview", "arguments": {} }), V.1);
        let (s, r) = send(call(), &[V, ("Mcp-Method", "tools/call"), ("Mcp-Name", "=?base64?Z2V0X292ZXJ2aWV3?=")]).await;
        assert_eq!((s, &r["result"]["structuredContent"]["data"]["accounts"]["total"]), (200, &json!(91)), "{r}");
        assert_eq!(f.log()[0].client_name, "New");

        for (m, headers, code) in [
            (call(), &[V, ("Mcp-Method", "tools/call")][..], -32020),
            (call(), &[V, ("Mcp-Method", "tools/call"), ("Mcp-Name", "ban_account")], -32020),
            (call(), &[V, ("Mcp-Method", "tools/list"), ("Mcp-Name", "get_overview")], -32020),
            (call(), &[("Mcp-Method", "tools/call"), ("Mcp-Name", "get_overview")], -32020),
            (call(), &[("MCP-Protocol-Version", "2025-11-25")], -32020),
            (msg("tools/list", json!({}), "1900-01-01"), &[("MCP-Protocol-Version", "1900-01-01"), ("Mcp-Method", "tools/list")], -32022),
            (json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" }), &[V, ("Mcp-Method", "tools/list")], -32602),
        ] {
            let (s, r) = send(m, headers).await;
            assert_eq!((s, &r["error"]["code"]), (400, &json!(code)), "{headers:?}");
        }
        let (s, r) = send(msg("ping", json!({}), V.1), &[V, ("Mcp-Method", "ping")]).await;
        assert_eq!((s, &r["error"]["code"]), (404, &json!(-32601)));
        assert_eq!(f.log().len(), 1, "a request that is not a whole call runs nothing");
    });
}

#[test]
fn what_is_not_a_message() {
    run(async {
        let f = fixture("malformed", Level::Read).await;
        let send = |body: &'static str| {
            let r = f.http.post(&f.url).bearer_auth(&f.token).header("Content-Type", "application/json").body(body).send();
            async move {
                let r = r.await.unwrap();
                (r.status().as_u16(), r.json::<Value>().await.unwrap()["error"]["code"].clone())
            }
        };
        assert_eq!(send("{").await, (400, json!(-32700)));
        for bad in ["[]", "1", "{}", r#"{"jsonrpc":"2.0","id":1}"#, r#"{"jsonrpc":"2.0","id":null,"method":"ping"}"#, r#"{"jsonrpc":"2.0","id":1.5,"method":"ping"}"#] {
            assert_eq!(send(bad).await, (400, json!(-32600)), "{bad}");
        }
        let r = f.http.post(&f.url).bearer_auth(&f.token).header("Content-Type", "application/json").body(vec![b' '; 70_000]).send().await.unwrap();
        assert_eq!(r.status(), 413);
        assert_eq!(f.http.post(&f.url).bearer_auth(&f.token).body("{}").send().await.unwrap().status(), 415);
        for r in [f.http.get(&f.url), f.http.delete(&f.url)] {
            let r = r.bearer_auth(&f.token).send().await.unwrap();
            assert_eq!((r.status().as_u16(), &r.headers()["allow"]), (405, &"POST".parse().unwrap()));
        }
        assert_eq!(f.http.post(f.url.replace("/mcp", "/other")).bearer_auth(&f.token).send().await.unwrap().status(), 404);
    });
}

#[test]
fn only_the_right_token_from_a_program_of_this_address() {
    run(async {
        let f = fixture("auth", Level::Read).await;
        let list = || f.post(json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" }));
        let status = |r: reqwest::RequestBuilder| async move { r.send().await.unwrap().status().as_u16() };
        let r = list().send().await.unwrap();
        assert_eq!((r.status().as_u16(), &r.headers()["www-authenticate"]), (401, &"Bearer".parse().unwrap()));
        assert_eq!(status(list().bearer_auth("WRONG-TOKEN-VALUE")).await, 401);
        assert_eq!(status(list().header("Authorization", format!("Basic {}", f.token))).await, 401);
        assert_eq!(status(list().bearer_auth(&f.token)).await, 200);
        let port = f.url.split(':').nth(2).unwrap().split('/').next().unwrap();
        // The right token does not help a web page, or a name that points here.
        assert_eq!(status(list().bearer_auth(&f.token).header("Origin", "http://127.0.0.1")).await, 403);
        assert_eq!(status(list().bearer_auth(&f.token).header("Origin", "null")).await, 403);
        assert_eq!(status(list().bearer_auth(&f.token).header("Host", format!("evil.example:{port}"))).await, 403);
        assert_eq!(status(list().bearer_auth(&f.token).header("Host", format!("192.168.1.5:{port}"))).await, 403);
        assert_eq!(status(list().bearer_auth(&f.token).header("Host", format!("localhost:{port}"))).await, 200);
        let log = f.log();
        let codes: Vec<&str> = log.iter().rev().map(|e| e.code.as_str()).collect();
        assert_eq!(codes, ["unauthorized", "unauthorized", "unauthorized", "from_web_page", "from_web_page", "wrong_host", "wrong_host"]);
        assert!(log.iter().all(|e| e.outcome == Outcome::Refused && e.tool.is_empty()));

        // Ten refusals in a minute, then only "wait", no longer written down; the right token still works.
        for i in 7..13 {
            assert_eq!(status(list()).await, if i < 10 { 401 } else { 429 });
        }
        assert_eq!(f.log().len(), 10);
        assert_eq!(status(list().bearer_auth(&f.token)).await, 200);

        let all: String = std::fs::read_dir(&f.dir).unwrap().map(|e| std::fs::read_to_string(e.unwrap().path()).unwrap()).collect();
        assert!(!all.contains(&f.token) && !all.contains("WRONG-TOKEN-VALUE"), "no token is on the disk");

        let new = new_token(f.app.admin()).unwrap();
        assert!(new.len() == 43 && new != f.token);
        assert_eq!(status(list().bearer_auth(&f.token)).await, 429, "the old one is over");
        assert_eq!(status(list().bearer_auth(&new)).await, 200);
    });
}

#[test]
fn reading_only_and_reading_and_changing() {
    run(async {
        let f = fixture("levels", Level::Read).await;
        let names = |r: Value| r["result"]["tools"].as_array().unwrap().iter().map(|t| t["name"].as_str().unwrap().to_string()).collect::<Vec<_>>();
        let listed = f.rpc("tools/list", json!({})).await;
        assert!(listed["result"]["tools"].as_array().unwrap().iter().all(|t| t["annotations"]["readOnlyHint"] == true && t["inputSchema"]["type"] == "object"));
        let reading = names(listed);
        let (failed, r) = f.tool("get_overview", json!({})).await;
        assert!(!failed && r["data"]["accounts"]["total"] == 91);
        assert!(reading.contains(&"get_deletion_reasons".to_string()));
        f.tool("get_deletion_reasons", json!({ "days": 7, "offset": 20 })).await;
        let asked = f.asked();
        assert_eq!((asked.len(), asked[1].0.as_str(), asked[1].1.as_str()), (2, "GET", "/v1/admin/deletion-reasons?days=7&offset=20"));

        for t in tools::all().iter().filter(|t| t.changes()) {
            assert!(!reading.contains(&t.name.to_string()));
            let (failed, r) = f.tool(t.name, json!({ "id": ID })).await;
            assert!(failed && r["error"] == "not_allowed", "{}", t.name);
            assert_eq!((f.log()[0].outcome, f.log()[0].tool.as_str()), (Outcome::Refused, t.name));
        }
        assert!(f.asked().is_empty(), "nothing of these reached the server");

        let port = settings_of(f.app.admin()).port;
        set(&f.app, true, port, false, Level::Change).await.unwrap();
        assert_eq!(names(f.rpc("tools/list", json!({})).await).len(), tools::all().len());
        assert!(!f.tool("ban_account", json!({ "id": ID, "reason": "spam" })).await.0);
        assert!(!f.tool("block_username", json!({ "pattern": "support" })).await.0);
        assert!(!f.tool("send_notice", json!({ "target": "*", "title": "Hi", "body": "there" })).await.0);
        let asked = f.asked();
        assert_eq!(asked[0], ("POST".into(), format!("/v1/admin/accounts/{ID}/ban"), json!({ "reason": "spam" })));
        assert_eq!(asked[1].2, json!({ "pattern": "support", "release": false }));
        assert!(asked[2].2["signature"].is_string() && asked[2].2["target"] == "*");
        let e = &f.log()[2];
        assert_eq!((e.tool.as_str(), e.outcome, e.changed, &e.arguments), ("ban_account", Outcome::Ok, Changed::Yes, &json!({ "id": ID, "reason": "spam" })));

        // Never there, at any level.
        for name in ["delete_account", "logout_account", "delete_bot", "purge_queue", "admin_request", "mcp_set", "mcp_clear_activity", "admin_export_key"] {
            let r = f.rpc("tools/call", json!({ "name": name, "arguments": {} })).await;
            assert_eq!(r["error"]["code"], -32602);
            assert_eq!(f.log()[0].code, "unknown_tool");
        }
        let (failed, r) = f.tool("ban_account", json!({ "id": "../x" })).await;
        assert!(failed && r["error"] == "invalid_arguments");
        assert!(f.asked().is_empty());
        let (failed, r) = f.tool("get_group", json!({ "id": ID })).await;
        assert!(failed && r["error"] == "http_404");
    });
}

#[test]
fn phone_numbers_stay_in_the_app() {
    run(async {
        let f = fixture("phones", Level::Change).await;
        let (failed, list) = f.tool("list_accounts", json!({ "limit": 5 })).await;
        assert!(!failed && list["data"]["items"][0] == json!({ "id": ID, "username": "ana", "discoverable": true }), "{list}");
        let (failed, one) = f.tool("get_account", json!({ "id": ID })).await;
        assert!(!failed && one["data"] == json!({ "id": ID, "username": "ana", "discoverable": true }), "{one}");
        f.asked();
        for query in [PHONE, " +40 722 123 456", "(+40)722123456"] {
            let (failed, r) = f.tool("list_accounts", json!({ "query": query })).await;
            assert!(failed && r["error"] == "invalid_arguments", "{r}");
        }
        assert!(f.asked().is_empty(), "the server was not asked");
    });
}

#[test]
fn a_locked_app_does_nothing() {
    run(async {
        let f = fixture("locked", Level::Change).await;
        f.unlocked(false);
        for (name, args) in [("get_overview", json!({})), ("ban_account", json!({ "id": ID }))] {
            let (failed, r) = f.tool(name, args).await;
            assert!(failed && r["error"] == "locked" && r["message"].as_str().unwrap().contains("locked"));
            assert_eq!((f.log()[0].outcome, f.log()[0].code.as_str()), (Outcome::Refused, "locked"));
        }
        assert!(f.asked().is_empty());
        // Nor can this access be widened while it is locked.
        assert_eq!(new_token(f.app.admin()).unwrap_err(), "locked");
        assert_eq!(set(&f.app, true, 7790, true, Level::Change).await.unwrap_err(), "locked");
        f.unlocked(true);
        assert!(!f.tool("get_overview", json!({})).await.0);
    });
}

#[test]
fn a_change_of_settings_is_written_down_before_and_after() {
    run(async {
        let f = fixture("settings", Level::Change).await;
        let (failed, r) = f.tool("change_server_settings", json!({ "settings": { "pow_bits": 22 } })).await;
        assert!(!failed && r["data"]["pow_bits"]["value"] == 22);
        let asked: Vec<_> = f.asked().into_iter().map(|a| (a.0, a.2)).collect();
        assert_eq!(asked, [("GET".into(), Value::Null), ("PUT".into(), json!({ "pow_bits": 22 }))]);
        let log = f.log();
        assert_eq!(log.len(), 1);
        assert_eq!((log[0].outcome, log[0].changed), (Outcome::Ok, Changed::Yes));
        assert_eq!(log[0].changes, [Change { key: "pow_bits".into(), before: json!({ "value": 20, "source": "env" }), after: json!({ "value": 22, "source": "override" }) }]);
        // The line written before the request is there too.
        let text = std::fs::read_to_string(f.dir.join("ai-changes.jsonl")).unwrap();
        assert!(text.lines().count() == 2 && text.lines().next().unwrap().contains("\"started\""));

        // The same again changes nothing.
        f.tool("change_server_settings", json!({ "settings": { "pow_bits": 22 } })).await;
        assert_eq!((f.log()[0].outcome, f.log()[0].changed), (Outcome::Ok, Changed::No));
        // The server failed on it: it may have been done or not.
        let (failed, r) = f.tool("change_server_settings", json!({ "settings": { "max_devices": 13 } })).await;
        assert!(failed && r["message"].as_str().unwrap().contains("not known"));
        assert_eq!((f.log()[0].outcome, f.log()[0].changed), (Outcome::Error, Changed::Unknown));
        assert_eq!(f.app.admin().mcp.log.newest(true).len(), 2);
        assert!(f.app.0 .1.load(Ordering::SeqCst) >= 6, "the window is told");
    });
}

#[test]
fn without_a_log_nothing_is_changed() {
    run(async {
        let f = fixture("nolog", Level::Change).await;
        // A folder where the file should be.
        std::fs::create_dir_all(f.dir.join("ai-changes.jsonl")).unwrap();
        let (failed, r) = f.tool("ban_account", json!({ "id": ID })).await;
        assert!(failed && r["error"] == "log_failed");
        assert!(f.asked().is_empty());
    });
}

#[test]
fn too_many_calls_are_refused() {
    run(async {
        let f = fixture("many", Level::Read).await;
        f.app.admin().mcp.calls.lock().unwrap().count = MAX_CALLS;
        let (failed, r) = f.tool("get_overview", json!({})).await;
        assert!(failed && r["error"] == "too_many_calls");
    });
}

#[test]
fn on_off_and_another_port() {
    run(async {
        let f = fixture("switch", Level::Read).await;
        let port = settings_of(f.app.admin()).port;
        let reachable = |p: u16| std::net::TcpStream::connect(("127.0.0.1", p)).is_ok();
        // A port that is taken: stays as it was.
        let taken = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        assert_eq!(set(&f.app, true, taken.local_addr().unwrap().port(), false, Level::Read).await.unwrap_err(), "mcp_port_in_use");
        assert!(reachable(port) && settings_of(f.app.admin()).port == port);
        assert_eq!(set(&f.app, true, 80, false, Level::Read).await.unwrap_err(), "mcp_invalid_port");

        let other = free_port();
        set(&f.app, true, other, false, Level::Read).await.unwrap();
        assert!(reachable(other) && !reachable(port));
        set(&f.app, false, other, false, Level::Read).await.unwrap();
        assert!(!reachable(other));

        // On again; removing the key from the computer ends it, token included.
        set(&f.app, true, other, false, Level::Change).await.unwrap();
        let saved = crate::load_config(&f.dir).mcp;
        assert!(saved.enabled && saved.level == Level::Change && saved.token_sha256.is_some());
        revoke(f.app.admin());
        assert_eq!(crate::load_config(&f.dir).mcp, Settings::default());
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert!(!reachable(other));
    });
}

#[test]
fn on_the_network_by_address_only() {
    run(async {
        let f = fixture("network", Level::Read).await;
        let port = settings_of(f.app.admin()).port;
        let Some(ip) = network_address() else { return println!("no network here: not tested") };
        let list = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" });
        assert!(f.http.post(format!("http://{ip}:{port}/mcp")).json(&list).send().await.is_err(), "off: this computer only");
        set(&f.app, true, port, true, Level::Read).await.unwrap();
        let ask = |host: Option<&str>| {
            let mut r = f.http.post(format!("http://{ip}:{port}/mcp")).bearer_auth(&f.token).json(&list);
            if let Some(h) = host {
                r = r.header("Host", h);
            }
            async move { r.send().await.unwrap().status().as_u16() }
        };
        assert_eq!(ask(None).await, 200);
        assert_eq!(ask(Some("localhost")).await, 403);
        assert_eq!(ask(Some("office-mac.local")).await, 403);
    });
}

#[test]
fn an_unreadable_block_costs_only_itself() {
    let c: crate::Config = serde_json::from_value(json!({ "server_url": "https://x.org", "device_id": "d", "mcp": { "enabled": true, "level": "everything" } })).unwrap();
    assert_eq!((c.mcp, c.device_id.as_deref()), (Settings::default(), Some("d")));
    let c: crate::Config = serde_json::from_value(json!({ "server_url": "https://x.org" })).unwrap();
    assert!(!c.mcp.enabled && !c.mcp.network && c.mcp.level == Level::Read && c.mcp.port == 7790);
}

/// To try it by hand: MCP_TRY=<folder> cargo test -p dialog-admin try_it_with_curl -- --ignored
/// The folder gets `url` and `token`; writing `read`, `change`, `lock` or `stop` into `do` acts.
#[test]
#[ignore = "runs until it is told to stop"]
fn try_it_with_curl() {
    let Some(dir) = std::env::var_os("MCP_TRY").map(std::path::PathBuf::from) else { return };
    run(async {
        let f = fixture_in(dir.join("data"), free_port(), Level::Read).await;
        std::fs::write(dir.join("url"), &f.url).unwrap();
        std::fs::write(dir.join("token"), &f.token).unwrap();
        let port = settings_of(f.app.admin()).port;
        loop {
            tokio::time::sleep(Duration::from_millis(100)).await;
            let what = std::fs::read_to_string(dir.join("do")).unwrap_or_default();
            let _ = std::fs::remove_file(dir.join("do"));
            match what.trim() {
                "read" => set(&f.app, true, port, false, Level::Read).await.unwrap(),
                "change" => set(&f.app, true, port, false, Level::Change).await.unwrap(),
                "lock" => f.unlocked(false),
                "stop" => return,
                _ => {}
            }
        }
    });
}
