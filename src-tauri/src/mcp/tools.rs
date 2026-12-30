//! What an AI assistant can do: the list of tools, each one a call of the server's admin API.
//!
//! Not here, on purpose, whatever the level: deleting accounts, bots or waiting messages, signing
//! an account out, taking a username away from the people who have it, the badge of official
//! accounts, and everything about this app itself (key, lock, server address, updates,
//! notifications, this access and its log). Nor the phone numbers of accounts ([`ACCOUNTS`]).

use serde_json::{json, Map, Value};

use super::Level;
use crate::AdminState;

/// The accounts: their verified phone numbers are taken out of the answers and cannot be searched
/// for. They are shown in the app's window only.
const ACCOUNTS: &str = "/v1/admin/accounts";

/// What a tool does with its arguments. Those named in the path (`{id}`) go there.
enum Action {
    /// GET; the other arguments are the query.
    Read(&'static str),
    /// POST; the other arguments are the body.
    Post(&'static str),
    /// POST /v1/admin/usernames/block, never taking the name from the people who have it.
    BlockUsername,
    /// PUT /v1/admin/settings; the log gets the values before and after.
    Settings,
    /// Signed by the app, then POST /v1/admin/notices.
    Notice,
}

pub struct Tool {
    pub name: &'static str,
    description: &'static str,
    action: Action,
    /// The arguments: (name, required, schema).
    arguments: Vec<(&'static str, bool, Value)>,
    /// Has effects that the opposite tool does not undo.
    destructive: bool,
}

impl Tool {
    pub fn changes(&self) -> bool {
        !matches!(self.action, Action::Read(_))
    }

    pub fn is_settings(&self) -> bool {
        matches!(self.action, Action::Settings)
    }

    pub fn allowed(&self, level: Level) -> bool {
        !self.changes() || level == Level::Change
    }

    pub fn schema(&self) -> Value {
        let properties: Map<String, Value> = self.arguments.iter().map(|(n, _, s)| (n.to_string(), s.clone())).collect();
        let required: Vec<&str> = self.arguments.iter().filter(|a| a.1).map(|a| a.0).collect();
        let mut s = json!({ "type": "object", "properties": properties, "additionalProperties": false });
        if !required.is_empty() {
            s["required"] = json!(required);
        }
        s
    }

    /// The tool as `tools/list` gives it.
    pub fn describe(&self) -> Value {
        let description = if self.changes() { format!("Changes the server. {}", self.description) } else { self.description.to_string() };
        json!({
            "name": self.name,
            "description": description,
            "inputSchema": self.schema(),
            "annotations": {
                "readOnlyHint": !self.changes(),
                "destructiveHint": self.destructive,
                "idempotentHint": !matches!(self.action, Action::Notice),
                "openWorldHint": false,
            },
        })
    }
}

fn int(min: i64, max: i64, description: &str) -> Value {
    json!({ "type": "integer", "minimum": min, "maximum": max, "description": description })
}

fn text(max: usize, description: &str) -> Value {
    json!({ "type": "string", "minLength": 1, "maxLength": max, "description": description })
}

fn one_of(values: &[&str], description: &str) -> Value {
    json!({ "type": "string", "enum": values, "description": description })
}

fn uuid(description: &str) -> Value {
    json!({ "type": "string", "format": "uuid", "description": description })
}

const ANY: i64 = i64::MAX;
/// Record ids and offsets.
fn number(description: &str) -> Value {
    int(0, ANY, description)
}

/// The settings of the server: the names and limits of docs/ADMIN-API.md. The server checks again.
fn settings_schema() -> Value {
    let mut p = Map::new();
    let mut add = |name: &str, mut schema: Value| {
        // null goes back to the value of the server's configuration.
        schema["type"] = json!([schema["type"], "null"]);
        if let Some(e) = schema.get_mut("enum").and_then(Value::as_array_mut) {
            e.push(Value::Null);
        }
        p.insert(name.into(), schema);
    };
    let on = |description: &str| json!({ "type": "boolean", "description": description });
    add("registration_enabled", on("New accounts can be created."));
    add("pow_bits", int(0, 28, "Proof-of-work asked for a new account, in bits (0: none)."));
    add("pow_adaptive", on("Ask for more proof-of-work when registrations surge."));
    add("pow_adaptive_threshold", int(10, 100_000, "Registrations an hour from which more is asked."));
    add("pow_adaptive_max_bits", int(0, 28, "The most that is asked then, in bits."));
    add("max_devices", int(1, 20, "Devices an account can have."));
    add("attachment_max_bytes", int(1 << 20, 2 << 30, "Largest file that can be sent, in bytes."));
    add("inactive_device_days", int(7, 365, "Devices not used for this many days are unlinked. Lowering it unlinks devices for good."));
    add("login_replaces_idle_device_hours", int(0, 8760, "A login at the device limit replaces a device idle for this many hours (0: never)."));
    add("message_ttl_days", int(1, 365, "Undelivered messages are kept this many days. Lowering it deletes the older ones for good."));
    for (platform, name) in [("desktop", "computers"), ("android", "Android"), ("ios", "iPhone and iPad")] {
        for (kind, what) in [("latest", "are offered the update"), ("min", "must update")] {
            add(
                &format!("client_{kind}_{platform}"),
                json!({ "type": "string", "maxLength": 14, "description": format!("Version like 1.2.3: older apps on {name} {what} (empty: not announced).") }),
            );
        }
    }
    add("calls_relay_strangers", on("Calls with people who are not contacts go through the relay only."));
    add("calls_relay_policy", one_of(&["user", "direct", "relay"], "user: each user's own setting; direct: direct path first for everyone; relay: relay only for everyone."));
    add("calls_large_enabled", on("Large group calls go through the media server, if one is configured."));
    add("stories_enabled", on("People can share photo, text and link posts with their contacts for 24 hours. Off: the apps hide the Stories tab."));
    // Not phone_confirm_number: whoever owns the number receives what users send to confirm theirs.
    add("phone_confirm_enabled", on("Users can confirm their phone number by sending a code from it to the operator's number, if that number and the message provider's secrets are set on the server."));
    add("default_call_show_caller", on("Default of the apps: the phone's call screen shows who is calling."));
    add("default_call_system_history", on("Default of the apps: calls appear in the phone's own call history."));
    json!({ "type": "object", "properties": p, "additionalProperties": false, "minProperties": 1, "description": "Only the settings to change. null goes back to the value of the server's configuration." })
}

/// Every tool, always in this order.
pub fn all() -> &'static [Tool] {
    static ALL: std::sync::OnceLock<Vec<Tool>> = std::sync::OnceLock::new();
    ALL.get_or_init(build)
}

fn build() -> Vec<Tool> {
    use Action::*;
    let read = |name, description, path, arguments| Tool { name, description, action: Read(path), arguments, destructive: false };
    let days = || ("days", false, int(1, 365, "How many days back (default 30)."));
    let limit = |max| ("limit", false, int(1, max, "How many entries to return."));
    let offset = || ("offset", false, number("How many entries to skip."));
    let account = || ("id", true, uuid("The account id."));
    const NOTE: &str = "At most 500 characters.";
    vec![
        read("get_overview", "The state of the server now: accounts (also how many have a verified phone number, and how many of those can be found by it), devices, messages waiting, storage, processor, memory, disk, backup, version.", "/v1/admin/overview", vec![]),
        read("get_stats", "Totals per day: registrations, active accounts, messages, calls and more.", "/v1/admin/stats", vec![days()]),
        read(
            "get_deletion_reasons",
            "Why people deleted their accounts: how often each reason was given, how many gave none, and what they wrote, the newest day first (no account is named).",
            "/v1/admin/deletion-reasons",
            vec![days(), limit(100), offset()],
        ),
        read("get_countries", "Accounts and activity by country.", "/v1/admin/countries", vec![days()]),
        read("get_platforms", "Devices and activity by system and app version.", "/v1/admin/platforms", vec![days()]),
        read("get_retention", "How many new accounts still use the service 7 and 30 days later, by week.", "/v1/admin/retention", vec![("weeks", false, int(1, 52, "How many weeks (default 12)."))]),
        read("get_group_stats", "Totals about groups.", "/v1/admin/groups", vec![days()]),
        read(
            "list_groups",
            "The classic groups, newest first, with what the server knows about each (never their names or messages).",
            "/v1/admin/groups/list",
            vec![
                ("query", false, text(64, "Part of a public name, the start of a group id, or a member's number or username.")),
                ("filter", false, one_of(&["all", "public", "link"], "public: with a public name; link: with an invite link.")),
                limit(100),
                offset(),
            ],
        ),
        read("get_group", "One group and its members.", "/v1/admin/groups/{id}", vec![("id", true, uuid("The group id."))]),
        read(
            "get_story_stats",
            "Stories posted per day by kind, private and public, and how many accounts posted (never what private stories say or who received them).",
            "/v1/admin/stories",
            vec![("days", false, int(1, 90, "How many days back (default 30)."))],
        ),
        read(
            "list_story_authors",
            "The accounts that posted stories, with how many and when last.",
            "/v1/admin/stories/authors",
            vec![("days", false, int(1, 90, "How many days back (default 30).")), limit(100), offset()],
        ),
        read("list_public_stories", "The public stories there are now, of the accounts allowed to post for everyone, with their views.", "/v1/admin/stories/public", vec![]),
        read("get_attachment_summary", "The space taken by uploaded files.", "/v1/admin/attachments/summary", vec![days()]),
        read("list_attachment_accounts", "The accounts whose files take the most space.", "/v1/admin/attachments/accounts", vec![limit(100), offset()]),
        read(
            "list_attachments",
            "The stored files: kind, size and times (never names or contents).",
            "/v1/admin/attachments",
            vec![
                ("account", false, uuid("Only the files of this account id.")),
                ("kind", false, one_of(&["message", "avatar"], "Only this kind.")),
                ("state", false, one_of(&["uploaded", "unfinished"], "Only in this state.")),
                ("sort", false, one_of(&["date", "size"], "Default: date.")),
                ("order", false, one_of(&["desc", "asc"], "Default: desc.")),
                limit(100),
                offset(),
            ],
        ),
        read("get_transfers", "Totals of the files sent directly between devices.", "/v1/admin/transfers", vec![days()]),
        read(
            "list_accounts",
            "Accounts, newest first, or those that match a query. Phone numbers are left out.",
            "/v1/admin/accounts",
            vec![
                ("query", false, text(64, "An exact account number or username, or the start of an account id (4 or more characters).")),
                ("active_hours", false, int(1, 8760, "Only accounts used in the last that many hours.")),
                ("created_since", false, number("Only accounts created since then (unix milliseconds).")),
                limit(100),
                offset(),
            ],
        ),
        read("get_account", "One account: username, aliases, devices, ban, reports, official badge, whether it may post public stories. Its phone number is left out.", "/v1/admin/accounts/{id}", vec![account()]),
        read(
            "list_reports",
            "Abuse reports, the latest first.",
            "/v1/admin/reports",
            vec![("status", false, one_of(&["open", "resolved", "all"], "Default: open.")), limit(500), offset()],
        ),
        read("get_report", "One report, with the messages the reporter chose to send along (the server cannot verify them).", "/v1/admin/reports/{id}", vec![("id", true, number("The report id."))]),
        read("list_notices", "Notices sent by the operator, with how many accounts received and opened each.", "/v1/admin/notices", vec![limit(200), offset()]),
        read("list_badges", "The accounts marked as official.", "/v1/admin/badges", vec![]),
        read("list_blocked_usernames", "The usernames nobody can take.", "/v1/admin/usernames", vec![]),
        read(
            "preview_username_block",
            "How many accounts have a username that a pattern matches. Blocks nothing.",
            "/v1/admin/usernames/matches",
            vec![("pattern", true, text(40, "A username, with * at the start and/or the end for any text."))],
        ),
        read("list_bots", "Bots with their owners, newest first.", "/v1/admin/bots", vec![("q", false, text(64, "Part of a bot's username or name."))]),
        read("get_server_settings", "The settings of the server: value and source of each.", "/v1/admin/settings", vec![]),
        read("get_security_counters", "Failed logins, rate limits and refused requests since the server started.", "/v1/admin/security", vec![]),
        read(
            "get_server_logs",
            "The latest warnings and errors of the server.",
            "/v1/admin/logs",
            vec![("level", false, one_of(&["warn", "error"], "warn: warnings and errors (default).")), limit(1000)],
        ),
        read("get_call_status", "Calls and push notifications: what is configured, and counters of the last 24 hours.", "/v1/admin/calls", vec![]),
        read("get_call_feedback", "Totals of how people rated their calls.", "/v1/admin/calls/feedback", vec![days()]),
        read(
            "list_call_reports",
            "Technical reports of bad calls (no account is named).",
            "/v1/admin/calls/reports",
            vec![
                ("system", false, one_of(&["android", "ios", "windows", "macos", "linux", "desktop", "other"], "Only this system.")),
                ("issue", false, one_of(&["cut", "echo", "silent", "delay", "noise", "frozen", "blurry", "dropped", "slow"], "Only reports of this problem.")),
                ("stars", false, int(1, 5, "Only this rating.")),
                ("before", false, text(64, "\"next\" of the previous page, for the older ones.")),
                limit(200),
            ],
        ),
        read(
            "list_admin_actions",
            "The server's own record of what administrators changed, newest first.",
            "/v1/admin/actions",
            vec![limit(500), ("before", false, int(1, ANY, "Only entries with a smaller id."))],
        ),
        Tool {
            name: "change_server_settings",
            description: "Changes settings of the server, at once and for everyone. Answers with all the settings after the change. The number that phone confirmation codes are sent to (phone_confirm_number) can be read but is changed only in the admin app.",
            action: Settings,
            arguments: vec![("settings", true, settings_schema())],
            destructive: true,
        },
        Tool {
            name: "ban_account",
            description: "Bans an account: it is signed out everywhere and cannot log in; its open reports are resolved. unban_account undoes the ban, not the sign-out.",
            action: Post("/v1/admin/accounts/{id}/ban"),
            arguments: vec![account(), ("reason", false, text(500, NOTE))],
            destructive: true,
        },
        Tool { name: "unban_account", description: "Lifts the ban of an account.", action: Post("/v1/admin/accounts/{id}/unban"), arguments: vec![account()], destructive: false },
        Tool {
            name: "resolve_report",
            description: "Closes a report: dismiss it, or ban the reported account. A closed report cannot be opened again from here.",
            action: Post("/v1/admin/reports/{id}/resolve"),
            arguments: vec![
                ("id", true, number("The report id.")),
                ("action", true, one_of(&["dismiss", "ban"], "ban: like ban_account, with every open report against the account.")),
                ("note", false, text(500, NOTE)),
            ],
            destructive: true,
        },
        Tool {
            name: "send_notice",
            description: "Sends an official notice, signed with the admin key, to one account or to everyone. Whoever received it keeps it.",
            action: Notice,
            arguments: vec![
                ("target", true, json!({ "type": "string", "format": "notice-target", "description": "An account id, or * for everyone." })),
                ("title", true, text(120, "One line.")),
                ("body", true, text(2000, "The text.")),
            ],
            destructive: true,
        },
        Tool {
            name: "delete_notice",
            description: "Stops handing out a notice. Apps that already have it keep it.",
            action: Post("/v1/admin/notices/{id}/delete"),
            arguments: vec![("id", true, number("The notice id."))],
            destructive: true,
        },
        Tool { name: "disable_bot", description: "Switches a bot off; enable_bot switches it back on.", action: Post("/v1/admin/bots/{id}/disable"), arguments: vec![("id", true, uuid("The bot id."))], destructive: false },
        Tool { name: "enable_bot", description: "Switches a bot back on.", action: Post("/v1/admin/bots/{id}/enable"), arguments: vec![("id", true, uuid("The bot id."))], destructive: false },
        Tool {
            name: "block_username",
            description: "Nobody can take the matching usernames from now on. Accounts that already have one keep it. unblock_username undoes it.",
            action: BlockUsername,
            arguments: vec![("pattern", true, text(40, "A username, with * at the start and/or the end for any text."))],
            destructive: false,
        },
        Tool {
            name: "unblock_username",
            description: "Lifts the block of a username pattern.",
            action: Post("/v1/admin/usernames/unblock"),
            arguments: vec![("pattern", true, text(40, "The pattern exactly as it is listed."))],
            destructive: false,
        },
    ]
}

// ------------------------------------------------------------------------------- arguments

fn is_uuid(s: &str) -> bool {
    s.len() == 36 && s.bytes().enumerate().all(|(i, b)| if matches!(i, 8 | 13 | 18 | 23) { b == b'-' } else { b.is_ascii_hexdigit() })
}

/// Checks a value against the few parts of JSON Schema used above.
pub fn check(schema: &Value, v: &Value, at: &str) -> Result<(), String> {
    let type_ok = |t: &str| match t {
        "object" => v.is_object(),
        "string" => v.is_string(),
        "integer" => v.is_i64(),
        "boolean" => v.is_boolean(),
        "null" => v.is_null(),
        _ => false,
    };
    let types: Vec<&str> = match &schema["type"] {
        Value::Array(a) => a.iter().filter_map(Value::as_str).collect(),
        t => t.as_str().into_iter().collect(),
    };
    if !types.iter().any(|t| type_ok(t)) {
        return Err(format!("{at} must be of type {}", types.join(" or ")));
    }
    if let Some(e) = schema["enum"].as_array() {
        if !e.contains(v) {
            return Err(format!("{at} must be one of {}", schema["enum"]));
        }
    }
    if let Some(n) = v.as_i64() {
        let (min, max) = (schema["minimum"].as_i64().unwrap_or(i64::MIN), schema["maximum"].as_i64().unwrap_or(i64::MAX));
        if !(min..=max).contains(&n) {
            return Err(if max == ANY { format!("{at} must be at least {min}") } else { format!("{at} must be between {min} and {max}") });
        }
    }
    if let Some(s) = v.as_str() {
        let n = s.chars().count() as u64;
        if n < schema["minLength"].as_u64().unwrap_or(0) || s.trim().is_empty() && schema["minLength"].is_u64() {
            return Err(format!("{at} is empty"));
        }
        if schema["maxLength"].as_u64().is_some_and(|max| n > max) {
            return Err(format!("{at} is longer than {} characters", schema["maxLength"]));
        }
        match schema["format"].as_str() {
            Some("uuid") if !is_uuid(s) => return Err(format!("{at} must be an id like 0b6c8a52-3c1e-4f0e-9a43-2d4f7d1e8b11")),
            Some("notice-target") if s != "*" && !is_uuid(s) => return Err(format!("{at} must be an account id, or * for everyone")),
            _ => {}
        }
    }
    if let Some(o) = v.as_object() {
        for (k, x) in o {
            let name = if at == "arguments" { k.clone() } else { format!("{at}.{k}") };
            match schema["properties"].get(k) {
                Some(s) => check(s, x, &name)?,
                None => return Err(format!("unknown argument {name}")),
            }
        }
        for r in schema["required"].as_array().into_iter().flatten().filter_map(Value::as_str) {
            if !o.contains_key(r) {
                return Err(format!("{r} is missing"));
            }
        }
        if (o.len() as u64) < schema["minProperties"].as_u64().unwrap_or(0) {
            return Err(format!("{at} is empty"));
        }
    }
    Ok(())
}

/// Puts the arguments named in the path there; returns it with the ones left.
fn fill(path: &str, arguments: &Map<String, Value>) -> (String, Map<String, Value>) {
    let (mut path, mut rest) = (path.to_string(), Map::new());
    for (k, v) in arguments {
        let slot = format!("{{{k}}}");
        if path.contains(&slot) {
            // Ids only, already checked: a number or a uuid.
            path = path.replace(&slot, &v.as_str().map_or_else(|| v.to_string(), str::to_ascii_lowercase));
        } else {
            rest.insert(k.clone(), v.clone());
        }
    }
    (path, rest)
}

fn with_query(path: String, query: &Map<String, Value>) -> String {
    if query.is_empty() {
        return path;
    }
    let mut q = url::form_urlencoded::Serializer::new(String::new());
    for (k, v) in query {
        q.append_pair(k, &v.as_str().map_or_else(|| v.to_string(), str::to_string));
    }
    // A space as %20: the same bytes are signed and sent.
    format!("{path}?{}", q.finish().replace('+', "%20"))
}

/// The server takes a query with a "+" for a phone number; nothing else it looks for has one.
fn names_a_phone(query: &Map<String, Value>) -> bool {
    query.get("query").and_then(Value::as_str).is_some_and(|q| q.contains('+'))
}

/// Takes the phone numbers out of an answer about accounts, wherever they are in it.
fn without_phones(v: &mut Value) {
    match v {
        Value::Object(o) => {
            o.remove("phone");
            o.values_mut().for_each(without_phones);
        }
        Value::Array(a) => a.iter_mut().for_each(without_phones),
        _ => {}
    }
}

// ------------------------------------------------------------------------------- calling

/// Why a call failed: a short code, the words for the assistant, and whether the server may have
/// done it all the same.
#[derive(Debug)]
pub struct Failure {
    pub code: String,
    pub message: String,
    pub maybe_done: bool,
}

/// An error of `signed_request`, which is one of the app or of the way to the server.
fn local(e: String) -> Failure {
    let code = e.split(':').next().unwrap_or_default().to_string();
    // Without a connection nothing was sent.
    let maybe_done = code == "network" && e != "network: connect";
    let message = match code.as_str() {
        "locked" => super::LOCKED.to_string(),
        "network" => format!("The Dialog server did not answer ({}).", e.trim_start_matches("network:").trim()),
        "invalid_statement" => "The title must be one line, and neither the title nor the text may begin or end with a space or hold control characters.".into(),
        _ => e,
    };
    Failure { code, message, maybe_done }
}

async fn request(state: &AdminState, method: &str, path: &str, body: Option<Value>) -> Result<Value, Failure> {
    let r = crate::signed_request(state, method, path, body).await.map_err(local)?;
    if (200..300).contains(&r.status) {
        return Ok(r.json);
    }
    let said = r.json["message"].as_str().or(r.json["error"].as_str()).unwrap_or("no explanation");
    Err(Failure { code: format!("http_{}", r.status), message: format!("The Dialog server answered {}: {said}", r.status), maybe_done: r.status >= 500 })
}

pub async fn settings(state: &AdminState) -> Result<Value, Failure> {
    request(state, "GET", "/v1/admin/settings", None).await
}

/// Runs a tool whose arguments were checked.
pub async fn run(state: &AdminState, tool: &Tool, arguments: &Map<String, Value>) -> Result<Value, Failure> {
    match tool.action {
        Action::Read(path) => {
            let accounts = path.starts_with(ACCOUNTS);
            let (path, query) = fill(path, arguments);
            if accounts && names_a_phone(&query) {
                return Err(Failure { code: "invalid_arguments".into(), message: "Accounts cannot be searched by phone number here, only in the admin app.".into(), maybe_done: false });
            }
            let mut answer = request(state, "GET", &with_query(path, &query), None).await?;
            if accounts {
                without_phones(&mut answer);
            }
            Ok(answer)
        }
        Action::Post(path) => {
            let (path, body) = fill(path, arguments);
            request(state, "POST", &path, Some(Value::Object(body))).await
        }
        Action::BlockUsername => request(state, "POST", "/v1/admin/usernames/block", Some(json!({ "pattern": arguments["pattern"], "release": false }))).await,
        Action::Settings => request(state, "PUT", "/v1/admin/settings", Some(arguments["settings"].clone())).await,
        Action::Notice => {
            let field = |k: &str| arguments[k].as_str().unwrap_or_default().to_string();
            let (target, title, body) = (field("target").to_ascii_lowercase(), field("title"), field("body"));
            let s = crate::signed_notice(state, &target, &title, &body, None).map_err(local)?.notice;
            request(
                state,
                "POST",
                "/v1/admin/notices",
                Some(json!({ "target": target, "title": title, "body": body, "created_at": s.time, "key": s.key, "signature": s.signature })),
            )
            .await
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "0b6c8a52-3c1e-4f0e-9a43-2d4f7d1e8b11";

    fn tool(name: &str) -> &'static Tool {
        all().iter().find(|t| t.name == name).unwrap()
    }

    fn ok(name: &str, args: Value) -> Result<(), String> {
        check(&tool(name).schema(), &args, "arguments")
    }

    #[test]
    fn the_tools_are_well_formed() {
        let mut names: Vec<&str> = all().iter().map(|t| t.name).collect();
        assert!(names.iter().all(|n| n.bytes().all(|b| b.is_ascii_lowercase() || b == b'_')));
        names.sort();
        names.dedup();
        assert_eq!(names.len(), all().len());
        for t in all() {
            let path = match t.action {
                Action::Read(p) | Action::Post(p) => p,
                _ => continue,
            };
            // Every place in a path has a required argument, which is an id.
            for (i, _) in path.match_indices('{') {
                let name = path[i + 1..].split('}').next().unwrap();
                let (_, required, schema) = t.arguments.iter().find(|a| a.0 == name).unwrap();
                assert!(required & (schema["format"] == "uuid" || schema["type"] == "integer"), "{}", t.name);
            }
            crate::validate_path(&fill(path, &json!({ "id": ID }).as_object().unwrap().clone()).0).unwrap();
        }
    }

    /// What must never be reachable, by path: a tool added later that touches one fails here.
    #[test]
    fn nothing_irreversible_or_about_the_app_is_offered() {
        for t in all() {
            let path = match t.action {
                Action::Read(p) | Action::Post(p) => p,
                _ => continue,
            };
            for never in ["/accounts/{id}/delete", "/logout", "/username/remove", "badge", "/public-stories", "/stories/{id}", "/bots/{id}/delete", "/queue/", "/push", "/media"] {
                assert!(!path.contains(never) || path == "/v1/admin/badges", "{} {path}", t.name);
            }
        }
        for never in ["key", "password", "unlock", "update_app", "mcp", "activity", "token"] {
            assert!(all().iter().all(|t| !t.name.contains(never)), "{never}");
        }
    }

    #[test]
    fn arguments_are_checked() {
        assert!(ok("get_stats", json!({})).is_ok() && ok("get_stats", json!({ "days": 7 })).is_ok());
        for bad in [json!({ "days": 0 }), json!({ "days": "7" }), json!({ "days": 366 }), json!({ "x": 1 }), json!([]), json!({ "days": null })] {
            assert!(ok("get_stats", bad.clone()).is_err(), "{bad}");
        }
        assert!(ok("get_deletion_reasons", json!({ "days": 90, "limit": 100, "offset": 20 })).is_ok());
        for bad in [json!({ "days": 366 }), json!({ "limit": 101 }), json!({ "offset": -1 }), json!({ "account": ID })] {
            assert!(ok("get_deletion_reasons", bad.clone()).is_err(), "{bad}");
        }
        assert!(ok("get_account", json!({ "id": ID })).is_ok());
        for bad in ["../../x", "", "0b6c8a52-3c1e-4f0e-9a43-2d4f7d1e8b1/", "0b6c8a52/3c1e-4f0e-9a43-2d4f7d1e8b11"] {
            assert!(ok("get_account", json!({ "id": bad })).is_err(), "{bad}");
        }
        assert!(ok("get_account", json!({})).unwrap_err().contains("missing"));
        assert!(ok("get_report", json!({ "id": -1 })).is_err());
        assert!(ok("list_reports", json!({ "status": "open" })).is_ok() && ok("list_reports", json!({ "status": "x" })).is_err());
        let set = |s: Value| ok("change_server_settings", json!({ "settings": s }));
        assert!(set(json!({ "pow_bits": 22, "registration_enabled": null, "calls_relay_policy": null, "client_min_ios": "", "phone_confirm_enabled": false })).is_ok());
        for bad in [json!({}), json!({ "pow_bits": 29 }), json!({ "sfu_configured": true }), json!({ "registration_enabled": 1 }), json!({ "calls_relay_policy": "x" }), json!({ "phone_confirm_number": "+15550000000" }), json!({ "phone_confirm_number": null })] {
            assert!(set(bad.clone()).is_err(), "{bad}");
        }
        assert!(ok("block_username", json!({ "pattern": "x", "release": true })).is_err(), "taking names away is not offered");
        assert!(ok("send_notice", json!({ "target": "all", "title": "a", "body": "b" })).is_err());
        assert!(ok("send_notice", json!({ "target": "*", "title": "a", "body": "b" })).is_ok());
    }

    #[test]
    fn requests_are_built_from_the_arguments() {
        let args = json!({ "id": ID.to_uppercase(), "reason": "spam & more" });
        let (path, rest) = fill("/v1/admin/accounts/{id}/ban", args.as_object().unwrap());
        assert_eq!((path.as_str(), Value::Object(rest)), (format!("/v1/admin/accounts/{ID}/ban").as_str(), json!({ "reason": "spam & more" })));
        let q = json!({ "query": "a b&limit=1+#é", "limit": 5 });
        let p = with_query("/v1/admin/accounts".into(), q.as_object().unwrap());
        assert!(p.contains("query=a%20b%26limit%3D1%2B%23%C3%A9") && p.contains("limit=5"), "{p}");
        assert!(crate::validate_path(&p).is_ok());
    }
}
