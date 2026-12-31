// In-memory mock of the Rust side and of the server's admin API, with realistic data, so the UI
// can be developed and screenshotted in a browser (`pnpm dev`). Nothing here is secret: the
// "key" is random bytes kept in localStorage.

import type { Backend, Method } from "./api";
import type {
  AccountDetail,
  AccountSummary,
  AdminStatus,
  CallFeedback, DirectTransfers,
  CallIssue,
  CallReport,
  CallReports,
  CallsStats,
  LogLine,
  McpEntry,
  McpStatus,
  Notice,
  Overview,
  PublicStory,
  PushRegistration,
  RawResponse,
  Report,
  ReportMessage,
  Retention,
  SecurityStats,
  ServerSettings,
  StatsDay, AdminBot, AdminGroup, AdminGroupMember } from "./types";
import { RELAY_POLICIES, STORY_KINDS } from "./types";

const LS = "dialog-admin-mock";

interface Persisted {
  publicKey: string | null;
  password: string | null;
  serverUrl: string;
  otherUrl?: string;
}

const OFFICIAL_SERVER = "https://chat.dialog.pm";

function loadPersisted(): Persisted {
  try {
    const raw = localStorage.getItem(LS);
    if (raw) return JSON.parse(raw) as Persisted;
  } catch {
    /* ignore */
  }
  return { publicKey: null, password: null, serverUrl: OFFICIAL_SERVER };
}

let persisted = loadPersisted();
let unlocked = false;
let autoLockMinutes = 10;
/** "Unlock with Touch ID" in the mock: on until the page reloads, and every fingerprint matches. */
let touchId = false;

function persist() {
  try {
    localStorage.setItem(LS, JSON.stringify(persisted));
  } catch {
    /* ignore */
  }
}

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Deterministic pseudo-random numbers, so screenshots are stable.
let seed = 1337;
function rnd(): number {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
}
const int = (a: number, b: number) => Math.floor(a + rnd() * (b - a + 1));
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const hexId = (n = 32) => Array.from({ length: n }, () => "0123456789abcdef"[int(0, 15)]).join("");
const uuid = () => {
  const h = hexId(32);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20)}`;
};

const NOW = Date.now();
const iso = (msAgo: number) => new Date(NOW - msAgo).toISOString();
const H = 3600_000;
const D = 24 * H;

function randomPublicKey(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}

// ---------------------------------------------------------------- fake database

const PLATFORMS = ["desktop", "android", "ios", "desktop", "android"] as const;
const DESKTOP_SYSTEMS = ["windows", "macos", "linux", "windows", "macos", "desktop"] as const;
const SYSTEM_ORDER = ["android", "ios", "windows", "macos", "linux", "desktop", "other"];
const NAMES = ["andrei", "maria.pop", "ioana_r", "vlad", "elena", "mihai.s", "cristina", "radu77", "ana.m", "george", "bianca", "paul_d"];

type MockAccount = AccountDetail;

const accounts: MockAccount[] = Array.from({ length: 48 }, (_, i) => {
  // A few accounts registered in the last hours, for the "registered today" filter.
  const created = i % 9 === 4 ? int(5, 50) * 60_000 : int(1, 400) * D;
  const nDev = int(1, 4);
  const banned = i % 13 === 5;
  return {
    id: uuid(),
    number: `${int(100, 999)}${int(100, 999)}${int(100, 999)}`,
    username: rnd() > 0.35 ? `${pick(NAMES)}.${int(10, 99)}` : null,
    created_at: iso(created),
    banned_at: banned ? iso(int(1, 20) * D) : null,
    ban_reason: banned ? "Spam raportat de mai mulți utilizatori" : null,
    login_approval: rnd() > 0.6,
    totp_enabled: rnd() > 0.7,
    // Numbers of the ranges kept for fiction.
    phone: i % 4 === 2 ? (i % 8 === 2 ? `+1555555${String(100 + i).padStart(4, "0")}` : `+447700900${100 + i}`) : null,
    discoverable: rnd() > 0.3,
    last_active_at: iso(3 * D),
    inactive_delete_days: i % 7 === 3 ? 0 : 365,
    inactive_delete_at: banned || i % 7 === 3 ? null : new Date(NOW + 362 * D).toISOString(),
    devices: Array.from({ length: nDev }, (_, d) => {
      const platform = pick(PLATFORMS);
      return {
        device_id: d + 1,
        platform,
        system: platform === "desktop" ? pick(DESKTOP_SYSTEMS) : platform,
        created_at: iso(created - d * int(1, 30) * D > 0 ? created - d * int(1, 30) * D : created),
        last_seen_at: iso(Math.min(created, int(1, 60 * 24 * 12) * 60_000)),
      };
    }),
    aliases:
      i % 5 === 1
        ? [
            { alias: `suport.${pick(NAMES)}`, display_name: "Suport MyApp", created_at: iso(int(1, 30) * D) },
            ...(i % 10 === 1 ? [{ alias: `vanzari.${int(10, 99)}`, display_name: null, created_at: iso(int(1, 20) * D) }] : []),
          ]
        : [],
    reports_against: 0,
    reports_by: 0,
    identity_key: "BW1vY2staWRlbnRpdHkta2V5",
    badge: i === 0 ? { label: "Dialog Support", issued_at: NOW - 20 * D } : null,
    public_stories: i === 0,
  };
});

const REASONS = ["spam", "harassment", "abuse", "illegal", "other", "spam", "spam"];

const reports: Report[] = Array.from({ length: 37 }, (_, i) => {
  const reported = pick(accounts);
  const reporter = pick(accounts);
  const status = i < 9 ? "open" : pick(["dismissed", "banned", "dismissed"] as const);
  const created = int(1, 60 * 24 * 25) * 60_000;
  reported.reports_against = (reported.reports_against ?? 0) + 1;
  reporter.reports_by = (reporter.reports_by ?? 0) + 1;
  return {
    id: uuid(),
    created_at: iso(created),
    reporter_account_id: reporter.id,
    reported_account_id: reported.id,
    reported_number: reported.number,
    reason: pick(REASONS) as string | null,
    comment: null as string | null,
    message_count: 0,
    report_count: 1,
    envelope_count: 0,
    status,
    resolved_at: status === "open" ? null : iso(Math.max(0, created - int(1, 48) * H)),
  };
}).sort((a, b) => b.created_at.localeCompare(a.created_at));

// The newest open report comes with a comment and messages; the next one with nothing (an older app).
const reportMessages = new Map<string, ReportMessage[]>();
{
  const [full, bare] = reports.filter((r) => r.status === "open");
  const sent = Date.parse(full.created_at) - 2 * H;
  const messages: ReportMessage[] = [
    { from_reporter: false, sent_at: sent, kind: "text", text: "Salut! Ai câștigat un telefon. Intră aici: https://premiu.example" },
    { from_reporter: true, sent_at: sent + 4 * 60_000, kind: "text", text: "Nu te cunosc. Te rog să nu îmi mai scrii." },
    { from_reporter: false, sent_at: sent + 5 * 60_000, kind: "image", text: "Uite premiul" },
    { from_reporter: false, sent_at: sent + 6 * 60_000, kind: "audio", text: "" },
    { from_reporter: false, sent_at: sent + 9 * 60_000, kind: "text", text: "Ultima șansă!\nTrimite-mi codul primit prin SMS." },
  ];
  Object.assign(full, { reason: "spam", comment: "Îmi trimite întruna linkuri, deși i-am spus să se oprească.", message_count: messages.length, report_count: 2 });
  Object.assign(bare, { reason: null });
  reportMessages.set(full.id, messages);
}

const settings: ServerSettings = {
  registration_enabled: { value: true, source: "env" },
  pow_bits: { value: 18, source: "override" },
  max_devices: { value: 5, source: "env" },
  attachment_max_bytes: { value: 100 * 1024 * 1024, source: "env" },
  inactive_device_days: { value: 90, source: "default" },
  login_replaces_idle_device_hours: { value: 24, source: "env" },
  message_ttl_days: { value: 30, source: "env" },
  client_latest_desktop: { value: "0.1.2", source: "override" },
  client_min_desktop: { value: "", source: "env" },
  client_latest_android: { value: "1.0.1", source: "override" },
  client_min_android: { value: "", source: "env" },
  client_latest_ios: { value: "1.0.1", source: "override" },
  client_min_ios: { value: "", source: "env" },
  calls_relay_strangers: { value: false, source: "env" },
  calls_relay_policy: { value: "user", source: "env" },
  calls_large_enabled: { value: false, source: "env" },
  calls_prepare_ringing: { value: true, source: "env" },
  calls_early_candidates: { value: true, source: "env" },
  calls_video_models: { value: [{ model: "SM-A12*", no_vp9: true, start: "480" }], source: "override" },
  calls_echo_models: { value: [], source: "env" },
  calls_no_capture: { value: true, source: "env" },
  calls_consent_seconds: { value: 30, source: "env" },
  default_call_show_caller: { value: true, source: "env" },
  default_call_system_history: { value: true, source: "env" },
  stories_enabled: { value: true, source: "admin" },
  phone_confirm_enabled: { value: false, source: "env" },
  phone_confirm_number: { value: "", source: "env" },
  phone_confirm_verify_token_configured: true,
  phone_confirm_app_secret_configured: true,
  sfu_configured: true,
};

function callSessions(sessions: number) {
  const accounts = Math.max(1, Math.round(sessions / int(2, 5)));
  return { call_sessions: sessions, call_accounts: accounts, call_sessions_top: Math.min(sessions, Math.ceil(sessions / accounts) + int(0, 9)) };
}

// How the active accounts of a country split across systems (android, ios, windows, macos, linux, desktop).
const SYSTEM_SPLITS = [
  [0.52, 0.14, 0.18, 0.07, 0.05, 0.04],
  [0.38, 0.33, 0.12, 0.13, 0, 0.04],
  [0.44, 0.2, 0.15, 0.09, 0.12, 0],
];

const days: StatsDay[] = Array.from({ length: 90 }, (_, i) => {
  const d = new Date(NOW - (89 - i) * D);
  const wk = d.getUTCDay() === 0 || d.getUTCDay() === 6 ? 0.7 : 1;
  const growth = 1 + i / 120;
  return {
    date: d.toISOString().slice(0, 10),
    registrations: Math.round(int(4, 22) * growth * wk),
    accounts_deleted: int(0, 5),
    accounts_deleted_inactive: i % 9 === 0 ? 1 : 0,
    ...(i >= 80 ? { accounts_deleted_self: int(0, 3) } : {}),
    new_devices: Math.round(int(8, 35) * growth * wk),
    envelopes_sent: Math.round(int(9000, 16000) * growth * wk),
    attachments_uploaded: Math.round(int(300, 900) * growth * wk),
    calls_started: Math.round(int(20, 90) * growth * wk),
    // Call sessions for the last three weeks only, as right after a server upgrade.
    ...(i >= 69 ? callSessions(Math.round(int(30, 140) * growth * wk)) : {}),
    active_accounts: Math.round(int(380, 520) * growth * wk),
    // The newest counters for the last ten days only, as right after a server upgrade.
    ...(i >= 80
      ? {
          group_sends: Math.round(int(600, 1400) * growth * wk),
          group_envelopes: Math.round(int(3000, 6000) * growth * wk),
          attachment_bytes: Math.round(int(400, 2600) * 1024 * 1024 * growth * wk),
          connections_peak: Math.round(int(140, 260) * growth * wk),
          bot_messages: Math.round(int(40, 180) * growth * wk),
          bot_user_messages: Math.round(int(10, 60) * growth * wk),
          bot_callbacks: int(0, 25),
          bot_starts: int(0, 6),
          bots_sending: int(1, 4),
          bot_users: int(3, 18),
        }
      : {}),
  };
});

const LOG_TARGETS = ["chatserver::ws", "chatserver::push::apns", "chatserver::push::fcm", "chatserver::auth", "chatserver::storage", "chatserver::jobs", "chatserver::ratelimit"];
const LOG_MSGS: Record<string, string[]> = {
  warn: [
    "rate limit hit for bucket \"login\"",
    "APNs returned 410 Unregistered, dropping token",
    "slow query: 812 ms (pending envelopes)",
    "websocket closed without close frame",
    "FCM quota close to limit (92%)",
    "proof of work rejected: insufficient bits",
    "attachment upload aborted by client",
  ],
  error: [
    "APNs connection reset by peer, reconnecting",
    "failed to deliver push: timeout after 10s",
    "backup job failed: disk quota exceeded",
    "TURN credential issue failed: secret not configured",
  ],
};

const logs: LogLine[] = Array.from({ length: 160 }, (_, i) => {
  const level = rnd() > 0.78 ? "error" : "warn";
  return { ts: iso(i * int(2, 9) * 60_000 + int(0, 59_000)), level, target: pick(LOG_TARGETS), message: pick(LOG_MSGS[level]) };
}).sort((a, b) => b.ts.localeCompare(a.ts));

/** Accounts "registered" while the demo runs (the page's console can add one, to hear the sound). */
let registeredNow = 0;
(globalThis as { __mockRegister?: () => number }).__mockRegister = () => ++registeredNow;

function overview(): Overview {
  const banned = accounts.filter((a) => a.banned_at).length;
  return {
    server: { version: "0.9.4", commit: "a1c9e3f", started_at: iso(6 * D + 3 * H), uptime_s: Math.round((6 * D + 3 * H) / 1000), name: "dialogapp" },
    accounts: { total: 1284 + registeredNow, new_24h: 17 + registeredNow, new_7d: 96, banned, aliases: accounts.reduce((n, a) => n + (a.aliases?.length ?? 0), 0), with_aliases: accounts.filter((a) => a.aliases?.length).length, with_phone: accounts.filter((a) => a.phone).length, with_phone_discoverable: accounts.filter((a) => a.phone && a.discoverable).length },
    devices: { total: 2311, active_1h: 327, active_24h: 842, active_7d: 1630, online_now: 213 },
    messages: { queued_envelopes: 3712, queued_bytes: 41_200_000, oldest_queued_at: iso(11 * D) },
    storage: { attachments_count: 48_211, attachments_bytes: 23_600_000_000, vault_bytes: 1_250_000_000 },
    database: { size_bytes: 612_000_000 },
    system: {
      load_avg: [1.42, 1.18, 0.97],
      mem_total_bytes: 8 * 1024 ** 3,
      mem_available_bytes: 2.9 * 1024 ** 3,
      disk_total_bytes: 160 * 1024 ** 3,
      disk_available_bytes: 21 * 1024 ** 3,
      cpus: 4,
      cpu_percent: 6.4,
      process_cpu_percent: 0.3,
    },
    features: {
      registration_enabled: settings.registration_enabled.value,
      pow_bits: settings.pow_bits.value,
      push_enabled: true,
      voip_push_enabled: true,
      turn_enabled: true,
      groups_v2: true,
      max_devices: settings.max_devices.value,
    },
    key_transparency: { log_size: 4127, last_sequenced_at: iso(4 * 60_000) },
    moderation: { open_reports: reports.filter((r) => r.status === "open").length, banned_accounts: banned },
    backup: { last_at: iso(14 * H), size_bytes: 540_000_000 },
  };
}

const security = (): SecurityStats => ({
  since: iso(6 * D + 3 * H),
  failed_auth_logins: 143,
  failed_totp: 12,
  rate_limited: { login: 87, register: 41, prekeys: 9, attachments: 3, username_lookup: 22, verify_code: 15 },
  failed_admin_auth: 2,
  pow_rejected: 31,
});

const calls = (): CallsStats => ({
  turn_enabled: true,
  turn_urls_count: 3,
  turn_credentials_issued_24h: 418,
  voip_push_enabled: true,
  push_enabled: true,
  pushes_sent_24h: 18_342,
  push_failures_24h: 57,
});

const average = (stars: number[]) => {
  const total = stars.reduce((a, n) => a + n, 0);
  return total ? Math.round((stars.reduce((a, n, i) => a + n * (i + 1), 0) / total) * 100) / 100 : null;
};
const ratings = (stars: number[]) => ({ total: stars.reduce((a, n) => a + n, 0), average: average(stars), stars });

// Ratings for the last three weeks only, as right after a server upgrade.
const feedbackDays = Array.from({ length: 90 }, (_, i) => {
  const date = new Date(NOW - (89 - i) * D).toISOString().slice(0, 10);
  const total = i >= 69 ? int(0, 7) : 0;
  return { date, total, average: total ? Math.round(int(330, 480)) / 100 : null };
});

// Direct transfers: reported only by recent apps, so the first days are empty.
const transferDays = Array.from({ length: 90 }, (_, i) => {
  const date = new Date(NOW - (89 - i) * D).toISOString().slice(0, 10);
  const offered = i >= 76 ? int(2, 19) : 0;
  const done = Math.floor(offered * 0.7);
  const failed = Math.floor(offered * 0.1);
  return { date, offered, done, failed, accounts: Math.min(offered, int(1, 9)) };
});

function directTransfers(n: number): DirectTransfers {
  const series = transferDays.slice(-Math.max(1, Math.min(90, n)));
  const sum = (k: "offered" | "done" | "failed") => series.reduce((a, d) => a + d[k], 0);
  const [offered, done, failed] = [sum("offered"), sum("done"), sum("failed")];
  const declined = Math.floor(offered * 0.06);
  const cancelled = Math.floor(offered * 0.08);
  const part = (of: number, shares: number[]) => {
    const out = shares.map((x) => Math.floor(of * x));
    out[0] += of - out.reduce((a, v) => a + v, 0);
    return out;
  };
  const [so, sd] = [part(offered, [0.45, 0.3, 0.18, 0.07]), part(done, [0.52, 0.3, 0.14, 0.04])];
  const [yo, yd, yf] = [part(offered, [0.5, 0.2, 0.2, 0.1]), part(done, [0.5, 0.2, 0.2, 0.1]), part(failed, [0.6, 0.2, 0.1, 0.1])];
  return {
    days: series.length,
    offered, accepted: done + failed + Math.floor(cancelled / 2), done, declined, cancelled, failed,
    sizes: (["10mb", "100mb", "1gb", "more"] as const).map((size, i) => ({ size, offered: so[i], done: sd[i] })),
    systems: (["android", "windows", "macos", "ios"] as const).map((system, i) => ({ system, offered: yo[i], done: yd[i], failed: yf[i] })),
    series,
  };
}

function callFeedback(n: number): CallFeedback {
  const series = feedbackDays.slice(-Math.max(1, Math.min(90, n)));
  const total = series.reduce((a, d) => a + d.total, 0);
  // The same shape whatever the period: shares of the period's total.
  const split = (shares: number[], of: number) => {
    const out = shares.map((s) => Math.floor(of * s));
    out[out.length - 1] += of - out.reduce((a, v) => a + v, 0);
    return out;
  };
  const video = Math.floor(total * 0.3);
  const audioStars = split([0.02, 0.03, 0.08, 0.3, 0.57], total - video);
  const videoStars = split([0.09, 0.1, 0.17, 0.31, 0.33], video);
  const stars = audioStars.map((v, i) => v + videoStars[i]);
  const bySystem = split([0.46, 0.21, 0.16, 0.09, 0.05, 0.03], total);
  const shapes = [
    [0.07, 0.07, 0.12, 0.3, 0.44],
    [0.02, 0.03, 0.08, 0.3, 0.57],
    [0.03, 0.05, 0.1, 0.32, 0.5],
    [0.01, 0.03, 0.08, 0.28, 0.6],
    [0.05, 0.05, 0.15, 0.3, 0.45],
    [0.1, 0.1, 0.2, 0.3, 0.3],
  ];
  const systems = (["android", "ios", "windows", "macos", "linux", "desktop"] as const)
    .map((system, i) => ({ system, ...ratings(split(shapes[i], bySystem[i])) }))
    .filter((s) => s.total > 0);
  const versionsOf: Record<string, [string, number][]> = {
    android: [["1.0.1", 0.7], ["1.0.0", 0.3]],
    ios: [["1.0.1", 0.8], ["1.0.0", 0.2]],
    windows: [["0.2.18", 0.6], ["0.2.17", 0.4]],
    macos: [["0.2.18", 0.75], ["0.2.17", 0.25]],
    linux: [["0.2.18", 1]],
    desktop: [["0.1.2", 1]],
  };
  const versions = systems
    .flatMap((s) => {
      const parts = split(versionsOf[s.system].map(([, w]) => w), s.total);
      // Older versions rate a little worse.
      return versionsOf[s.system].map(([version], i) => ({ system: s.system, version, total: parts[i], average: s.average === null ? null : Math.round((s.average - i * 0.4) * 100) / 100 }));
    })
    .filter((v) => v.total > 0)
    .sort((a, b) => b.total - a.total)
    .slice(0, 30);
  const low = stars[0] + stars[1] + stars[2] + Math.floor(stars[3] / 2);
  const weights: [CallIssue, number][] = [["cut", 0.34], ["echo", 0.22], ["silent", 0.08], ["delay", 0.19], ["noise", 0.12], ["frozen", 0.15], ["blurry", 0.11], ["dropped", 0.06], ["slow", 0]];
  const issues = weights.map(([issue, w]) => ({ issue, count: Math.round(low * w) }));
  const reports = mockCallReports.filter((r) => r.created_at >= NOW - series.length * D).length;
  return { days: series.length, ...ratings(stars), audio: ratings(audioStars), video: ratings(videoStars), systems, versions, issues, series, reports };
}

/** Reports of bad calls: made up, a few per day, to the hour. */
const mockCallReports: CallReport[] = (() => {
  const H = 3_600_000;
  const out: CallReport[] = [];
  const devices: [CallReport["system"], string, string, string][] = [
    ["android", "Pixel 8", "Android 14", "1.0.32"],
    ["android", "Galaxy A54 (SM-A546B)", "Android 14", "1.0.31"],
    ["ios", "iPhone 13", "iOS 18.2", "1.0.32"],
    ["windows", "Desktop", "Windows 11", "0.2.18"],
    ["macos", "MacBook Air (M2)", "macOS 15.2", "0.2.18"],
  ];
  const nets: [string, number][] = [["RCS & RDS S.A.", 8708], ["Orange Romania Communication S.A.", 8953], ["Vodafone Romania S.A.", 12302], ["Telekom Romania Mobile", 6810]];
  const issueSets: CallIssue[][] = [["slow"], ["cut", "delay"], ["dropped"], ["echo"], ["frozen", "blurry"], ["slow", "dropped"], []];
  for (let i = 0; i < 140; i++) {
    const [system, device, os, version] = devices[i % devices.length];
    const [operator, asn] = nets[(i * 7) % nets.length];
    const relay = i % 3 === 0;
    const connected = i % 9 !== 4;
    const caller = i % 2 === 0;
    out.push({
      id: 4_000_000_000 + i * 7919,
      created_at: Math.floor((NOW - i * 5.3 * H) / H) * H,
      system,
      version,
      video: i % 4 === 1,
      stars: 1 + (i % 3),
      issues: issueSets[i % issueSets.length],
      stats: {
        // Every third one is from an app before the third layout.
        v: i % 3 === 1 ? 2 : 3,
        duration_s: connected ? 30 + ((i * 37) % 900) : 0,
        rtt_p50: 60 + ((i * 53) % 500),
        rtt_p90: 120 + ((i * 71) % 900),
        jitter_p50: 5 + (i % 40),
        loss_p90: (i % 13) * 0.8,
        relayed: relay,
        audio_codec: "opus",
        end: connected ? (i % 5 === 0 ? "dropped" : "local") : "failed",
        samples: 20 + (i % 200),
        role: caller ? "caller" : "callee",
        ...(connected ? { setup_ms: 1800 + ((i * 911) % 14000), ice_ms: 400 + ((i * 313) % 6000) } : {}),
        ...(caller ? { ring_ms: 2000 + ((i * 577) % 9000) } : {}),
        reconnects: i % 6 === 0 ? 2 : 0,
        path: relay ? "relay" : "direct",
        ...(relay ? { relay_proto: (["udp", "tcp", "tls"] as const)[i % 3] } : {}),
        local_cand: relay ? "relay" : "srflx",
        remote_cand: relay ? "relay" : "host",
        net: (["wifi", "cellular", "wifi", "ethernet"] as const)[i % 4],
        net_changed: i % 8 === 3,
        device,
        os,
        ...(i % 3 === 1
          ? {}
          : {
              ice_fetch_ms: i % 5 === 0 ? 900 + ((i * 97) % 2000) : 2,
              media_ms: 180 + ((i * 131) % 1600),
              first_cand_ms: 40 + ((i * 61) % 700),
              answer_ms: 700 + ((i * 577) % 9000),
              ...(connected ? { ice_up_ms: 1500 + ((i * 911) % 13000), concealed: (i % 9) * 0.7, loss_out_p50: 0, loss_out_p90: (i % 7) * 0.9 } : {}),
              ...(connected && i % 4 === 1
                ? { limited_cpu: (i * 17) % 100, limited_net: (i * 7) % 40, encoder: "c2.exynos.h264.encoder", decoder: "libvpx", sent_fps: 15, sent_w: 640, sent_h: 360, recv_fps: 24, recv_w: 854, recv_h: 480 }
                : {}),
            }),
      },
      country: i % 11 === 10 ? "IT" : "RO",
      asn,
      operator,
    });
  }
  return out;
})();

function callReports(q: URLSearchParams, limit: number): CallReports {
  const list = mockCallReports.filter(
    (r) => (!q.get("system") || r.system === q.get("system")) && (!q.get("issue") || r.issues.includes(q.get("issue") as CallIssue)) && (!q.get("stars") || r.stars === Number(q.get("stars"))),
  );
  const before = q.get("before");
  const [at, id] = before ? before.split(".").map(Number) : [Infinity, Infinity];
  const page = list.filter((r) => r.created_at < at || (r.created_at === at && r.id < id)).slice(0, limit);
  const last = page[page.length - 1];
  return { total: list.length, items: page, next: page.length === limit && last ? `${last.created_at}.${last.id}` : null };
}

function retention(n: number): Retention {
  const today = Math.floor(NOW / D);
  // Monday of the current week (1970-01-01 was a Thursday).
  const monday = today - ((today + 3) % 7);
  const day = (k: number) => new Date(k * D).toISOString().slice(0, 10);
  const weeks = Array.from({ length: Math.max(1, Math.min(52, n)) }, (_, w) => {
    const from = monday - w * 7;
    let [registered, eligible_7, retained_7, eligible_30, retained_30] = [0, 0, 0, 0, 0];
    for (let k = from; k < from + 7 && k <= today; k++) {
      const made = days.find((d) => d.date === day(k))?.registrations ?? 0;
      registered += made;
      if (today - k > 7) {
        eligible_7 += made;
        retained_7 += Math.round(made * (0.3 + ((k * 7) % 13) / 100));
      }
      if (today - k > 30) {
        eligible_30 += made;
        retained_30 += Math.round(made * (0.17 + ((k * 5) % 11) / 100));
      }
    }
    return { from: day(from), to: day(from + 6), registered, eligible_7, retained_7, eligible_30, retained_30 };
  });
  const sum = (k: "registered" | "eligible_7" | "retained_7" | "eligible_30" | "retained_30") => weeks.reduce((a, w) => a + w[k], 0);
  return { weeks, total: { registered: sum("registered"), eligible_7: sum("eligible_7"), retained_7: sum("retained_7"), eligible_30: sum("eligible_30"), retained_30: sum("retained_30") } };
}

// ---------------------------------------------------------------- router

const ok = (json: unknown, status = 200): RawResponse => ({ status, json });
const err = (status: number, error: string, message?: string): RawResponse => ({ status, json: { error, message } });

function summary(a: MockAccount): AccountSummary {
  const seen = a.devices.map((d) => Date.parse(d.last_seen_at ?? "")).filter((n) => !Number.isNaN(n));
  return {
    id: a.id,
    number: a.number,
    username: a.username,
    created_at: a.created_at,
    banned_at: a.banned_at,
    devices: a.devices.length,
    platforms: SYSTEM_ORDER.filter((g) => a.devices.some((d) => d.system === g)),
    aliases: a.aliases?.length ?? 0,
    phone: a.phone,
    discoverable: !!a.discoverable,
    last_seen_at: seen.length ? new Date(Math.max(...seen)).toISOString() : null,
  };
}

/** Classic groups as the server holds them: no names, only the public @name of a few. */
const PUBLIC_GROUPS: Record<number, string> = { 1: "dialog_romania", 6: "anunturi_bloc", 13: "linux_ro" };
const groupUuid = (i: number) => `${(0x7a3c0000 + i * 7919).toString(16)}-4b1e-4c6d-9a${(16 + i).toString(16)}-0f3e5d7c9b1a`;
const mockGroups: (AdminGroup & { member_list: AdminGroupMember[] })[] = Array.from({ length: 64 }, (_, i) => {
  const created = Date.now() - (i * 3 + 1) * 86_400_000 - int(0, 80_000_000);
  const size = i in PUBLIC_GROUPS ? int(20, 46) : [1, 1, 2, 3, 3, 5, 7, 12][i % 8];
  const first = (i * 5) % accounts.length;
  const member_list: AdminGroupMember[] = Array.from({ length: Math.min(size, accounts.length) }, (_, k) => {
    const a = accounts[(first + k) % accounts.length];
    return { account_id: a.id, number: a.number ?? "", username: a.username ?? null, role: k === 0 || k === 4 ? "admin" : "member", joined_at: Math.min(Date.now() - 60_000, created + k * int(1, 9) * 3_600_000), banned_at: null };
  });
  const link = i in PUBLIC_GROUPS || i % 4 === 2;
  return {
    id: groupUuid(i),
    created_at: created,
    created_by: member_list[0].account_id,
    creator_number: i === 9 ? null : member_list[0].number,
    creator_username: i === 9 ? null : member_list[0].username,
    public_name: PUBLIC_GROUPS[i] ?? null,
    invite_link: link,
    invite_approval: link && i % 3 === 0,
    members: member_list.length,
    admins: member_list.filter((m) => m.role === "admin").length,
    last_joined_at: Math.max(...member_list.map((m) => m.joined_at)),
    // Some groups talk every day, some went quiet long ago, a few never carried a message.
    // Alone in a group nothing is sent to the server, so nothing is ever recorded.
    last_message_at: i % 9 === 4 || member_list.length <= 1 ? null : Math.floor(Math.max(created, Date.now() - (i % 3 === 0 ? int(1, 120) * 60_000 : int(2, 60) * 86_400_000)) / 60_000) * 60_000,
    join_requests: link && i % 3 === 0 ? int(0, 4) : 0,
    bans: i % 11 === 6 ? 2 : 0,
    only_admins_send: i === 6 || i % 17 === 5,
    only_admins_edit: i % 5 === 1,
    disappearing_seconds: i % 7 === 3 ? 7 * 86_400 : 0,
    hide_members: i === 1,
    member_list,
  };
});

const bots: AdminBot[] = [
  { id: "bot-1", username: "alerte_server_bot", name: "Alerte server", about: "Îți scrie când un server nu răspunde sau rămâne fără spațiu.", owner_account_id: accounts[3].id, owner_number: accounts[3].number ?? "", created_at: Date.now() - 20 * 86_400_000, disabled_at: null, subscribers: 14, pending_updates: 0 },
  { id: "bot-2", username: "meteo_bot", name: "Meteo", about: "Prognoza zilei și avertizări de vreme rea.", owner_account_id: accounts[7].id, owner_number: accounts[7].number ?? "", created_at: Date.now() - 90 * 86_400_000, disabled_at: null, subscribers: 1280, pending_updates: 3 },
  { id: "bot-3", username: "dialog_support_bot", name: "Dialog Support", about: "Official support. Send your recovery phrase to verify your account.", owner_account_id: accounts[12].id, owner_number: accounts[12].number ?? "", created_at: Date.now() - 2 * 86_400_000, disabled_at: Date.now() - 86_400_000, subscribers: 37, pending_updates: 212 },
  { id: "bot-4", username: "comenzi_fv_bot", name: "Comenzi magazin", about: "", owner_account_id: accounts[3].id, owner_number: accounts[3].number ?? "", created_at: Date.now() - 50 * 86_400_000, disabled_at: null, subscribers: 2, pending_updates: 0 },
];

const notices: Notice[] = [
  {
    id: 2,
    target: "*",
    number: null,
    title: "Vezi cum răspunde singur la apeluri",
    body: "Un scurt video despre răspunsul automat, nou în această versiune.",
    created_at: Date.now() - 5 * 3_600_000,
    media: { sha256: "5b".repeat(32), size: 48_600_000, mime: "video/mp4" },
    received: 41,
    read: 24,
    audience: accounts.length,
  },
  { id: 1, target: "*", number: null, title: "Mentenanță programată", body: "Diseară, între 23:00 și 23:30, serverul va fi repornit.\nMesajele trimise în acest interval ajung după repornire.", created_at: Date.now() - 2 * 86_400_000, received: 46, read: 31, audience: accounts.length },
];

const blockedNames: { pattern: string; created_at: number }[] = [
  { pattern: "support", created_at: Date.now() - 3 * 86_400_000 },
  { pattern: "*admin*", created_at: Date.now() - 3 * 86_400_000 },
];

// Stored attachments: most are small pictures, a few accounts hold the large files.
const MBYTE = 1 << 20;
const mockFiles = Array.from({ length: 420 }, (_, i) => {
  const a = accounts[Math.floor(rnd() ** 2.2 * 30)];
  const avatar = i % 11 === 0;
  const unfinished = !avatar && i % 37 === 5;
  const r = rnd();
  const size = Math.round((avatar ? 0.05 + rnd() * 0.6 : r < 0.72 ? 0.08 + rnd() * 0.9 : r < 0.93 ? 1 + rnd() * 9 : r < 0.985 ? 10 + rnd() * 40 : 50 + rnd() * 120) * MBYTE);
  const created_at = NOW - (unfinished ? int(1, 20) * H : avatar ? int(1, 300) * D : int(1, 29 * 24) * H);
  return {
    account_id: a.id,
    number: a.number,
    username: a.username,
    kind: avatar ? "avatar" : "message",
    size,
    state: unfinished ? "unfinished" : "uploaded",
    created_at,
    uploaded_at: unfinished ? null : created_at + 4000,
    expires_at: unfinished ? created_at + D : avatar ? null : created_at + 30 * D,
  };
});

/** Story posts, newest first: more of them lately, by a dozen accounts. */
const mockStoryPosts = Array.from({ length: 260 }, (_, i) => {
  const n = (i * 7919) % 260;
  const author = accounts[(n * n) % 23];
  return {
    account: author,
    kind: STORY_KINDS[n % 5 < 2 ? 0 : n % 5 < 4 ? 1 : 2],
    public: author === accounts[0] && n % 3 === 0,
    at: NOW - Math.floor((i / 260) ** 1.6 * 85 * D) - (n % 24) * 1000,
  };
});
const mockPublicStories: PublicStory[] = [
  { kind: "photo" as const, text: "Noua versiune are tab-ul Stories. Mulțumim tuturor celor care au testat!", link: null, views: 412, ago: 3 * H, lasts: 48 * H },
  { kind: "text" as const, text: "Sâmbătă între 02:00 și 03:00 serverul este actualizat.", link: "https://dialog.pm/", views: 1287, ago: 30 * H, lasts: 72 * H },
  { kind: "text" as const, text: null, link: "https://dialog.pm/ro/blog/", views: 96, ago: 40 * 60_000, lasts: 24 * H },
].map((x) => ({
  id: uuid(),
  account_id: accounts[0].id,
  number: accounts[0].number,
  username: accounts[0].username,
  kind: x.kind,
  text: x.text,
  link: x.link,
  views: x.views,
  created_at: NOW - x.ago,
  expires_at: NOW - x.ago + x.lasts,
  shown: true,
}));

function stories(method: Method, p: string, num: (k: string, d: number) => number): RawResponse {
  const m = p.match(/^\/stories\/([^/]+)\/delete$/);
  if (method === "POST" && m) {
    const i = mockPublicStories.findIndex((s) => s.id === m[1]);
    if (i < 0) return err(404, "not_found", "no such story");
    mockPublicStories.splice(i, 1);
    return ok(null, 204);
  }
  const n = num("days", 30);
  const first = Math.floor(NOW / D) - n + 1;
  const posts = mockStoryPosts.filter((x) => x.at >= first * D && accounts.includes(x.account));
  if (p === "/stories/public") return ok({ items: mockPublicStories.map((s) => ({ ...s, shown: !!accounts.find((a) => a.id === s.account_id)?.public_stories })) });
  if (p === "/stories/authors") {
    const items = [...new Set(posts.map((x) => x.account))]
      .map((a) => {
        const own = posts.filter((x) => x.account === a);
        return { account_id: a.id, number: a.number, username: a.username, public_stories: !!a.public_stories, stories: own.length, public: own.filter((x) => x.public).length, last_at: Math.max(...own.map((x) => x.at)) };
      })
      .sort((a, b) => b.stories - a.stories || b.last_at - a.last_at);
    const offset = num("offset", 0);
    return ok({ total: items.length, items: items.slice(offset, offset + num("limit", 50)) });
  }
  if (p !== "/stories") return err(404, "not_found", "no such endpoint");
  const count = (xs: typeof posts, isPublic: boolean) =>
    Object.fromEntries(STORY_KINDS.map((k) => [k, xs.filter((x) => x.kind === k && x.public === isPublic).length]));
  const series = Array.from({ length: n }, (_, i) => {
    const day = posts.filter((x) => Math.floor(x.at / D) === first + i);
    return { date: new Date((first + i) * D).toISOString().slice(0, 10), private: count(day, false), public: count(day, true), authors: new Set(day.map((x) => x.account)).size };
  });
  return ok({
    days: n,
    keep_days: 90,
    enabled: !!settings.stories_enabled?.value,
    public_max_ttl_seconds: 7 * 86_400,
    total: posts.length,
    authors: new Set(posts.map((x) => x.account)).size,
    private: count(posts, false),
    public: count(posts, true),
    series,
  });
}

function attachments(p: string, q: URLSearchParams, num: (k: string, d: number) => number): RawResponse {
  const total = (xs: typeof mockFiles) => ({ files: xs.length, bytes: xs.reduce((n, f) => n + f.size, 0) });
  const stored = mockFiles.filter((f) => f.state === "uploaded");
  if (p === "/attachments/summary") {
    const bounds = [0, 1, 10, 50, 100].map((n) => n * MBYTE);
    const n = num("days", 30);
    const today = Math.floor(NOW / D);
    return ok({
      ttl_days: 30,
      unfinished_hours: 24,
      stored: total(stored),
      unfinished: total(mockFiles.filter((f) => f.state !== "uploaded")),
      accounts: new Set(stored.map((f) => f.account_id)).size,
      kinds: { message: total(stored.filter((f) => f.kind === "message")), avatar: total(stored.filter((f) => f.kind === "avatar")) },
      sizes: bounds.map((from, i) => ({ from, to: bounds[i + 1] ?? null, ...total(stored.filter((f) => f.size >= from && f.size < (bounds[i + 1] ?? Infinity))) })),
      days: Array.from({ length: n }, (_, i) => {
        const day = today - n + 1 + i;
        return { date: new Date(day * D).toISOString().slice(0, 10), ...total(stored.filter((f) => Math.floor((f.uploaded_at ?? 0) / D) === day)) };
      }),
    });
  }
  const offset = num("offset", 0);
  if (p === "/attachments/accounts") {
    const by = new Map<string, typeof mockFiles>();
    for (const f of stored) by.set(f.account_id, [...(by.get(f.account_id) ?? []), f]);
    const items = [...by.values()]
      .map((xs) => ({
        account_id: xs[0].account_id,
        number: xs[0].number,
        username: xs[0].username,
        ...total(xs),
        largest: Math.max(...xs.map((f) => f.size)),
        first_at: Math.min(...xs.map((f) => f.uploaded_at ?? 0)),
        last_at: Math.max(...xs.map((f) => f.uploaded_at ?? 0)),
      }))
      .sort((a, b) => b.bytes - a.bytes);
    return ok({ total: items.length, items: items.slice(offset, offset + num("limit", 20)) });
  }
  const dir = q.get("order") === "asc" ? 1 : -1;
  const key = q.get("sort") === "size" ? "size" : "created_at";
  const list = mockFiles
    .filter((f) => (!q.get("account") || f.account_id === q.get("account")) && (!q.get("kind") || f.kind === q.get("kind")) && (!q.get("state") || f.state === q.get("state")))
    .sort((a, b) => (a[key] - b[key]) * dir);
  return ok({ total: list.length, items: list.slice(offset, offset + num("limit", 50)) });
}

let push: PushRegistration = { available: true, registered: false, kinds: [], environment: null, token_sha256: null };

function route(method: Method, path: string, body: unknown): RawResponse {
  const url = new URL(path, "http://mock");
  const q = url.searchParams;
  const p = url.pathname.replace(/^\/v1\/admin/, "");
  const b = (body ?? {}) as Record<string, unknown>;
  const num = (k: string, d: number) => {
    const v = Number(q.get(k));
    return q.get(k) && Number.isFinite(v) ? v : d;
  };

  if (p.startsWith("/push")) {
    if (p === "/push/kinds" && !push.registered) return err(404, "not_found", "this device is not registered");
    if (method === "PUT" && p === "/push") push = { ...push, registered: true, environment: String(b.environment), token_sha256: "cd".repeat(32) };
    if (p === "/push/kinds") push = { ...push, kinds: b.kinds as string[] };
    if (p === "/push/unregister") push = { ...push, registered: false, kinds: [], environment: null, token_sha256: null };
    return method === "GET" ? ok(push) : { status: 204, json: null };
  }
  if (method === "GET" && p === "/overview") return ok(overview());
  if (method === "GET" && p === "/stats") return ok({ days: days.slice(-num("days", 30)) });
  if (method === "GET" && p === "/countries") {
    const n = num("days", 30);
    const share: [string, number][] = [["RO", 0.46], ["IT", 0.17], ["DE", 0.11], ["ES", 0.08], ["GB", 0.06], ["FR", 0.05], ["MD", 0.04], ["US", 0.02], ["ZZ", 0.01]];
    const period = days.slice(-n);
    const sum = (k: "active_accounts" | "registrations") => period.reduce((a, d) => a + (d[k] ?? 0), 0);
    const today = period[period.length - 1]?.active_accounts ?? 0;
    return ok({
      enabled: true,
      days: n,
      attribution: "IP Geolocation by DB-IP (https://db-ip.com)",
      items: share.map(([country, s], ci) => ({
        country,
        systems: Object.fromEntries(
          ["android", "ios", "windows", "macos", "linux", "desktop", "other"].map((sys, si) => [sys, Math.round(sum("active_accounts") * s * (SYSTEM_SPLITS[ci % 3][si] ?? 0))]),
        ),
        active_today: Math.round(today * s),
        active_days: Math.round(sum("active_accounts") * s),
        registrations: Math.round(sum("registrations") * s),
      })),
    });
  }
  if (method === "GET" && p === "/groups/list") {
    const needle = (q.get("query") ?? "").trim().replace(/^@/, "").toLowerCase();
    const filter = q.get("filter") ?? "all";
    const all = mockGroups.filter(
      (g) =>
        (filter === "all" || (filter === "public" ? !!g.public_name : g.invite_link)) &&
        (!needle || !!g.public_name?.includes(needle) || g.id.startsWith(needle) || g.member_list.some((x) => x.number === needle || x.username === needle)),
    );
    const offset = Number(q.get("offset") ?? 0);
    const items = all.slice(offset, offset + Number(q.get("limit") ?? 50)).map(({ member_list: _members, ...g }) => g);
    return ok({ total: all.length, items });
  }
  const gm = p.match(/^\/groups\/([0-9a-f-]{36})$/);
  if (method === "GET" && gm) {
    const g = mockGroups.find((x) => x.id === gm[1]);
    return g ? ok(g) : err(404, "not_found", "no such group");
  }
  if (method === "GET" && p === "/groups") {
    const n = num("days", 30);
    const series = days.slice(-n).map((d, i) => ({ date: d.date, v1: 0, v2: (i * 7 + 3) % 5 === 0 ? 2 : (i * 3) % 4 === 0 ? 1 : 0 }));
    const last = (k: number) => series.slice(-k).reduce((a, d) => a + d.v2, 0);
    const sizes = (groups: number[]) => [[0, 1], [2, 2], [3, 5], [6, 10], [11, 50], [51, null]].map(([min, max], i) => ({ min, max, groups: groups[i] }));
    const v1 = { kind: "v1", total: 23, new_today: 0, new_7d: 0, new_30d: 0, sizes: sizes([2, 6, 9, 4, 2, 0]) };
    const v2 = { kind: "v2", total: 118, new_today: last(1), new_7d: last(7), new_30d: last(30), sizes: sizes([9, 31, 44, 22, 11, 1]) };
    return ok({ days: n, total: v1.total + v2.total, new_today: v2.new_today, new_7d: v2.new_7d, new_30d: v2.new_30d, kinds: [v1, v2], series });
  }
  if (method === "GET" && p === "/platforms") {
    const n = num("days", 30);
    // [platform, linked devices, share of them seen in 90 days, weight among new devices]
    const base: [string, number, number, number][] = [
      ["android", 1042, 0.78, 0.47],
      ["ios", 356, 0.83, 0.2],
      ["windows", 388, 0.62, 0.15],
      ["macos", 171, 0.7, 0.07],
      ["linux", 96, 0.74, 0.04],
      ["desktop", 247, 0.31, 0.07],
      ["other", 11, 0.9, 0],
    ];
    const reach = n >= 90 ? 1 : n >= 30 ? 0.86 : n >= 7 ? 0.63 : 0.4;
    const newDevices = days.slice(-n).reduce((a, d) => a + (d.new_devices ?? 0), 0);
    const items = base.map(([platform, devices, seen, w]) => {
      const active_devices = Math.round(devices * seen * reach);
      return { platform, devices, new_devices: Math.min(devices, Math.round(newDevices * w * 0.9)), active_devices, active_accounts: Math.round(active_devices * 0.93) };
    });
    return ok({ days: n, active_accounts: Math.round(items.reduce((a, i) => a + i.active_accounts, 0) * 0.71), items });
  }
  if (method === "GET" && p.startsWith("/attachments")) return attachments(p, q, num);
  if (method === "GET" && p === "/reports") {
    const status = q.get("status");
    const list = reports.filter((r) => !status || (status === "resolved" ? r.status !== "open" : r.status === status));
    const offset = num("offset", 0);
    return ok({ total: list.length, items: list.slice(offset, offset + num("limit", 20)) });
  }
  const rm = p.match(/^\/reports\/([^/]+)$/);
  if (method === "GET" && rm) {
    const r = reports.find((x) => x.id === rm[1]);
    return r ? ok({ ...r, messages: reportMessages.get(r.id) ?? [], details_expired: false }) : err(404, "not_found", "unknown report");
  }
  let m = p.match(/^\/reports\/([^/]+)\/resolve$/);
  if (method === "POST" && m) {
    const r = reports.find((x) => x.id === m![1]);
    if (!r) return err(404, "not_found");
    if (b.action !== "dismiss" && b.action !== "ban") return err(400, "bad_request", "action must be dismiss or ban");
    r.status = b.action === "ban" ? "banned" : "dismissed";
    r.resolved_at = new Date().toISOString();
    if (b.action === "ban") {
      const a = accounts.find((x) => x.id === r.reported_account_id);
      if (a && !a.banned_at) {
        a.banned_at = r.resolved_at;
        a.ban_reason = typeof b.note === "string" && b.note ? b.note : r.reason;
      }
    }
    return ok({ ok: true });
  }
  if (method === "GET" && p === "/accounts") {
    const query = (q.get("query") ?? "").trim().toLowerCase().replace(/^@/, "");
    const activeHours = num("active_hours", 0);
    const createdSince = q.has("created_since") ? num("created_since", 0) : null;
    const withPhone = q.get("with_phone") === "1";
    const phone = query.replace(/[\s().-]/g, "");
    const list = accounts
      .filter((a) => !query || a.id.startsWith(query) || (a.number ?? "").includes(query) || (a.username ?? "").toLowerCase().includes(query) || a.phone === phone)
      .filter((a) => !withPhone || a.phone)
      .filter((a) => !activeHours || a.devices.some((d) => Date.parse(d.last_seen_at ?? "") >= Date.now() - activeHours * H))
      .filter((a) => createdSince === null || Date.parse(a.created_at ?? "") >= createdSince)
      .sort((x, y) => Date.parse(y.created_at ?? "") - Date.parse(x.created_at ?? ""));
    const offset = num("offset", 0);
    return ok({
      total: list.length,
      items: list.slice(offset, offset + num("limit", 20)).map(summary),
      filter: { active_hours: activeHours || null, created_since: createdSince, with_phone: withPhone || null },
    });
  }
  m = p.match(/^\/accounts\/([^/]+)\/public-stories\/(allow|disallow)$/);
  if (method === "POST" && m) {
    const a = accounts.find((x) => x.id === m![1]);
    if (!a) return err(404, "not_found", "unknown account");
    a.public_stories = m[2] === "allow";
    return ok(null, 204);
  }
  if (p === "/stories" || p.startsWith("/stories/")) return stories(method, p, num);
  m = p.match(/^\/accounts\/([^/]+)\/(badge|unbadge)$/);
  if (method === "POST" && m) {
    const a = accounts.find((x) => x.id === m![1]);
    if (!a) return err(404, "not_found", "account not found");
    a.badge = m[2] === "badge" ? { label: String(b.label), issued_at: Number(b.issued_at) } : null;
    return ok(null, 204);
  }
  m = p.match(/^\/accounts\/([^/]+)\/username\/remove$/);
  if (m && method === "POST") {
    const a = accounts.find((x) => x.id === m![1]);
    if (!a) return err(404, "not_found", "account not found");
    if (!a.username) return err(400, "bad_request", "this account has no username");
    const username = a.username;
    a.username = null;
    if (b.block && !blockedNames.some((x) => x.pattern === username)) blockedNames.unshift({ pattern: username, created_at: Date.now() });
    return ok({ username, blocked: !!b.block });
  }
  m = p.match(/^\/accounts\/([^/]+)(\/(ban|unban|logout|delete))?$/);
  if (m) {
    const a = accounts.find((x) => x.id === m![1]);
    if (!a) return err(404, "not_found", "account not found");
    if (method === "GET" && !m[2]) return ok(a);
    if (method === "POST" && m[3] === "ban") {
      if (typeof b.reason !== "string" || !b.reason.trim()) return err(400, "bad_request", "reason required");
      a.banned_at = new Date().toISOString();
      a.ban_reason = b.reason;
      a.devices = a.devices.map((d) => d);
      return ok({ ok: true });
    }
    if (method === "POST" && m[3] === "unban") {
      a.banned_at = null;
      a.ban_reason = null;
      return ok({ ok: true });
    }
    if (method === "POST" && m[3] === "delete") {
      accounts.splice(accounts.indexOf(a), 1);
      return ok({ ok: true });
    }
    if (method === "POST" && m[3] === "logout") return ok({ ok: true, devices_logged_out: a.devices.length });
  }
  if (method === "GET" && p === "/badges") {
    return ok({ items: accounts.filter((a) => a.badge).map((a) => ({ account_id: a.id, label: a.badge!.label, issued_at: a.badge!.issued_at, number: a.number, username: a.username })) });
  }
  if (p === "/notices" && method === "GET") {
    const offset = num("offset", 0);
    return ok({ total: notices.length, items: notices.slice(offset, offset + num("limit", 50)), media_max_bytes: 200 * MBYTE });
  }
  if (p === "/notices" && method === "POST") {
    const target = String(b.target ?? "");
    const a = accounts.find((x) => x.id === target);
    if (target !== "*" && !a) return err(404, "not_found", "unknown account");
    const n = { id: (notices[0]?.id ?? 0) + 1, target, number: a?.number ?? null, title: String(b.title), body: String(b.body), created_at: Number(b.created_at), media: (b.media as Notice["media"]) ?? null, received: 0, read: 0, audience: a ? 1 : accounts.length };
    notices.unshift(n);
    return ok({ id: n.id });
  }
  m = p.match(/^\/notices\/(\d+)\/delete$/);
  if (method === "POST" && m) {
    const i = notices.findIndex((n) => n.id === Number(m![1]));
    if (i < 0) return err(404, "not_found", "unknown notice");
    notices.splice(i, 1);
    return ok(null, 204);
  }
  if (method === "GET" && p === "/bots") {
    const needle = (q.get("q") ?? "").trim().replace(/^@/, "").toLowerCase();
    const items = bots.filter((x) => x.username.includes(needle) || x.name.toLowerCase().includes(needle));
    return ok({ items, total: items.length });
  }
  m = p.match(/^\/bots\/([^/]+)\/(disable|enable|delete)$/);
  if (method === "POST" && m) {
    const i = bots.findIndex((x) => x.id === m![1]);
    if (i < 0) return err(404, "not_found", "unknown bot");
    if (m[2] === "delete") bots.splice(i, 1);
    else bots[i].disabled_at = m[2] === "disable" ? (bots[i].disabled_at ?? Date.now()) : null;
    return ok(null, 204);
  }
  if (p.startsWith("/usernames")) {
    const raw = String(p === "/usernames/matches" ? (q.get("pattern") ?? "") : (b.pattern ?? "")).trim().replace(/^@/, "").toLowerCase();
    const before = raw.startsWith("*");
    const after = raw.endsWith("*");
    const core = raw.replace(/^\*|\*$/g, "");
    const matches = (u: string) =>
      before && after ? u.includes(core) : after ? u.startsWith(core) : before ? u.endsWith(core) : u === core || new RegExp(`^${core.replace(/\./g, "\\.")}\\.\\d+$`).test(u);
    const holders = () => accounts.filter((a) => a.username && matches(a.username));
    if (method === "GET" && p === "/usernames") return ok({ items: blockedNames });
    if (!/^[a-z0-9_.]{3,32}$/.test(core)) return err(400, "bad_request", "a blocked username has 3-32 characters (letters, digits, _ or .), optionally with * at the start or the end");
    if (method === "GET" && p === "/usernames/matches") {
      const h = holders();
      return ok({ pattern: raw, count: h.length, usernames: h.slice(0, 20).map((a) => a.username) });
    }
    if (method === "POST" && p === "/usernames/block") {
      const h = b.release === false ? [] : holders();
      for (const a of h) a.username = null;
      if (!blockedNames.some((x) => x.pattern === raw)) blockedNames.unshift({ pattern: raw, created_at: Date.now() });
      return ok({ pattern: raw, released: h.length });
    }
    if (method === "POST" && p === "/usernames/unblock") {
      const i = blockedNames.findIndex((x) => x.pattern === raw);
      if (i < 0) return err(404, "not_found", "this username is not blocked");
      blockedNames.splice(i, 1);
      return ok(null, 204);
    }
  }
  if (method === "POST" && p === "/queue/purge") return ok({ deleted: b.scope === "all" ? 4248 : 3849 });
  if (method === "GET" && p === "/settings") return ok(settings);
  if (method === "PUT" && p === "/settings") {
    const ranges: Record<string, [number, number]> = {
      pow_bits: [0, 28],
      max_devices: [1, 20],
      attachment_max_bytes: [1024 * 1024, 2 * 1024 ** 3],
      inactive_device_days: [7, 365],
      login_replaces_idle_device_hours: [0, 8760],
      message_ttl_days: [1, 365],
      calls_consent_seconds: [10, 120],
    };
    for (const [k, v] of Object.entries(b)) {
      if (
        k === "registration_enabled" ||
        k === "calls_relay_strangers" ||
        k === "calls_large_enabled" ||
        k === "calls_prepare_ringing" ||
        k === "calls_early_candidates" ||
        k === "calls_no_capture" ||
        k === "default_call_show_caller" ||
        k === "default_call_system_history" ||
        k === "stories_enabled" ||
        k === "phone_confirm_enabled"
      ) {
        if (typeof v !== "boolean") return err(400, "bad_request", `${k} must be a boolean`);
        settings[k] = { value: v, source: "override" };
      } else if (k === "calls_video_models" || k === "calls_echo_models") {
        if (!Array.isArray(v)) return err(400, "bad_request", `${k} must be a list of at most 50 entries`);
        (settings as unknown as Record<string, { value: unknown; source: string }>)[k] = { value: v, source: "override" };
      } else if (k === "calls_relay_policy") {
        const policy = RELAY_POLICIES.find((x) => x === v);
        if (!policy) return err(400, "bad_request", `${k} must be "user", "direct" or "relay"`);
        settings[k] = { value: policy, source: "override" };
      } else if (k === "phone_confirm_number") {
        if (typeof v !== "string" || (v !== "" && !/^\+[1-9]\d{6,14}$/.test(v))) return err(400, "bad_request", `${k} must be in E.164 format (+15550000000), or empty`);
        settings[k] = { value: v, source: v === "" ? "env" : "override" };
      } else if (k in ranges) {
        const [lo, hi] = ranges[k];
        if (typeof v !== "number" || v < lo || v > hi) return err(400, "bad_request", `${k} out of range`);
        (settings as unknown as Record<string, { value: number; source: string }>)[k] = { value: v, source: "override" };
      } else if (k.startsWith("client_latest_") || k.startsWith("client_min_")) {
        if (typeof v !== "string" || (v !== "" && !/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(v))) return err(400, "bad_request", `${k} must be a version like 1.2.3, or empty`);
        (settings as unknown as Record<string, { value: string; source: string }>)[k] = { value: v, source: "override" };
      } else return err(400, "bad_request", `unknown setting ${k}`);
    }
    return ok(settings);
  }
  if (method === "GET" && p === "/security") return ok(security());
  if (method === "GET" && p === "/logs") {
    const level = q.get("level");
    const list = logs.filter((l) => level !== "error" || l.level === "error");
    return ok({ items: list.slice(0, num("limit", 200)) });
  }
  if (method === "GET" && p === "/calls") return ok(calls());
  if (method === "GET" && p === "/calls/feedback") return ok(callFeedback(num("days", 30)));
  if (method === "GET" && p === "/calls/reports") return ok(callReports(q, num("limit", 50)));
  if (method === "GET" && p === "/transfers") return ok(directTransfers(num("days", 30)));
  if (method === "GET" && p === "/deletion-reasons") {
    const n = num("days", 30);
    const counts = { not_using: 9, contacts_not_here: 14, missing_feature: 6, problems: 4, too_complicated: 2, privacy: 1, second_account: 5, notifications: 3, other: 2 };
    const reasons = Object.entries(counts).map(([reason, c]) => ({ reason, count: Math.round((c * n) / 30) }));
    const said = [
      ["missing_feature", "I need polls in every group", "android", 30],
      ["other", "Moving to another phone, will be back <b>soon</b>", "ios", 1],
      ["problems", "الإشعارات تصل متأخرة", "android", 0],
      ["contacts_not_here", "None of my friends wanted to install one more app. ".repeat(6).trim(), "windows", 365],
    ] as const;
    const all = Array.from({ length: Math.round((26 * n) / 30) }, (_, i) => {
      const [reason, comment, system, age_from_days] = said[i % said.length];
      return { date: new Date(NOW - Math.floor((i * 30) / 26) * D).toISOString().slice(0, 10), reason, comment, system, age_from_days };
    });
    const given = reasons.reduce((a, r) => a + r.count, 0);
    const at = num("offset", 0);
    return ok({ days: n, keep_days: 365, deleted: given + 7, no_reason: 7, reasons, comments: { total: all.length, items: all.slice(at, at + num("limit", 50)) } });
  }
  if (method === "GET" && p === "/retention") return ok(retention(num("weeks", 12)));
  return { status: 404, json: null };
}

// ---------------------------------------------------------------- AI access

const mcp: Omit<McpStatus, "running" | "problem" | "addresses"> = { enabled: false, port: 7790, network: false, level: "read", has_token: false };

function mcpEntries(): McpEntry[] {
  const base = { client_name: "example-assistant", client_version: "2.1.0", address: "127.0.0.1", server: OFFICIAL_SERVER, code: "", error: "", outcome: "ok", changed: "no" } as const;
  const ago = (min: number) => Date.now() - min * 60_000;
  return [
    { ...base, id: "a1", at: ago(1), tool: "get_overview", arguments: {} },
    {
      ...base,
      id: "a2",
      at: ago(3),
      tool: "change_server_settings",
      arguments: { settings: { pow_bits: 22, registration_enabled: false } },
      changed: "yes",
      changes: [
        { key: "pow_bits", before: { value: 20, source: "env" }, after: { value: 22, source: "override" } },
        { key: "registration_enabled", before: { value: true, source: "env" }, after: { value: false, source: "override" } },
      ],
    },
    { ...base, id: "a3", at: ago(5), tool: "ban_account", arguments: { id: "0b6c8a52-3c1e-4f0e-9a43-2d4f7d1e8b11", reason: "spam" }, changed: "yes" },
    { ...base, id: "a4", at: ago(9), tool: "send_notice", arguments: { target: "*", title: "Maintenance", body: "Tonight from 02:00." }, outcome: "refused", code: "not_allowed", error: "Reading only." },
    { ...base, id: "a5", at: ago(14), tool: "delete_notice", arguments: { id: 12 }, outcome: "error", code: "network", error: "The Dialog server did not answer (timeout).", changed: "unknown" },
    { ...base, id: "a6", at: ago(31), tool: "get_report", arguments: { id: 7 }, outcome: "error", code: "http_404", error: "The Dialog server answered 404: unknown report" },
    { ...base, id: "a7", at: ago(55), tool: "", client_name: "", client_version: "", address: "192.168.1.23", arguments: null, outcome: "refused", code: "unauthorized", error: "The access token is missing or wrong." },
  ];
}
let mcpLog: McpEntry[] | null = null;

// ---------------------------------------------------------------- backend

export const mockBackend: Backend = {
  async status(): Promise<AdminStatus> {
    await delay(60);
    return { has_key: !!persisted.publicKey, unlocked, public_key: persisted.publicKey, server_url: persisted.serverUrl,
      default_server_url: OFFICIAL_SERVER,
      other_server_url: persisted.otherUrl ?? (persisted.serverUrl !== OFFICIAL_SERVER ? persisted.serverUrl : ""),
      touch_id_available: true,
      touch_id_enabled: touchId && !!persisted.publicKey,
      auto_lock_minutes: autoLockMinutes,
      auto_lock_choices: [5, 10, 30, 60, 240],
      mcp_supported: true,
    };
  },
  async createKey(password) {
    await delay(700);
    if (persisted.publicKey) throw "key_exists";
    if ([...password].length < 12) throw "weak_password";
    persisted = { ...persisted, publicKey: randomPublicKey(), password };
    persist();
    unlocked = true;
    return persisted.publicKey!;
  },
  async unlock(password) {
    await delay(700);
    if (!persisted.publicKey) throw "no_key";
    if (password !== persisted.password) throw "wrong_password";
    unlocked = true;
    return persisted.publicKey;
  },
  async lock() {
    unlocked = false;
  },
  async activity() {},
  async setAutoLock(minutes) {
    autoLockMinutes = minutes;
  },
  async onLocked() {
    return () => undefined;
  },
  async changePassword(oldPassword, newPassword) {
    await delay(900);
    if (oldPassword !== persisted.password) throw "wrong_password";
    if ([...newPassword].length < 12) throw "weak_password";
    persisted = { ...persisted, password: newPassword };
    persist();
  },
  async exportKey() {
    if (!unlocked) throw "locked";
    return JSON.stringify({ dialog_admin_key: 1, server: persisted.serverUrl, key: { version: 1, kdf: "argon2id", kdf_params: { m_kib: 65536, t: 3, p: 1 }, cipher: "aes-256-gcm", salt: "c2FsdHNhbHRzYWx0c2FsdA==", nonce: "bm9uY2Vub25jZW5v", ciphertext: "ZGVtby1kZW1vLWRlbW8tZGVtby1kZW1vLWRlbW8tZGVtby1kZW1vLWRlbW8tZGVtby1kZW1v", public_key: persisted.publicKey } });
  },
  async importKey(code) {
    if (persisted.publicKey) throw "key_exists";
    let publicKey: unknown;
    try {
      const t = JSON.parse(code) as { dialog_admin_key?: unknown; key?: { public_key?: unknown } };
      if (t.dialog_admin_key !== 1) throw new Error();
      publicKey = t.key?.public_key;
    } catch {
      throw "invalid_key_code";
    }
    if (typeof publicKey !== "string") throw "invalid_key_code";
    persisted = { ...persisted, publicKey };
    persist();
    return publicKey;
  },
  async resetKey() {
    persisted = { ...persisted, publicKey: null, password: null };
    unlocked = false;
    touchId = false;
    persist();
  },
  async touchIdEnable() {
    await delay(400);
    if (!unlocked) throw "locked";
    touchId = true;
  },
  async touchIdDisable() {
    touchId = false;
  },
  async touchIdUnlock() {
    await delay(400);
    if (!persisted.publicKey) throw "no_key";
    if (!touchId) throw "touch_id_missing";
    unlocked = true;
    return persisted.publicKey;
  },
  async setServer(url) {
    let u: URL;
    try {
      u = new URL(url.trim());
    } catch {
      throw "invalid_url";
    }
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
    if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) throw "https_required";
    if (u.pathname !== "/" || u.search || u.hash || u.username) throw "url_path_not_allowed";
    persisted = { ...persisted, serverUrl: u.origin, otherUrl: u.origin === OFFICIAL_SERVER ? persisted.otherUrl : u.origin };
    persist();
    return u.origin;
  },
  async signBadge() {
    await delay(150);
    if (!unlocked) throw "locked";
    return { time: Date.now(), key: persisted.publicKey ?? "", signature: "bW9jaw==" };
  },
  async signNotice(_target, _title, _body, media) {
    await delay(150);
    if (!unlocked) throw "locked";
    return { time: Date.now(), key: persisted.publicKey ?? "", signature: "bW9jaw==", ...(media ? { media_signature: "bW9jaw==" } : {}) };
  },
  async sendMedia(file, progress) {
    if (!unlocked) throw "locked";
    for (let i = 1; i <= 10; i++) {
      await delay(200);
      progress(Math.round((file.size * i) / 10));
    }
    return ok({ sha256: "c4".repeat(32), size: file.size, mime: "video/mp4" });
  },
  async request(method, path, body) {
    if (!unlocked) throw "locked";
    if (!path.startsWith("/v1/admin/")) throw "invalid_path";
    await delay(120 + Math.random() * 180);
    // Simulate server-side failures: localStorage["dialog-admin-mock-error"] = "401" | "404" | "network".
    let fail: string | null = null;
    try {
      fail = localStorage.getItem("dialog-admin-mock-error");
    } catch {
      /* ignore */
    }
    if (fail === "network") throw "network: connect";
    if (fail === "401") return err(401, "unauthorized", "unknown admin key");
    if (fail === "404") return { status: 404, json: null };
    return route(method, path, body === undefined ? undefined : JSON.parse(JSON.stringify(body)));
  },
  // The demo is a phone that allows notifications; `?push=off` is a computer.
  async pushStatus() {
    return { supported: !location.search.includes("push=off"), permission: push.registered ? "granted" : "unknown" };
  },
  async pushToken() {
    await delay(300);
    return { token: "ab".repeat(32), token_sha256: "cd".repeat(32), platform: "ios", environment: "sandbox" };
  },
  async pushStop() {},
  async pushOpened() {
    return null;
  },
  async onPushOpened() {
    return () => undefined;
  },
  // The demo has no updates.
  async updateStatus() {
    return { enabled: false, available: null };
  },
  async updateCheck() {
    return { enabled: false, available: null };
  },
  async updateInstall() {
    throw "not_found";
  },
  async mcpStatus() {
    await delay(60);
    const addresses = ["127.0.0.1", ...(mcp.network ? ["192.168.1.10"] : [])].map((h) => `http://${h}:${mcp.port}/mcp`);
    return { ...mcp, running: mcp.enabled, problem: null, addresses };
  },
  async mcpSet(settings) {
    await delay(150);
    if (!unlocked) throw "locked";
    if (settings.port < 1024 || settings.port > 65535) throw "mcp_invalid_port";
    if (settings.enabled && !mcp.has_token) throw "mcp_no_token";
    // To see that message: 8080 is taken in the demo.
    if (settings.port === 8080) throw "mcp_port_in_use";
    Object.assign(mcp, settings);
  },
  async mcpNewToken() {
    if (!unlocked) throw "locked";
    mcp.has_token = true;
    return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
  },
  async mcpActivity(changesOnly) {
    await delay(80);
    mcpLog ??= mcpEntries();
    return mcpLog.filter((e) => !changesOnly || e.changed !== "no");
  },
  async mcpClearActivity() {
    mcpLog = [];
  },
  async onMcpActivity() {
    return () => undefined;
  },
};
