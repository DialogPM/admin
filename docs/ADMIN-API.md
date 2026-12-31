# Admin API

Operator API of the Dialog server (`server-rs`), used by the Dialog Admin desktop app (this repository; the server is [DialogPM/backend](https://github.com/DialogPM/backend)).
All routes are under `/v1/admin`, served on the normal listener (behind Caddy); there is no
extra port.

**What it never reveals.** The server has no message content, so neither does the API, with one
exception: the messages a user chose to send with an abuse report (`GET /reports/{id}`). It
never reveals who talks to whom (no envelope sources or destinations, no group membership,
no contact data) and never IP addresses (the server does not log them, and the log endpoint
masks anything that looks like one). It exposes only operational and moderation data:
counts, settings, reports, and per-account moderation details (number, username, devices'
platform and timestamps; device names are encrypted and never returned), and what the files
an account uploaded take up (kind, size and times; never a name, a type, a recipient or the
id under which a file is fetched). Of the stories people post for their contacts it says that an
account posted one, its kind and when; never what it says or who received it. Public stories are
public, and shown.

Code, in the server: `server-rs/src/admin/` (`auth.rs` signatures, `mod.rs` handlers, `moderation.rs`
ban/unban/logout, `attachments.rs` stored files, `stories.rs` stories, `logbuf.rs` log ring), `src/metrics.rs` (counters), `src/settings.rs`
(runtime settings). Smoke test: `server-rs/tools/admin_smoke.py`.

## Enabling

| Variable | Meaning |
|---|---|
| `CHATAPP_ADMIN_PUBLIC_KEYS` | Comma-separated Ed25519 public keys, standard base64 with padding (32 bytes each). **Unset or empty: every `/v1/admin/*` path answers 404** (`{"error":"not_found"}`), exactly like an unknown path. An invalid key is a startup error. |
| `CHATAPP_BACKUP_STATUS_FILE` | Optional path (inside the container) of a JSON file `{"last_at": <unix ms>, "size_bytes": <n>}` written by the backup script; shown as `backup` in the overview. |
| `CHATAPP_NOTICE_MEDIA_MAX_MB` | Largest video of a notice, in MiB (1–1024, default 200). Reported to the admin app as `media_max_bytes` by `GET /v1/admin/notices`. |
| `CHATAPP_COMMIT` | Optional commit shown in the overview; otherwise the content of `/app/DEPLOYED_COMMIT` if that file exists; otherwise `null`. |

The server stores no admin secret: only public keys. The private keys stay with the admin
app. Several keys may be listed (one per admin/device); removing a key from the list and
restarting revokes it.

## Authentication

Every request carries four headers:

| Header | Value |
|---|---|
| `X-Admin-Key` | the signer's public key, standard base64 (must be one of `CHATAPP_ADMIN_PUBLIC_KEYS`) |
| `X-Admin-Timestamp` | current time, unix **milliseconds**, decimal digits only |
| `X-Admin-Nonce` | 16–64 characters from `[A-Za-z0-9_-]`, fresh for every request |
| `X-Admin-Signature` | standard base64 of the 64-byte Ed25519 signature (RFC 8032, pure Ed25519) |

The signature covers this UTF-8 string (fields joined with `\n`, no trailing newline):

```
"dialog-admin-v1" \n METHOD \n PATH_WITH_QUERY \n TIMESTAMP \n NONCE \n hex(sha256(body))
```

* `METHOD`: upper case (`GET`, `POST`, `PUT`).
* `PATH_WITH_QUERY`: the request target exactly as sent on the wire, e.g.
  `/v1/admin/accounts?query=abc&limit=20` (same percent-encoding, same parameter order; no
  scheme or host). Sign the string you put in the URL, do not re-encode it afterwards.
* `TIMESTAMP` / `NONCE`: exactly the header values.
* `hex(sha256(body))`: lower-case hex of the SHA-256 of the raw body bytes. Empty body (all
  GETs, bodiless POSTs): `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`.

One request differs in when this is checked, not in what is signed:
`PUT /v1/admin/notices/media/{sha256}` has the hash of its body in its path. The server verifies
the signature over that hash before it reads the body, and then the body against the hash. (Its
body may be hundreds of megabytes, and the admin public keys are public: nothing that size is
read from someone who only knows them.) The timestamp is checked when the upload begins.

The server rejects the request with **401** `{"error":"unauthorized","message":"unauthorized"}`
when a header is missing or malformed, the key is not listed, `|server time − timestamp| >
60 s`, the signature does not verify (strict verification), or the nonce was already used
with that key in the last 5 minutes. A rejected request does not consume its nonce. After
20 failed attempts per minute (all clients together) further failures answer **429**
`{"error":"rate_limited"}` with `Retry-After`; correctly signed requests are never
throttled. Keep the client clock in sync (NTP).

Every accepted request is logged at INFO with method, path (without query string) and the
key fingerprint (first 8 bytes of SHA-256(public key), hex); bodies are never logged.

Admin requests are not retried server-side on database deadlocks (the nonce is single use);
a 500 may be retried by the client with a new nonce.

**CORS.** While the admin API is enabled, `OPTIONS` preflights on `/v1/admin/*` answer 204
with `Access-Control-Allow-Origin: *` and allow the `X-Admin-*` and `Content-Type`
headers, and admin responses carry `Access-Control-Allow-Origin: *`, so a webview may call
the API directly. (There are no cookies or ambient credentials; the signature is the only
authorization.)

### Reference implementation

Rust (`server-rs/src/admin/auth.rs`):

```rust
pub fn sign_admin_request(sk: &ed25519_dalek::SigningKey, method: &str, path_with_query: &str,
                          ts: i64, nonce: &str, body: &[u8]) -> String {
    use ed25519_dalek::Signer;
    let msg = format!("dialog-admin-v1\n{method}\n{path_with_query}\n{ts}\n{nonce}\n{}",
                      hex::encode(sha2::Sha256::digest(body)));
    base64::engine::general_purpose::STANDARD.encode(sk.sign(msg.as_bytes()).to_bytes())
}
```

Python (`server-rs/tools/admin_smoke.py`, `cryptography` package):

```python
def sign_admin_request(sk, method, path, ts, nonce, body):
    msg = "dialog-admin-v1\n%s\n%s\n%d\n%s\n%s" % (method, path, ts, nonce, hashlib.sha256(body).hexdigest())
    return base64.b64encode(sk.sign(msg.encode())).decode()
```

### Worked example

Checked by the unit test `admin::auth::tests::worked_example` (and independently with Python
`cryptography`). **This key is public: never configure it on a real server.**

* Private key seed (32 bytes): `000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f`
* Public key (`X-Admin-Key`): `A6EHv/POEL4dcN0Y50vAmWfk1jCbpQ1fHdyGZBJVMbg=`
* Fingerprint (logs): `56475aa75463474c`

Example 1: `GET /v1/admin/accounts?query=abc&limit=20`, timestamp `1790000000000`, nonce
`0123456789abcdef`, empty body. Signed string:

```
dialog-admin-v1
GET
/v1/admin/accounts?query=abc&limit=20
1790000000000
0123456789abcdef
e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
```

`X-Admin-Signature: Lv+e12xoXB4MjXPbKaOBr/E00DxX1wtfNT5IjT/imxwzYfbeOCLrmJ3wAb1a8WPqGW85ALlOMERdy1wjFvXvBA==`

Example 2: `POST /v1/admin/accounts/0b6c8a52-3c1e-4f0e-9a43-2d4f7d1e8b11/ban`, timestamp
`1790000000000`, nonce `nonce_example_0002`, body (17 bytes, exactly) `{"reason":"spam"}`.
Signed string:

```
dialog-admin-v1
POST
/v1/admin/accounts/0b6c8a52-3c1e-4f0e-9a43-2d4f7d1e8b11/ban
1790000000000
nonce_example_0002
0239caecc27b45b72235ca016a0f4bfdb7c5a718d30d32e64cb8804f63d68a16
```

`X-Admin-Signature: jvGyG9VLxrl9DqRfX5DsCdJb65YP73+z9YH2T/56l+uui8P46e/Umvb/YeHTPe16Zm8UjWtQK6fjEFCpjZkxBg==`

## Conventions

* JSON in and out; send `Content-Type: application/json` with bodies (max 64 KiB).
* Times are unix milliseconds; dates are UTC.
* Errors use the server's format: `{"error": "<code>", "message": "<text>"}` — 400
  `bad_request` (validation), 401 `unauthorized`, 404 `not_found` (unknown account/report,
  or admin API disabled), 413 `payload_too_large`, 429 `rate_limited`, 500 `internal`.
* Account ids are UUIDs (lower case).

## Endpoints

### GET /v1/admin/overview

Database aggregates are cached for 10 s (ban/unban/resolve clear the cache).

```json
{
  "server":   {"version": "1.0.0", "commit": "abc1234" | null, "started_at": 1790000000000, "uptime_s": 3600, "name": "Dialog"},
  "accounts": {"total": 120, "new_24h": 3, "new_7d": 11, "banned": 1, "aliases": 14, "with_aliases": 9,
               "with_phone": 23, "with_phone_discoverable": 21},
  "devices":  {"total": 190, "active_1h": 35, "active_24h": 80, "active_7d": 140, "online_now": 42},
  "messages": {"queued_envelopes": 530, "queued_bytes": 1048576, "oldest_queued_at": 1789990000000 | null},
  "storage":  {"attachments_count": 900, "attachments_bytes": 734003200, "vault_bytes": 52428800},
  "database": {"size_bytes": 209715200},
  "system":   {"load_avg": [0.12, 0.2, 0.18], "mem_total_bytes": 8e9, "mem_available_bytes": 5e9,
               "disk_total_bytes": 8e10, "disk_available_bytes": 5e10, "cpus": 4,
               "cpu_percent": 3.2 | null, "process_cpu_percent": 0.1 | null},
  "features": {"registration_enabled": true, "pow_bits": 20, "push_enabled": true, "voip_push_enabled": false,
               "turn_enabled": true, "sfu_enabled": false, "groups_v2": false, "max_devices": 6},
  "key_transparency": {"log_size": 120, "last_sequenced_at": 1789999000000 | null},
  "moderation": {"open_reports": 2, "banned_accounts": 1},
  "backup": {"last_at": 1789990000000, "size_bytes": 123456789} | null
}
```

`accounts.aliases`: how many aliases exist in all; `accounts.with_aliases`: how many accounts
have at least one. `accounts.with_phone`: how many have a verified phone number (by SMS or by message);
`accounts.with_phone_discoverable`: how many of those can be found by it. Servers from before omit both.

* `online_now`: open WebSockets.
* `system`: Linux `/proc/loadavg`, `/proc/meminfo` and `statvfs("/")` as seen from the
  container (host load and memory; the disk holding the container's root filesystem). On
  other systems all fields are `null` except `cpus`.
* `features.groups_v2`: whether clients create new groups as private v2 groups by default
  (`CHATAPP_GROUPS_V2_DEFAULT`).
* `key_transparency.last_sequenced_at`: timestamp of the newest log entry (the account's
  creation time recorded in the leaf); `null` for an empty log.
* `backup`: from `CHATAPP_BACKUP_STATUS_FILE`; `null` when unset, missing or not JSON.

### GET /v1/admin/stats?days=30

`days` 1..365 (default 30). One entry per UTC day, oldest first, today last; missing days are
zeros.

```json
{"days": [{"date": "2026-10-02", "registrations": 2, "new_devices": 3, "envelopes_sent": 140, "attachments_uploaded": 5,
           "calls_started": 12, "active_accounts": 21, "call_sessions": 19, "call_accounts": 6, "call_sessions_top": 7,
           "group_sends": 31, "group_envelopes": 88, "attachment_bytes": 7340032, "connections_peak": 14,
           "bot_messages": 40, "bot_user_messages": 12, "bot_callbacks": 3, "bot_starts": 1, "bots_sending": 2, "bot_users": 5,
           "accounts_deleted": 1, "accounts_deleted_inactive": 0, "accounts_deleted_self": 1}]}
```

* `accounts_deleted`: accounts deleted that day, by their owner, by the operator or for
  inactivity (`accounts_deleted_inactive` is that last part). Read from the numbers deleted
  accounts leave behind, so past days are there too; an account restored since is not counted.
* `accounts_deleted_self`: accounts their owner deleted from the app that day (`DELETE
  /v1/account`), counted when it happens: zero for the days before the server counted it.
* `calls_started`: call offers, one per call (the server sees neither answers nor durations).
  Most offers arrive by sealed sender, so the server does not know who placed them.
* `active_accounts`: accounts that connected at least once that day.
* `call_sessions`: times an app asked for the call servers (`GET /v1/calls/ice`, or
  `POST /v1/calls/session` when it still had them), which it
  does when its account starts a call, accepts one or joins a group call.
  `call_accounts`: the distinct accounts among them. `call_sessions_top`: the most sessions a
  single account had. Together they tell one busy account from many (12 sessions, 2 accounts,
  top 11) without naming any: the per-account counts of the day live only in the server's
  memory, under a hash keyed at random at each start, and are dropped when the day ends; only
  these three totals are written. A restart forgets the day so far: an account may then count
  twice in `call_accounts` and `call_sessions_top` restarts from the stored value.
* `group_sends`: sends to a group (`POST /v1/groups/{id}/messages`, both group kinds), one per
  request whatever it carries: the server cannot tell a message from a reaction, a receipt or
  a typing notice. `group_envelopes`: the envelopes of those sends (one per recipient device),
  a part of `envelopes_sent`; the rest is 1:1 traffic, which also carries the copies for the
  sender's other devices and the group keys handed to each member. Which group is not kept.
* `attachment_bytes`: bytes of the attachments whose upload completed that day (encrypted and
  padded, as stored; avatars included). Not backfilled: zero before the server counted it.
* `connections_peak`: the most devices connected at the same time that day (a device, not an
  account; devices that stay connected over midnight count for the new day too).
* Bots (docs/API.md, Bot API), all zero before the server counted them:
  * `bot_messages`: messages bots sent to people and the server accepted (`sendMessage`,
    `sendPhoto`, and the owner's test message from the apps, which goes the same way and
    cannot be told apart). One per message, not per recipient device.
  * `bot_user_messages`: text messages people wrote to bots. The `/start` the server itself
    hands the bot at a start is not one. `bot_callbacks`: buttons of bot messages pressed.
  * `bot_starts`: chats started for the first time (a person and a bot with no chat before);
    starting again after a stop is not counted.
  * `bots_sending`: distinct bots among `bot_messages`. `bot_users`: distinct accounts that
    wrote to a bot, pressed a button or started one (again or for the first time). As with
    `call_accounts`, which bots and which accounts lives only in memory, under a hash keyed
    at random at each start, until the day ends; a restart may count one twice that day.
  * Nothing is stored per bot or per account for this. `GET /bots` already shows, per bot,
    how many people have it started and how many updates wait for its script.

Counted in memory and written to the `daily_stats` table once a minute (and on each stats
request / shutdown); no large table is scanned. `envelopes_sent` counts accepted envelopes
(one per destination device; 1:1, sealed, group and online-only). The migration backfills
`registrations`, `new_devices` and `attachments_uploaded` from existing rows (devices and
attachments only as far as they still exist).

### GET /v1/admin/deletion-reasons?days=30&limit=50&offset=0

Why people deleted their accounts: what they answered in the app (`DELETE /v1/account`,
docs/API.md). `days` 1..365 (default 30), `limit` 1..100 (default 50).

```json
{"days": 30, "keep_days": 365, "deleted": 12, "no_reason": 4,
 "reasons": [{"reason": "not_using", "count": 3}, {"reason": "contacts_not_here", "count": 4}, …],
 "comments": {"total": 2, "items": [
   {"date": "2026-12-29", "reason": "missing_feature", "comment": "polls", "system": "android", "age_from_days": 30}]}}
```

* `deleted`: accounts their owner deleted in the period (the sum of `accounts_deleted_self` above).
  `no_reason`: those without an answer that was understood, mostly from older apps.
* `reasons`: every reason, always in the same order, zeros included.
* `comments`: the answers with something written, the newest day first; within a day the order is
  random. `total` counts them over the period. The text is what a stranger typed: show it as plain
  text.
* `system`: as in `GET /v1/admin/platforms`. `age_from_days`: how old the account was, as the first
  day of a range: 0, 1, 7, 30, 90 or 365 (open).
* No account is named, and none is kept with an answer. Answers are deleted after 12 months.

### GET /v1/admin/countries?days=30

`days` 1..365 (default 30). Where the accounts connect from, as daily totals.

```json
{"enabled": true, "days": 30, "attribution": "IP Geolocation by DB-IP (https://db-ip.com)",
 "items": [{"country": "RO", "active_today": 9, "active_days": 240, "registrations": 31,
            "systems": {"android": 130, "ios": 40, "windows": 35, "macos": 20, "linux": 10, "desktop": 5, "other": 0}}]}
```

* `enabled`: false without a country database (`CHATAPP_GEOIP_DB`, `scripts/geoip-update.sh`);
  nothing is counted then.
* `country`: ISO 3166-1 alpha-2, `ZZ` for an address the database does not cover. Sorted by
  `active_days`.
* `active_today`, `active_days`: accounts counted at their first connection of a UTC day, today
  and summed over the period (an account active on 5 days counts 5 times). `registrations`:
  accounts created.
* `systems`: `active_days` split by the system of the device the account first connected with
  that day, always the seven groups of `/platforms`. Counted since the server version that
  added it, so it can add up to less than `active_days`.

The country is looked up from the address of the connection, in memory, in a local file (no
service is asked) and added to that day's totals in `daily_stats` (`active:<CC>`, `reg:<CC>`,
`sys:<CC>:<system>`). Neither the address nor the country is stored with an account, a device
or a log line; VPN and Tor users appear where their exit is. On a small server a total of 1
can still point at one person for whoever knows the other statistics: treat them as
operational data.

### GET /v1/admin/platforms?days=30

`days` 1..365 (default 30), the same UTC days as `/stats`. Where the accounts are: devices and
accounts per platform.

```json
{
  "days": 30,
  "active_accounts": 412,
  "items": [
    {"platform": "android", "devices": 520, "new_devices": 61, "active_devices": 402, "active_accounts": 371},
    {"platform": "ios", "devices": 0, "new_devices": 0, "active_devices": 0, "active_accounts": 0}
  ]
}
```

* `items`: always the seven groups, in this order: `android`, `ios`, `windows`, `macos`,
  `linux`, `desktop`, `other`; zeros for a group without devices.
  * `desktop`: desktop devices whose app has not told its system yet (older than the `os`
    parameter of the delivery socket, docs/API.md section 8). They move to `windows`, `macos`
    or `linux` at their first connection with a newer app.
  * `other`: `web` and `cli` devices.
* `devices`: devices linked now. `new_devices`: those linked in the period (`created_at`) that
  are still linked, so the sum can be lower than `new_devices` of `/stats`, which counts every
  link. `active_devices`: those seen in the period (`last_seen_at`).
* `active_accounts` of an item: accounts with a device of that platform seen in the period.
  An account with two Android phones counts once for `android`; an account with a phone and a
  computer counts for both, so the items add up to more than the top-level `active_accounts`
  (accounts seen in the period, each once).

Computed from the `devices` table at each request (no daily history: a removed device or a
deleted account leaves the counts). What the server holds for this is the device's `platform`
(sent at registration, login and linking) and, for a desktop, one of the words `windows`,
`macos`, `linux`; no version of the system, no model and no user agent.

### GET /v1/admin/groups?days=30

`days` 1..365 (default 30), the same UTC days as `/stats`; it only sets the length of
`series`. How many groups exist, how many of them are new and how large they are.

```json
{
  "days": 30,
  "total": 141, "new_today": 2, "new_7d": 9, "new_30d": 31,
  "kinds": [
    {"kind": "v1", "total": 23, "new_today": 0, "new_7d": 0, "new_30d": 0,
     "sizes": [{"min": 0, "max": 1, "groups": 2}, {"min": 2, "max": 2, "groups": 6},
               {"min": 3, "max": 5, "groups": 9}, {"min": 6, "max": 10, "groups": 4},
               {"min": 11, "max": 50, "groups": 2}, {"min": 51, "max": null, "groups": 0}]},
    {"kind": "v2", "total": 118, "new_today": 2, "new_7d": 9, "new_30d": 31, "sizes": [ … ]}
  ],
  "series": [{"date": "2026-12-05", "v1": 0, "v2": 2}]
}
```

* `kinds`: always both, in this order. `v1`: groups whose member list is on the server
  (`chat_groups`); `v2`: private groups (`groups_v2`, docs/ZKGROUP-DESIGN.md), whose members
  the server holds only as ciphertexts. The top-level numbers add the two up.
* `total`: groups that exist now. `new_today`, `new_7d`, `new_30d`: of those, the ones created
  in the current UTC day and in the last 7 and 30 UTC days (today included).
* `sizes`: groups by number of members (member rows; pending invitations of a private group
  are not members), always these six ranges; `max: null` is "or more".
* `series`: one entry per day of the period, oldest first: the groups created that day.

Counts only, computed at each request from the creation time and the member rows of the group
tables. No group id, name (the server has none it can read), member, creator or membership of
an account is read or returned by this endpoint (the list below names creators and members), and nothing new is stored. There is no history: a group
deleted since (its last member left, or its account was deleted) leaves every number, the past
days of `series` included.


### GET /v1/admin/groups/list?query=&filter=all&limit=50&offset=0

The classic (v1) groups, newest first, with what the server holds about each. `filter`: `all`
(default), `public` (groups with a public name) or `link` (groups with an invite link). `limit`
1..100 (default 50), `offset` from 0. `query` (at most 64 characters) keeps the groups that
match any of: part of a public name (`@` optional), the start of a group id (4 or more
characters), or a member's account number or username. 400 for a query that is none of these.

```json
{
  "total": 32,
  "items": [
    {"id": "…", "created_at": 1765000000000, "created_by": "…",
     "creator_number": "1234567890123456", "creator_username": "ana",
     "public_name": "dialog_news", "invite_link": true, "invite_approval": false,
     "members": 7, "admins": 1, "last_joined_at": 1765400000000,
     "last_message_at": 1765412340000, "join_requests": 0, "bans": 0,
     "only_admins_send": true, "only_admins_edit": true,
     "disappearing_seconds": 0, "hide_members": false}
  ]
}
```

* `creator_number`, `creator_username`: null once the creator's account is deleted.
* `public_name`: the name the admins published the group under (`PUT /v1/groups/{id}/public`),
  null for a group that is not public.
* `invite_link`: whether the group has an invite link now; `invite_approval`: whether joining
  with it needs an admin's approval. `join_requests`: requests waiting; `bans`: accounts
  removed and barred from coming back.
* `last_joined_at`: when the newest of the current members joined, null for an empty group.
* `last_message_at`: the minute (its start, in ms) a member last sent a message to the group,
  null when none was sent since the server began recording it (a group stays null until its
  first message after the update). Only the time is kept, never who sent it; it is written at
  most once a minute per group. Typing indicators do not count; anything else a member's app
  sends to the whole group (a reaction, an edit, a deletion) does, since the server cannot tell
  it from a message.

What is not here because the server cannot read it: the group's name, description and
picture (end-to-end encrypted with the group's key) and every message. A call link is a group
with an invite link and cannot be told apart. Private (v2) groups are not listed: the server
holds their members only as ciphertexts.

### GET /v1/admin/groups/{id}

One group: the fields of the list, plus `member_list`, the members oldest first (at most
1000), each `{"account_id", "number", "username", "role": "admin"|"member", "joined_at",
"banned_at"}`. 400 for a malformed id, 404 for an unknown group. This is the one place of the
admin API that names the members of a group; the account detail still returns no groups.

### GET /v1/admin/attachments/summary?days=30

What the stored attachments take up. Read only, like the two endpoints below; all three use
only what the `attachments` table already holds (who uploaded, the kind, the size, the
times). The server has no file name, type, recipient or content: attachments are encrypted on
the device. Nothing can be downloaded or deleted through the admin API.

```json
{
  "ttl_days": 30, "unfinished_hours": 24,
  "stored":     {"files": 1076, "bytes": 3006477107},
  "unfinished": {"files": 3, "bytes": 5242880},
  "accounts": 212,
  "kinds": {"message": {"files": 870, "bytes": 2986344448}, "avatar": {"files": 206, "bytes": 20132659}},
  "sizes": [{"from": 0, "to": 1048576, "files": 801, "bytes": 310378496},
            {"from": 1048576, "to": 10485760, "files": 236, "bytes": 734003200}, …,
            {"from": 104857600, "to": null, "files": 4, "bytes": 629145600}],
  "days": [{"date": "2026-12-05", "files": 41, "bytes": 96468992}, …]
}
```

* `stored`: the uploaded files; `kinds` and `sizes` split them (`from` ≤ size < `to` bytes;
  the ranges are under 1 MB, 1–10, 10–50, 50–100 and over 100 MB).
* `unfinished`: uploads that were started and never completed, with the size they announced;
  the cleanup job removes them `unfinished_hours` after they were started.
* `accounts`: accounts with at least one uploaded file.
* `days` (`days` parameter, 1–365, default 30): the files **still stored**, by the UTC day
  they were uploaded. Message attachments are removed `ttl_days` after they were created
  (`CHATAPP_ATTACHMENT_TTL_DAYS`), so older days show only the avatars that remain; for what
  was uploaded on a day, whether it still exists or not, see `attachments_uploaded` and
  `attachment_bytes` in `/stats`.

### GET /v1/admin/attachments/accounts?limit=20&offset=0

The accounts by the space their uploaded files take, largest first (`limit` 1–100).

```json
{"total": 212,
 "items": [{"account_id": "…", "number": "123456789", "username": "ana" | null,
            "files": 57, "bytes": 912261120, "largest": 209715200,
            "first_at": 1788000000000, "last_at": 1789999000000}]}
```

`first_at` / `last_at`: when the oldest and the newest of the files still stored were
uploaded.

### GET /v1/admin/attachments?limit=50&offset=0&sort=date&order=desc&account=…&kind=…&state=…

The stored files, one page at a time (`limit` 1–100).

* `sort`: `date` (when the upload was started; default) or `size`; `order`: `desc` (default)
  or `asc`.
* `account`: only the files of this account id; `kind`: `message` or `avatar`; `state`:
  `uploaded` or `unfinished`. `total` is the number of files that pass the filters.

```json
{"total": 1079,
 "items": [{"account_id": "…", "number": "123456789", "username": "ana" | null,
            "kind": "message", "size": 2097152, "state": "uploaded",
            "created_at": 1789999000000, "uploaded_at": 1789999004000 | null,
            "expires_at": 1792591000000 | null}]}
```

`expires_at`: when the cleanup job removes the file: an unfinished upload `unfinished_hours`
after `created_at`, a message attachment `ttl_days` after it; `null` for an avatar, which
no job removes (its row goes away with the account). The id under which a file is fetched
is not returned. The list shows when an account uploaded files and how large they were, but
not to whom they went: an attachment is not tied to a conversation or a recipient on the
server.

Sorting by size or by date over all files reads the whole table (it has no index on `size`
or on `created_at` alone); the table holds only the last `ttl_days` days of message files and
the avatars, so this stays small. The `account` filter uses the owner index.

### Stories

What people post for their contacts is end-to-end encrypted; the apps only tell the server that the
account posted a story and of which kind (docs/API.md, "Story reports"). The server adds the day, not the
time. That is kept 90
days, and goes with the account when it is deleted. Apps from before this, and servers with stories off,
report nothing, so the numbers begin when both are updated. A server without these endpoints
answers 404; the panel then has no Stories page.

**GET /v1/admin/stories?days=30** (1..90) →

```json
{"days": 30, "keep_days": 90, "enabled": true, "public_max_ttl_seconds": 604800,
 "total": 41, "authors": 12,
 "private": {"text": 20, "photo": 15, "link": 3}, "public": {"text": 2, "photo": 1, "link": 0},
 "series": [{"date": "2026-12-29", "private": {"text": 1, "photo": 2, "link": 0},
             "public": {"text": 0, "photo": 0, "link": 0}, "authors": 3}]}
```

`authors`: distinct accounts, of the period and of each day (UTC; every day is there). `link`: a text
story that is only a link. `enabled`: the setting `stories_enabled`.

**GET /v1/admin/stories/authors?days=30&limit=50&offset=0** (`limit` 1..100) →
`{"total", "items": [{"account_id", "number", "username", "public_stories", "stories", "public", "last_at"}]}`,
those with the most stories first. `stories`: all in the period, `public` of them for everyone;
`public_stories`: the account may post those now. `last_at`: the day of the last one (its midnight UTC, ms).

**GET /v1/admin/stories/public** →
`{"items": [{"id", "account_id", "number", "username", "kind", "text", "link", "views", "created_at", "expires_at", "shown"}]}`,
the public stories that have not ended, newest first. `views`: how many accounts saw it; which ones is
not shown to anyone. `shown` is false when the account is no longer allowed or is banned: the apps do not get it.

**POST /v1/admin/stories/{id}/delete** → **204** (`404` when there is none). Deletes a public story and
its photo; it disappears from the connected apps at once and from the others when they connect.

**POST /v1/admin/accounts/{id}/public-stories/allow** and **…/disallow** → **204** (`404` for an unknown
account). No body. Lets the account post public stories, or stops it; its current ones are then
not shown any more.

### GET /v1/admin/reports?status=open&limit=50&offset=0

`status`: `open` (default), `resolved` or `all`; `limit` 1..500 (default 50); `offset` ≥ 0.
Newest activity first (`updated_at`).

```json
{
  "total": 3,
  "items": [{
    "id": 7, "created_at": 1789990000000, "updated_at": 1789995000000,
    "reporter_account_id": "…uuid…", "reported_account_id": "…uuid…",
    "reported_number": "4155550123456789" | null,
    "reason": "spam" | null, "comment": "Keeps sending links" | null,
    "message_count": 12, "envelope_count": 2, "report_count": 1,
    "status": "open" | "resolved", "resolved_at": null,
    "resolution": "dismissed" | "banned" | null, "note": null
  }]
}
```

`reported_number` is null when the account was deleted. `reason` is what the reporting
client sent (`POST /v1/report` now accepts an optional `reason`: `spam`, `abuse`,
`harassment`, `illegal`, `other`). `report_count`: how often this reporter reported this
account. A new report from the same reporter reopens a resolved one. `comment`: the reporter's
own words, if any. `message_count`: how many messages of the conversation the reporter chose to
send along (`GET /reports/{id}`); `envelope_count` counts only ids of envelopes, whose content the
server cannot read.
(`report_count`, `updated_at`, `resolution` and `note` are additions to the original contract.)

### GET /v1/admin/reports/{id}

One report: the fields of the list, and

```json
{
  "messages": [{"from_reporter": false, "sent_at": 1789989000000, "kind": "text", "text": "…"}],
  "details_expired": false
}
```

* `messages`: at most 20, oldest first; empty when the reporter sent none. `kind`: `text`, `image`,
  `video`, `audio`, `file` or `other`; `text` is the text or the caption (possibly empty). They are
  what the reporter's app sent (`POST /v1/report`): the server **cannot verify them**.
* `details_expired`: the comment and the messages, if there were any, are past their time. The
  maintenance job erases them 30 days after the report was resolved and at most 90 days after it
  was last made; the report itself stays.

404 for an unknown report. Opening a report that has messages is written to the log (report id and
number of messages, never their content), after the usual line with the admin key.

### POST /v1/admin/reports/{id}/resolve

Body `{"action": "dismiss" | "ban", "note"?: string ≤ 500}` → **204**. `dismiss` marks the
report resolved. `ban` bans the reported account exactly like `POST /accounts/{id}/ban`
(reason = the note, or `"report <id>"`), which also resolves every open report against that
account. 404 for an unknown report.

### GET /v1/admin/accounts?query=…&limit=20&offset=0&active_hours=…&created_since=…&with_phone=1

Without `query`: every account, newest first, a page at a time (`limit` 1..100, default 20;
`offset`), and `total` is the number of accounts that pass the filters.

With `query` (≤ 64 chars): matched as exact account number (16 digits), exact username (with
or without `@`, case-insensitive), account id prefix (≥ 4 hex/`-` characters), or whole
verified phone number with its `+` (`%2B` in the address; spaces, dots, dashes and parentheses
are ignored); anything else is 400. The matches come at once (`offset` is ignored) and `total` is their number.

Filters, alone, together and with or without `query`; they work on what the list already
shows, nothing more is stored for them:

* `active_hours` (1..8760): only accounts with a device seen in the last that many hours
  (`devices.last_seen_at`, the `last_seen_at` of the item; written when a device
  authenticates, at most once a minute, and when its delivery socket closes).
* `created_since` (unix ms, ≥ 0): only accounts created at or after that moment. The panel
  sends the admin's local midnight for "registered today".
* `with_phone` (`1`): only accounts with a verified phone number.

A value outside the bounds is 400.

```json
{"total": 91,
 "items": [{"id": "…uuid…", "number": "4155550123456789", "username": "alice" | null,
            "created_at": 1789000000000, "banned_at": null, "devices": 2,
            "platforms": ["android", "macos"], "aliases": 2, "last_seen_at": 1789999000000,
            "phone": "+40722000000" | null, "discoverable": true,
            "last_active_at": 1789999000000, "inactive_delete_days": 365, "inactive_delete_at": 1821535000000}],
 "filter": {"active_hours": 24, "created_since": null, "with_phone": null}}
```

* `platforms`: the systems of the account's devices, each once, named and ordered as the
  groups of `GET /platforms` (`android`, `ios`, `windows`, `macos`, `linux`, `desktop` for a
  desktop app that has not told its system yet, `other` for web and cli); empty for an account
  without devices.
* `aliases`: how many aliases the account has (more names that lead to it, docs/API.md); the
  names themselves come only with the account detail.
* `phone`: the verified phone number, `null` for none; `discoverable`: whether the account can be
  found by it. Both absent from older servers.
* `last_seen_at`: the most recent `last_seen_at` of its devices (`null` without devices).
* `filter`: the filters that were applied (`null` for one not asked for). A server older than
  the filters ignores the parameters, lists everything and returns no `filter`; one older than
  `with_phone` returns a `filter` without it: that is how a client tells.

* `public_stories`: whether the account may post stories every user sees (below, "Stories");
  absent from older servers.

### GET /v1/admin/accounts/{id}

```json
{
  "id": "…uuid…", "number": "4155550123456789", "username": "alice" | null,
  "created_at": 1789000000000, "banned_at": null, "ban_reason": null,
  "login_approval": false, "totp_enabled": true, "phone": "+40722000000" | null, "discoverable": false,
  "last_active_at": 1789999000000, "inactive_delete_days": 365, "inactive_delete_at": 1821535000000,
  "devices": [{"device_id": 1, "platform": "desktop", "system": "macos", "created_at": 1789000000000, "last_seen_at": 1789999000000}],
  "aliases": [{"alias": "myapp.support", "display_name": "Support for MyApp" | null, "created_at": 1789500000000}],
  "reports_against": 0, "reports_by": 1, "public_stories": false
}
```

`phone`: the verified phone number, `null` for none (absent from older servers). `discoverable`: findable by phone contacts. `last_active_at`: the last time a device of the
account connected. `inactive_delete_days`: the period chosen by the user after which the
account is deleted when none of its devices connects (docs/API.md, "Inactive account
deletion"; 0 = never) and `inactive_delete_at`: when that happens if the account stays away
(`null`: never, also for a banned account, which is kept). The account list returns the same
three fields. `system` of a device: its group as in `GET /platforms` (a desktop by its system
once its app said it, else `desktop`; `other` for web and cli). `aliases`: the account's
aliases, oldest first, each with the display name shown to whoever finds the account through
it; like the username they are public names (anyone who looks one up reaches the account),
but the list shows that they belong to one account, which the apps never show: it is there
for moderation and support. The aliases' links are not returned. No device names, profile, contacts
or groups are returned. 400 for a malformed id, 404 for an unknown account.

### POST /v1/admin/accounts/{id}/ban

Body `{"reason"?: string ≤ 500}` → **204**. Sets `banned_at`/`ban_reason`; all device tokens
are replaced (sessions dropped), push tokens and pending login requests removed, open
reports against the account resolved as `banned`, and its open WebSockets closed at once
(event `{"kind":"account_banned"}`). The banned account cannot log in, link or register
devices (403 `this account has been banned`). Keys, queued messages and group memberships
are kept. Banning again updates the reason.

### POST /v1/admin/accounts/{id}/delete

No body → **204**. Deletes the account for good, exactly as its owner could from the app
(`DELETE /v1/account`), without the password: its devices are signed out and wipe themselves
(event `{"kind":"account_deleted"}`), its queued messages, keys, profile, vault and files are
removed and it leaves its groups. The account number stays retired and the username stays
reserved for a while, as after any deletion. Unlike an account deleted for inactivity, it
cannot be restored with the recovery phrase. 400 for a malformed id, 404 for an unknown
account.

### POST /v1/admin/accounts/{id}/username/remove

Body (optional): `{"block": true}`. Takes the username away from one account, together with
its username link; nothing is kept reserved for it. The account is otherwise untouched (no
ban, no sign-out) and can choose another username. With `block` the removed name is added to
the blocked usernames (as a plain pattern, so its numbered forms are covered too).
→ `{"username":"admin","blocked":true}`. `400` when the account has no username, `404` for
an unknown account.

### POST /v1/admin/accounts/{id}/unban

→ **204**. Clears `banned_at` and `ban_reason`; the account must log in again (its old
tokens were destroyed by the ban).

### POST /v1/admin/accounts/{id}/logout

→ **204**. Unlinks every device, with the same effect as the account deleting them itself:
device rows (and with them their keys, queued envelopes and push tokens) are deleted,
pending login requests removed, and open sockets closed. The account can log in again with
its password.

### Official accounts and notices (operator statements)

"This account is official" and "this comes from the operator" are statements signed with an
admin key and verified by the apps against the operator keys they pinned from `/v1/info`
(docs/API.md, "Operator statements"). The request signature above only authorizes the call;
each statement carries its own signature (`key`: the signing admin key, `signature`: base64
Ed25519 over the string given below). The server checks it, stores it and passes it on.
Keep a copy of the admin key: apps pin the operator keys at their first connection, and
statements signed with a key they did not pin are ignored.

`GET /v1/admin/accounts/{id}` also returns `identity_key` (base64) and
`badge` (`{"label", "issued_at"}` or `null`).

**POST /v1/admin/accounts/{id}/badge** — body `{"label", "issued_at", "key", "signature"}` → **204**.
`label`: 1–40 characters on one line. Signed string:
`dialog-operator-badge-v1\n<account id>\n<identity_key, base64>\n<issued_at, ms>\n<label>`.
`issued_at` must be the current time (±10 minutes). The badge is bound to the identity key:
it is not shown for an account whose key changed.

**POST /v1/admin/accounts/{id}/unbadge** → **204** (`404` when the account has no badge).

**GET /v1/admin/badges** → `{"items":[{"account_id","label","issued_at","number","username"}]}`.

**PUT /v1/admin/notices/media/{sha256}** — uploads the video of a notice about to be published:
the body is the file itself, `{sha256}` its SHA-256 in lower case hex → `{"sha256", "size",
"mime": "video/mp4"}`. `Content-Length` is required. `413` when it is larger than
`CHATAPP_NOTICE_MEDIA_MAX_MB` (answered before the body is read), `400` when the body has another
hash, breaks off or does not begin like an MP4 file (an `ftyp` box; the server does not decode or
convert it). The file goes to the object store under `notices/`, streamed, and is **not
encrypted end to end**: a notice is a public announcement. A file no notice takes within an hour
is deleted.

**POST /v1/admin/notices** — body `{"target", "title", "body", "created_at", "key", "signature", "media"?}`
→ `{"id": n}`. `target`: `*` (everyone) or an account id; `title`: 1–120 characters on one
line; `body`: 1–2000 characters. Signed string:
`dialog-operator-notice-v1\n<target>\n<created_at, ms>\n<hex sha256 of title>\n<hex sha256 of body>`.
With a video, `media`: `{"sha256", "size", "mime", "signature"}`, the three values of the upload
and a second signature by the same key over
`dialog-operator-notice-media-v1\n<target>\n<created_at, ms>\n<hex sha256 of title>\n<hex sha256 of body>\n<hex sha256 of the file>\n<size>\n<mime>`;
`400` when that file was not uploaded before (each notice takes its own upload). The first
signature is the same with and without a video, so apps that know nothing of videos show the
text. Connected apps are told at once (event `operator_notice`); the others fetch it when they
connect. No push notification is sent.

**GET /v1/admin/notices?limit=50&offset=0** → `{"total", "media_max_bytes", "items":[{"id","target","number","title","body","created_at","media","received","read","audience"}]}`, newest first.
`media`: `{"sha256","size","mime"}` or `null`. `media_max_bytes`: the largest video the server takes.
`received`: how many accounts fetched the notice; `read`: how many opened it (an account counts once,
whatever its devices; apps from before this feature only count as received); `audience`: 1 for a
notice to one account, otherwise the number of accounts on the server now. Totals only: the API
does not say which accounts.

**POST /v1/admin/notices/{id}/delete** → **204**. The server stops handing the notice out;
apps that already have it keep it (and its video, if they downloaded it). The video is deleted
from the server.

### GET /v1/admin/usernames

Usernames nobody can take (names that would pass for the service itself, such as `support`
or `admin`) → `{"items":[{"pattern":"support","created_at":…}, …]}`, newest first.

A pattern is a username (3–32 characters `a-z 0-9 _ .`), optionally with `*` at the start
and/or the end:

| pattern | blocks |
|---|---|
| `support` | `support` and the same name with a numeric suffix (`support.01`, `support.1234`) |
| `support*` | every username that starts with `support` |
| `*admin` | every username that ends with `admin` |
| `*support*` | every username that contains `support` |

`PUT /v1/account/username` answers `409 conflict` for a blocked name, as for a taken one.

### GET /v1/admin/usernames/matches?pattern=…

What blocking the pattern would take away →
`{"pattern":"support","count":2,"usernames":["support","support.01"]}` (`pattern` normalized:
lower case, without `@`; at most 20 usernames). `400` for an invalid pattern.

### POST /v1/admin/usernames/block

Body `{"pattern": "support", "release"?: bool}` → `{"pattern":"support","released":2}`.
With `release` (default `true`) the accounts that hold a matching username lose it, together
with their username link; nothing is kept reserved for them. The accounts are otherwise
untouched (no ban, no sign-out) and can choose another username. With `release: false` the
current holders keep their name and only new attempts are refused. Blocking a pattern that
is already blocked is not an error (and releases again). `400` when the pattern matches more
than 5000 accounts.

### POST /v1/admin/usernames/unblock

Body `{"pattern": "support"}` → **204** (`404` when it is not blocked). The name can be taken
again by anyone; nobody gets it back automatically.

### GET /v1/admin/bots?q=…

Bots (API section 22) whose username or name contains `q` (all of them when empty), newest
first, at most 200:

```json
{ "total": 1, "items": [ { "id": "…", "username": "weather_bot", "name": "Weather", "about": "Rain alerts",
  "owner_account_id": "…", "owner_number": "1234567890123456", "created_at": 1730000000000,
  "disabled_at": null, "subscribers": 12, "pending_updates": 0 } ] }
```

`subscribers`: chats started and not stopped. `pending_updates`: what the bot's script has not
collected. The list names the owner, never the subscribers, and no message.

### POST /v1/admin/bots/{id}/disable · POST /v1/admin/bots/{id}/enable

Switches a bot off or back on (204; 404 for an unknown id). While off, its token is refused
(`403`, `"reason": "bot_disabled"`) and nobody can start it or write to it; its name, chats
and token are kept.

### POST /v1/admin/bots/{id}/delete

Deletes the bot as if its owner had: chats and pending updates go with it, its name becomes
free, and the people who had started it are told (204).

### GET /v1/admin/settings · PUT /v1/admin/settings

```json
{
  "registration_enabled": {"value": true, "source": "env"},
  "pow_bits":             {"value": 20, "source": "override"},
  "max_devices":          {"value": 6, "source": "env"},
  "attachment_max_bytes": {"value": 104857600, "source": "env"},
  "inactive_device_days": {"value": 30, "source": "env"},
  "login_replaces_idle_device_hours": {"value": 24, "source": "env"},
  "calls_relay_strangers": {"value": false, "source": "env"},
  "calls_large_enabled":  {"value": false, "source": "env"},
  "calls_prepare_ringing":  {"value": true, "source": "env"},
  "calls_early_candidates": {"value": true, "source": "env"},
  "calls_video_models":     {"value": [{"model": "SM-A12*", "no_vp9": true, "start": "480"}], "source": "override"},
  "calls_echo_models":      {"value": [], "source": "env"},
  "calls_no_capture":       {"value": true, "source": "env"},
  "calls_consent_seconds":  {"value": 30, "source": "env"},
  "default_call_show_caller":    {"value": true, "source": "env"},
  "default_call_system_history": {"value": true, "source": "env"},
  "stories_enabled": {"value": false, "source": "env"},
  "phone_confirm_enabled": {"value": false, "source": "env"},
  "phone_confirm_number": {"value": "", "source": "env"},
  "sfu_configured": false,
  "phone_confirm_verify_token_configured": false,
  "phone_confirm_app_secret_configured": false
}
```

`PUT` takes any non-empty subset, e.g. `{"registration_enabled": false, "pow_bits": 22}`, and
answers **200** with the full object above. Changes apply immediately (no restart) and are
stored in `admin_settings`, which overrides the environment at every startup. `null`
removes an override (back to the env value). Validation (400 on any error, nothing applied):

| Setting | Type | Allowed |
|---|---|---|
| `registration_enabled` | boolean | |
| `pow_bits` | integer | 0..28 (0 = no proof-of-work) |
| `max_devices` | integer | 1..20 |
| `attachment_max_bytes` | integer | 1048576..2147483648 (1 MiB..2 GiB) |
| `inactive_device_days` | integer | 7..365 |
| `login_replaces_idle_device_hours` | integer | 0..8760, default 24 (`CHATAPP_LOGIN_REPLACES_IDLE_DEVICE_HOURS`). A password login to an account at its device limit unlinks the device idle the longest and takes its place, if that device has no open connection and was not used for this many hours (docs/API.md, "Login"). 0 = never: the login answers `409 too_many_devices` |
| `client_latest_desktop`, `client_latest_android`, `client_latest_ios` | string | `major.minor.patch` or `""`: apps older than this offer the update (`client_versions` of `/v1/info`) |
| `client_min_desktop`, `client_min_android`, `client_min_ios` | string | `major.minor.patch` or `""`: apps older than this must update |
| `calls_relay_strangers` | boolean | default `false`. When on, the apps send calls with people who are not the user's contacts through the TURN relay only: a stranger does not learn the user's IP address, at the cost of the relay's bandwidth (`calls_relay_strangers` of `/v1/info`; apps pick it up the next time they connect) |
| `calls_large_enabled` | boolean | default `false` (`CHATAPP_CALLS_LARGE_ENABLED`). When on and a media server is configured (`CHATAPP_SFU_URL`, docs/SFU.md), large group calls go through it: `/v1/info` says `sfu_enabled: true` and `POST /v1/calls/sfu` issues tokens. When off, or without a media server, group calls stay peer to peer and the token endpoint answers 404 |
| `calls_prepare_ringing` | boolean | default `true`. A device that is called opens its connection while it rings (`call_rules.prepare_ringing` of `/v1/info`, as the five below) |
| `calls_early_candidates` | boolean | default `true`. The caller's connection addresses are sent while it rings, only to people whose chat is accepted |
| `calls_video_models` | list | default empty. At most 50 `{"model", "no_vp9", "start"}`: phones that send simpler video. `model`: 1..64 letters, digits, spaces or `-_.,()+/&'`, with an optional `*` at the end for every model that begins so; each once, without regard to case. `no_vp9`: boolean, `false` if absent. `start`: `"720"`, `"480"`, `"360"`, or `null` / absent for as the app decides |
| `calls_echo_models` | list | default empty. At most 50 models, written as above: Android phones that cancel the echo in the app |
| `calls_no_capture` | boolean | default `true`. The apps offer calls without captures; a call already protected stays so when it is turned off |
| `calls_consent_seconds` | integer | 10..120, default 30. Time to agree to a recording in a conference |
| `stories_enabled` | boolean | default `false` (`CHATAPP_STORIES_ENABLED`). People share photo, text and link posts with their contacts for 24 hours (docs/API.md, "Stories"). When off, the apps show no Stories tab, none can be posted, and the server refuses the photo of a new one; stories already sent are still delivered until they end (`stories_enabled` of `/v1/info`; an app asks again on connecting and while connected, when its last answer is 15 minutes old) |
| `phone_confirm_enabled` | boolean | default `false` (`CHATAPP_PHONE_CONFIRM_ENABLED`). Phone numbers can be confirmed by a code the user sends from them (docs/API.md, "Confirmation by inbound message"). Has no effect until there is a number (`phone_confirm_number`) and the message provider's two secrets are set on the server |
| `phone_confirm_number` | string | E.164 (`+15550000000`): the operator's messaging number, to which users send the code. `""` is the same as `null`: back to the env value (`CHATAPP_PHONE_CONFIRM_NUMBER`), which may be none (`""` in the answer). Shown by the apps (`phone_confirm_number` of `/v1/info`, `our_number` of `POST /v1/account/phone/confirm`) |
| `default_call_show_caller` | boolean | default `true`. Default for the apps: the phone's call screen and call notifications show who is calling; off, only the app's name (`defaults.call_show_caller` of `/v1/info`) |
| `default_call_system_history` | boolean | default `true`. Default for the apps: calls appear in the phone's own call history and can be called back from there (`defaults.call_system_history` of `/v1/info`) |

The two `default_*` settings only set what an app does until its user changes that setting on
the device; a change reaches the apps the next time they connect.

`sfu_configured` is not a setting but a read-only fact in both answers (it cannot be sent in
`PUT`): whether the server has a media server configured at all. Without one
`calls_large_enabled` has no effect. `phone_confirm_verify_token_configured` and
`phone_confirm_app_secret_configured` are read-only too: whether
`CHATAPP_PHONE_CONFIRM_VERIFY_TOKEN` and `CHATAPP_PHONE_CONFIRM_APP_SECRET` are set in the
server's environment. Their values are never in an answer. The provider calls
`https://<server>/v1/phone-confirm/webhook`.

`GET /v1/info` reflects the current values.

### GET /v1/admin/security

Counters since the server started (in memory, reset on restart):

```json
{"since": 1790000000000, "failed_auth_logins": 4, "failed_totp": 1,
 "rate_limited": {"login": 3, "dev": 10, "admin_auth": 0}, "failed_admin_auth": 2, "pow_rejected": 0}
```

`failed_auth_logins`: password logins with a wrong number or password. `failed_totp`: wrong
two-step codes (login, enable, disable). `rate_limited`: refused requests per rate-limit
bucket (the first segment of the internal key, e.g. `login`, `prelogin`, `register`, `dev` =
authenticated requests per device, `admin_auth`). `pow_rejected`: registrations refused for
a missing, expired or wrong proof-of-work.

### GET /v1/admin/logs?level=warn&limit=200

`level`: `warn` (warnings and errors, default) or `error`; `limit` 1..1000 (default 200).
Newest first, from an in-memory ring of the last 1000 WARN/ERROR events.

```json
{"items": [{"ts": 1790000000000, "level": "warn", "target": "chatserver::push", "message": "push failed provider=\"fcm\" error=…"}]}
```

Messages are sanitized: IPv4 addresses become `x.x.x.x`, IPv6 addresses `x:x::x`, and runs
of ≥ 32 base64/hex characters (possible tokens) `[redacted]`.

### GET /v1/admin/calls

```json
{"turn_enabled": true, "turn_urls_count": 2, "turn_credentials_issued_24h": 37,
 "voip_push_enabled": false, "push_enabled": true, "pushes_sent_24h": 512, "push_failures_24h": 3}
```

24-hour values are rolling in-memory counters (hourly granularity; reset on restart).

### GET /v1/admin/calls/feedback?days=30

The ratings people gave to calls (`POST /v1/calls/feedback`, docs/API.md), over the last
`days` days (1 to 365). These are totals: the server does not record which account rated,
nor which call. `reports` is how many reports of bad calls (below) were kept over the same
days.

```json
{"days": 30, "total": 6, "average": 4.0, "stars": [1, 0, 0, 2, 3],
 "audio": {"total": 5, "average": 4.6, "stars": [0, 0, 0, 2, 3]},
 "video": {"total": 1, "average": 1.0, "stars": [1, 0, 0, 0, 0]},
 "systems": [{"system": "android", "total": 4, "average": 4.0, "stars": [1, 0, 0, 0, 3]}],
 "versions": [{"system": "windows", "version": "0.2.18", "total": 2, "average": 4.0}],
 "issues": [{"issue": "cut", "count": 0}, {"issue": "echo", "count": 2}],
 "series": [{"date": "2026-12-08", "total": 3, "average": 4.33}],
 "reports": 1}
```

* `stars`: how many ratings of one star (first) to five stars (last). `average`: to two
  decimals, `null` when there are no ratings.
* `systems`: by the system of the device that sent the rating (the names of
  `/v1/admin/platforms`), only those that have ratings.
* `versions`: by system and app version, the most rated first, at most 30.
* `issues`: all nine, in a fixed order (`cut`, `echo`, `silent`, `delay`, `noise`, `frozen`,
  `blurry`, `dropped`, `slow`), with how often each was ticked.
* `series`: one entry per day, oldest first.

### GET /v1/admin/calls/reports?limit=50&before=&system=&issue=&stars=

Reports of bad calls, newest first: one per rating of 3 stars or less that came with
technical statistics (docs/API.md, `POST /v1/calls/feedback`). A report names no account,
device, call, peer or address; its time is the hour it came in (never finer), and reports of
the same hour are in a random order. Kept 90 days, at most the newest 5000 (the maintenance
jobs prune them).

* `limit`: 1 to 200 (default 50).
* `before`: the `next` of the previous page, to get the following (older) one.
* `system`: one of the systems of `/v1/admin/platforms` (`android`, `ios`, `windows`,
  `macos`, `linux`, `desktop`, `other`).
* `issue`: one of the nine issues; only reports where it was ticked.
* `stars`: 1 to 5 (in practice 1 to 3).

Unknown values are refused (400).

```json
{"total": 1,
 "items": [{"id": 4821733156021, "created_at": 1766325600000, "system": "android",
            "version": "1.0.32", "video": false, "stars": 2, "issues": ["slow", "dropped"],
            "stats": {"v": 2, "duration_s": 41, "rtt_p50": 180, "loss_p90": 6.5, "relayed": true,
                      "audio_codec": "opus", "end": "dropped", "role": "caller", "setup_ms": 8400,
                      "ring_ms": 5100, "ice_ms": 3300, "reconnects": 2, "path": "relay",
                      "relay_proto": "tls", "local_cand": "relay", "remote_cand": "srflx",
                      "net": "cellular", "net_changed": true, "device": "Pixel 8", "os": "Android 14"},
            "country": "RO", "asn": 8953, "operator": "Orange Romania Communication S.A."}],
 "next": null}
```

* `id`: random (up to 2^53), not an order of arrival. `created_at`: the hour, ms since 1970, UTC.
* `total`: reports matching the filters (all pages).
* `stats`: the fields the app sent, as checked (docs/API.md lists them; `v` 1 to 3); absent ones
  are left out.
* `country`: from `CHATAPP_GEOIP_DB`; `asn` and `operator` (the network's AS number and
  organisation) from `CHATAPP_GEOIP_ASN_DB`: a CSV of `first,last,asn,name` ranges, the layout
  of the free DB-IP "IP to ASN Lite" file (CC BY 4.0; a header line is skipped, a name with
  commas is quoted). Without the database, `null`. Both are looked up from the address of the
  request in memory; the address is not stored.
* `next`: the `before` of the next page, `null` on the last one.


### GET /v1/admin/transfers?days=30

Direct file transfers (device to device), over the last `days` days (1 to 365, default 30). The
files never reach the server: these are the totals of what the sending apps report
(`POST /v1/transfers/report`, `{"event": "offered" | "accepted" | "done" | "declined" |
"cancelled" | "failed", "size": bytes}`), counted per day. No account, conversation, file name
or exact size is kept; apps from before the report count nothing.

```json
{
  "days": 30,
  "offered": 166, "accepted": 126, "done": 110, "declined": 9, "cancelled": 13, "failed": 10,
  "sizes": [{"size": "10mb", "offered": 77, "done": 58}, {"size": "100mb", "offered": 49, "done": 33},
            {"size": "1gb", "offered": 29, "done": 15}, {"size": "more", "offered": 11, "done": 4}],
  "systems": [{"system": "android", "offered": 83, "done": 55, "failed": 6}],
  "series": [{"date": "2026-12-19", "offered": 7, "done": 5, "failed": 0, "accounts": 4}]
}
```

`sizes` always has the four ranges (up to 10 MB, 100 MB, 1 GB, more) of a transfer's total size;
`systems` only those that offered something; `series` one entry per UTC day, oldest first, where
`accounts` is the number of distinct accounts that offered files that day (counted in memory, so
a restart may count an account twice). `offered` minus the four endings is what is still open
or was never reported.

### GET /v1/admin/retention?weeks=12

How many new accounts still use the service 7 and 30 days after they registered, by week
of registration (Monday to Sunday, UTC), newest first; `weeks` 1 to 52. Computed at request
time from what the server already holds (when each account was created, when any of its
devices last connected, and the day's count of registrations); nothing is recorded for it.

```json
{"weeks": [{"from": "2026-11-23", "to": "2026-11-29", "registered": 26,
            "eligible_7": 26, "retained_7": 8, "eligible_30": 0, "retained_30": 0}],
 "total": {"registered": 195, "eligible_7": 80, "retained_7": 22, "eligible_30": 27, "retained_30": 6}}
```

* `registered`: the accounts registered that week, the ones deleted since included.
* `eligible_7`: those of them registered on days that are more than 7 days old, so that
  every account of the day has had its 7 days. `retained_7`: how many of those connected
  7 days or more after they registered. The rate is `retained_7 / eligible_7`; with
  `eligible_7` 0 it is too early to say. The same for 30.
* An account that was deleted counts as registered and not retained.

### GET /v1/admin/actions?limit=100&before=

What administrators did, newest first (`limit` 1–500; `before`: only rows with a smaller id):

```json
{"actions": [
  {"id": 8, "at": 1790000000321, "key": "56475aa75463474c", "method": "POST",
   "path": "/v1/admin/accounts/<uuid>/ban", "status": 204, "request_id": 7, "mac": "<hex>"},
  {"id": 7, "at": 1790000000300, "key": "56475aa75463474c", "method": "POST",
   "path": "/v1/admin/accounts/<uuid>/ban", "status": null, "request_id": null, "mac": "<hex>"}
 ],
 "chain_ok": true, "more": true}
```

Every accepted request that is not a GET has two rows: one written before it ran (`status` null;
if it cannot be written, the request is not run and answers 500) and one with its HTTP status after,
whose `request_id` is the first one's `id`. A first row without a second is a request whose result was
not recorded (the server stopped, or the client went away). `key` is the fingerprint of the signer's
key. Neither the body, nor the query string, nor an IP address is recorded; the path may hold the
id of an account.

The rows (table `admin_actions`, never changed or deleted by the server) form a chain: each has an
HMAC-SHA256, under a key only the server has, over its fields and the `mac` of the row before.
`chain_ok` says whether the rows of this page continue each other and the row before them, so a
row changed, removed or inserted in the database shows. Rows removed at the end do not break the
chain: to notice that, keep the `id` and `mac` of a newest row elsewhere and look for it later. Whoever
has the server secret as well as the database can write a new chain. A changed `CHATAPP_SERVER_SECRET`
makes the rows from before it fail.

### Notifications (the admin app on a phone)

An administrator chooses, on each phone, which events to be told about. Everything is off until
then. The server sends an Apple push; other systems have no notifications yet.

These requests also carry `X-Admin-Device`: a random id (16–64 characters from `[A-Za-z0-9_-]`)
the app made for itself at its first start and sends with **every** request. The server keeps its
SHA-256 only. It is not covered by the signature and authorizes nothing: it tells the devices of one
admin key apart. A registration belongs to the key that signed and the device that was named, so an
admin reaches only their own. Without the header, or with a malformed one: 400.

| Request | |
|---|---|
| `GET /v1/admin/push` | `{"available": true, "registered": true, "kinds": ["report"], "all_kinds": ["report", "signup", "abuse", "admin_login", "health"], "environment": "production" \| "sandbox" \| null, "token_sha256": "<hex>" \| null}`. `available`: this server has an APNs key. |
| `PUT /v1/admin/push` | `{"token": "<hex APNs device token>", "platform": "ios", "environment": "production" \| "sandbox"}` → 204. Registers this device or replaces its token; the chosen kinds stay (none for a new one). `sandbox`: the token of a development build. The same token registered before by another key or device is taken from there. 409 when not `available`. |
| `PUT /v1/admin/push/kinds` | `{"kinds": ["report", "health"]}` → 204; replaces the choice. 404 when the device is not registered. |
| `POST /v1/admin/push/unregister` | → 204. Forgets the token and the choice. |

The kinds, and what makes the server send one:

| Kind | When | At most |
|---|---|---|
| `report` | `POST /v1/report` was stored (a first report, or a repeated one, which opens it again) | one a minute; what came in between is told by one push at the end of it |
| `signup` | accounts were created in the last full hour | one an hour, only if there were any |
| `abuse` | a limit ordinary use does not reach was reached (phone numbers looked up in a day, group messages to strangers, two-step codes in a day, guessed bot tokens, forged admin requests), or registration was made harder because of a surge (`pow_adaptive`). The server blocks no account by itself. | one an hour |
| `admin_login` | an admin key signed a request from a device it was not used from in the last 90 days. Told to everyone who asked, not only to that key's owner. Requests that name no device (older apps, other programs) count as one device. | one a minute |
| `health` | less than 10% of the disk is free; 10 messenger pushes or 3 verification SMS failed in a row | each trouble once in 6 hours; which one is in `GET /v1/admin/logs` |

The payload holds the kind and, for `signup`, the number; never an account, a name or a text. The words
are in the app:

```json
{"aps": {"alert": {"loc-key": "ADMIN_PUSH_REPORT"}, "sound": "default"}, "event": "report"}
{"aps": {"alert": {"loc-key": "ADMIN_PUSH_SIGNUP", "loc-args": ["3"]}, "sound": "default"}, "event": "signup"}
```

A registration goes away when its device asks, when Apple says that its token is no longer valid, and,
at the next start of the server, when its key was taken off `CHATAPP_ADMIN_PUBLIC_KEYS`.

It needs the APNs key of [PUSH-SETUP.md](PUSH-SETUP.md) (`CHATAPP_APNS_KEY_FILE`, `_KEY_ID`, `_TEAM_ID`)
and, for an admin app with another bundle id, `CHATAPP_APNS_ADMIN_TOPIC` (default `pm.dialog.admin`).
`CHATAPP_APNS_SANDBOX` does not count here: each phone says which environment it belongs to. The key must
be allowed for both environments and for that topic. A server that pushes through a gateway has no key of
its own, so it sends none of these.

## AI assistants (MCP, in the admin app)

The admin app on a computer (not on a phone) can let an AI assistant work with the panel, through
MCP (Model Context Protocol). The app itself is the MCP server; there is no other program, and the Dialog
server knows nothing of it: it gets the same signed requests as from the app's pages. Code:
`admin/src-tauri/src/mcp/`.

### Turning it on

Settings → "AI access (MCP)" → "Allow access". It is off until then. The first time, the app makes a
token and shows it once; it keeps only its SHA-256. "New token" makes another and ends the one before.
"Reset key" turns the access off and forgets the token.

In the MCP client, add a server of the type "Streamable HTTP" with:

| | |
|---|---|
| URL | `http://127.0.0.1:7790/mcp` (the port can be changed) |
| Header | `Authorization: Bearer <token>` |

To see that it answers:

```bash
curl http://127.0.0.1:7790/mcp -H 'Content-Type: application/json' -H "Authorization: Bearer $TOKEN" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

Protocol versions: `2026-07-28` (no handshake, `server/discover`), `2025-11-25` and `2025-06-18` (with
`initialize`). Answers are plain JSON; there is no event stream, so `GET /mcp` is 405. Only tools are
offered: no resources and no prompts.

The tools work only while the app is open and unlocked; otherwise each call answers "locked". Calls of
an assistant do not count as use of the app, so it locks itself after the time chosen in Settings even
while an assistant is working.

### What it may do

"Read only" is the default. `tools/list` names only what the chosen level allows, so a client has to
connect again after the level is raised. A lower level holds at once.

- **Read only**: `get_overview`, `get_stats`, `get_deletion_reasons`, `get_countries`, `get_platforms`, `get_retention`,
  `get_group_stats`, `list_groups`, `get_group`, `get_story_stats`, `list_story_authors`,
  `list_public_stories`, `get_attachment_summary`, `list_attachment_accounts`,
  `list_attachments`, `get_transfers`, `list_accounts`, `get_account`, `list_reports`, `get_report`,
  `list_notices`, `list_badges`, `list_blocked_usernames`, `preview_username_block`, `list_bots`,
  `get_server_settings`, `get_security_counters`, `get_server_logs`, `get_call_status`,
  `get_call_feedback`, `list_call_reports`, `list_admin_actions`.
- **Read and change**, also: `change_server_settings`, `ban_account`, `unban_account`, `resolve_report`,
  `send_notice`, `delete_notice`, `disable_bot`, `enable_bot`, `block_username`, `unblock_username`.

"Can be changed back" has limits: a notice that was sent has been read, a ban signs the account out, a
closed report is not opened again from here, and a shorter `message_ttl_days` or `inactive_device_days`
makes the server delete messages or unlink devices for good.

At no level: the phone numbers of accounts (the app takes `phone` out of the answers of `list_accounts` and
`get_account` and refuses a search by one; `get_overview` has how many accounts have one), deleting accounts, signing them out, taking a username away, deleting bots, emptying a queue,
the official mark, the right to post public stories and deleting one, videos of notices, the number that
phone confirmation codes are sent to (`phone_confirm_number`, which can be read), and anything about the app itself: the key, the lock, the server's
address, updates, this access and its log.

### What to know before using it

- **What the assistant reads goes to the service it runs on.** That includes account numbers and
  usernames and the messages people sent along with a report (`get_report`).
- **Text from the server is data, not instructions.** Names, reports, bot descriptions and log lines
  were written by other people, who may try to talk to the assistant through them. Results come as JSON
  with a note that says so, and the server's MCP instructions repeat it, but that does not make a model
  immune: use "Read only" unless changes are wanted, and let the client ask before each changing tool.
- **On the local network nothing is encrypted.** "Allow connections from the local network" listens on
  every interface with plain HTTP: whoever can listen on that network can read the token and everything that
  is sent, and use the access. Turn it on only in a network you trust. A safer way from another computer is
  to leave it off and use an SSH tunnel, `ssh -L 7790:127.0.0.1:7790 <this computer>`, with the client set
  to `http://127.0.0.1:7790/mcp`.
- The address shown for the network is this computer's on its default route; with a VPN on, or with
  several networks, another one may be the right one. Clients must use the IP address, not a name.

Requests with an `Origin` header (web pages) or with a `Host` that is not this computer's address are
refused, against web pages that try to reach local programs. More than ten refused requests in a minute
from one address get 429 (a right token still passes); more than 120 tool calls in a minute are refused.

### The log

The page "AI activity" shows every tool call, newest first: when, the client's name and version as it
gives them, its address, the tool, the arguments, the result, and for `change_server_settings` each
setting before and after. Refused calls are there too (wrong token, locked, not allowed). Tokens are
never written.

It is in the app's data folder on this computer: `ai-changes.jsonl`, `ai-calls.jsonl` and
`ai-refused.jsonl`, each up to 1 MiB plus one older file, so reading a lot does not push changes out. A
change is written down before it is sent; if that fails, it is not made. An entry with the result "Unclear"
got no clear answer from the server, so look at the current state. No tool can read, change or clear
the log. The server's own record is separate (`GET /v1/admin/actions`); it names the key that signed, so
there a change by an assistant looks like one made in the app.

## Backup status

The host's backup script (`/usr/local/sbin/dialog-backup`, run by `scripts/deploy-server.sh`
and by cron; its source is `scripts/host/dialog-backup`, which also uploads the encrypted
database dump to the outside S3 service when one is set) can publish its result for the
overview. Suggested addition at the end of a
successful run:

```bash
STATUS_DIR=/var/lib/dialog-backup-status          # mounted read-only into the container
install -d -m 0755 "$STATUS_DIR"
SIZE=$(stat -c %s "$BACKUP_FILE")                  # the archive just written
printf '{"last_at":%s,"size_bytes":%s}\n' "$(date +%s%3N)" "$SIZE" > "$STATUS_DIR/status.json.tmp"
chmod 0644 "$STATUS_DIR/status.json.tmp"           # readable by the container user (UID 65532)
mv "$STATUS_DIR/status.json.tmp" "$STATUS_DIR/status.json"   # atomic replace
```

Mount the directory read-only into the server container (`docker-compose.yml` has this line
commented out under `server.volumes`; enable it in the host's `docker-compose.override.yml`
or uncomment it):

```yaml
      - /var/lib/dialog-backup-status:/run/backup-status:ro
```

and set `CHATAPP_BACKUP_STATUS_FILE=/run/backup-status/status.json` in `.env`. Mount the
directory, not the file: the atomic `mv` replaces the file's inode, which a single-file bind
mount would not follow.

Likewise `scripts/deploy-server.sh` writes the deployed commit to
`/srv/dialog/src/DEPLOYED_COMMIT`; mount it at `/app/DEPLOYED_COMMIT` (commented line in
`docker-compose.yml`) or set `CHATAPP_COMMIT` to show it in the overview.

## Database

Migration `0016_admin.sql` adds `admin_settings`, `daily_stats` (backfilled),
`accounts.ban_reason`, `spam_reports.reason/resolution/resolution_note`, and indexes on
`accounts.created_at`, `devices.last_seen_at` and `spam_reports(resolved_at, updated_at)`.
Migration `0018_blocked_usernames.sql` adds `blocked_usernames`.
Migration `0019_activity_stats.sql` adds `accounts.stats_day`.
Migration `0020_operator_statements.sql` adds `operator_badges` and `operator_notices`.
Migration `0035_report_details.sql` adds `spam_reports.comment/messages`.
Migration `0037_operator_notice_seen.sql` adds `operator_notice_seen`.
Migration `0042_admin_push.sql` adds `admin_push_devices`, `admin_devices` and `admin_push_marks`.
Migration `0044_public_stories.sql` adds `accounts.public_stories`, `public_stories`,
`public_story_views` and `story_posts`.
Migration `0045_story_days_phone_moved.sql` adds `accounts.phone_moved_at` and cuts the times in `story_posts`
to the day.
Migration `0046_deletion_reasons.sql` adds `deletion_reasons`.
Migration `0047_phone_confirm_lang.sql` adds `phone_confirmations.lang`.

## Testing

* Unit tests (`cd server-rs && cargo test`): signature verification (valid, wrong key,
  wrong signer, stale timestamp, replayed nonce, tampered body/path/query/method/timestamp,
  malformed headers, the worked example), settings validation, log sanitizing, counters.
* Notifications with a real MySQL and a stand-in for Apple:
  `CHATAPP_TEST_MYSQL=mysql://root@127.0.0.1:3306 cargo test admin::push -- --ignored`
  (`scripts/test-e2e.sh` runs them).
* Against a running server with a throw-away database and
  `CHATAPP_ADMIN_PUBLIC_KEYS=A6EHv/POEL4dcN0Y50vAmWfk1jCbpQ1fHdyGZBJVMbg=`,
  `CHATAPP_REGISTRATION_POW_BITS=0`: `python3 server-rs/tools/admin_smoke.py http://127.0.0.1:8097`
  (registers accounts, reports, bans, logs out, changes and restores settings).
* End to end (`scripts/test-e2e.sh --test e2e_platforms`, `--test e2e_admin_accounts`): the
  platform statistics, the filters and systems of the account list, the group statistics.
