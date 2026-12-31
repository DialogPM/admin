// Response shapes of the admin API (docs/ADMIN-API.md). Any numeric field may be null.

export type N = number | null;

export interface AdminStatus {
  has_key: boolean;
  unlocked: boolean;
  public_key: string | null;
  server_url: string;
  /** The official server, which the app starts with. */
  default_server_url: string;
  /** The admin's own server, kept while the official one is in use ("" when none). */
  other_server_url: string;
  /** This computer can unlock with Touch ID (a Mac with a fingerprint enrolled). */
  touch_id_available: boolean;
  /** "Unlock with Touch ID" is on: the key is also in the Keychain of this Mac. */
  touch_id_enabled: boolean;
  /** What the quick unlock reads on this device: a fingerprint, Face ID, or nothing. */
  biometry?: "touch" | "face" | "";
  /** The app locks itself after this many minutes without use. */
  auto_lock_minutes: number;
  auto_lock_choices: number[];
  /** This copy can let an AI assistant in through MCP: computers only. */
  mcp_supported: boolean;
}

/** What an AI assistant may do: only read, or also change. */
export type McpLevel = "read" | "change";

/** Access for an AI assistant (MCP), as set on this computer. */
export interface McpStatus {
  enabled: boolean;
  port: number;
  /** Other computers of the local network can connect (not encrypted). */
  network: boolean;
  level: McpLevel;
  /** A token exists; only its hash is kept, so it cannot be shown. */
  has_token: boolean;
  /** Something can connect now. */
  running: boolean;
  /** Why not, although it is on: "mcp_port_in_use", "mcp_port_failed: …". */
  problem: string | null;
  /** For the client: this computer's own address, then the one in the network. */
  addresses: string[];
}

/** One call of an AI assistant, or a connection that was refused. */
export interface McpEntry {
  id: string;
  /** Unix milliseconds. */
  at: number;
  /** As the program calls itself. */
  client_name: string;
  client_version: string;
  address: string;
  server: string;
  /** Empty: refused before a tool was named. */
  tool: string;
  arguments: unknown;
  /** `started`: a change whose answer was never written down. */
  outcome: "started" | "ok" | "error" | "refused";
  /** Short code of a refusal or an error ("locked", "unauthorized", "http_404"), or empty. */
  code: string;
  error: string;
  changed: "yes" | "no" | "unknown";
  /** Server settings only: each as the server gave it before and after. */
  changes?: { key: string; before: unknown; after: unknown }[];
}

/** The app's own signed update (src-tauri/src/updater.rs). */
export interface UpdateStatus {
  /** False: this copy is updated by the system or by hand. */
  enabled: boolean;
  available: { version: string; notes: string | null } | null;
}

/** Notifications of this device, as the Rust side knows them (src-tauri/src/push.rs). */
export interface PushStatus {
  /** An iPhone or iPad. */
  supported: boolean;
  permission: "granted" | "denied" | "unknown";
}

export interface PushToken {
  token: string;
  token_sha256: string;
  platform: string;
  environment: "production" | "sandbox";
}

/** GET /v1/admin/push: what the server has for this device. */
export interface PushRegistration {
  /** The server can send notifications at all. */
  available: boolean;
  registered: boolean;
  kinds: string[];
  environment: string | null;
  token_sha256: string | null;
}

export interface RawResponse {
  status: number;
  json: unknown;
}

export interface Overview {
  server: { version: string | null; commit: string | null; started_at: string | null; uptime_s: N; name: string | null };
  /** `aliases`: aliases that exist; `with_aliases`: accounts with at least one (absent on an older server).
   *  `with_phone`: accounts with a verified phone number; `with_phone_discoverable`: those of them that can be found by it (also absent on an older one). */
  accounts: { total: N; new_24h: N; new_7d: N; banned: N; aliases?: N; with_aliases?: N; with_phone?: N; with_phone_discoverable?: N };
  devices: { total: N; active_1h?: N; active_24h: N; active_7d: N; online_now: N };
  messages: { queued_envelopes: N; queued_bytes: N; oldest_queued_at: string | null };
  storage: { attachments_count: N; attachments_bytes: N; vault_bytes: N };
  database: { size_bytes: N };
  system: {
    load_avg: [N, N, N] | null;
    mem_total_bytes: N;
    mem_available_bytes: N;
    disk_total_bytes: N;
    disk_available_bytes: N;
    cpus: N;
    /** Processor time in use over the last seconds, percent of all cores: the whole machine, and the server process alone. Absent on servers from before. */
    cpu_percent?: N;
    process_cpu_percent?: N;
  };
  features: {
    registration_enabled: boolean | null;
    pow_bits: N;
    pow_adaptive?: PowAdaptive | null;
    push_enabled: boolean | null;
    voip_push_enabled: boolean | null;
    turn_enabled: boolean | null;
    groups_v2: boolean | null;
    max_devices: N;
  };
  key_transparency: { log_size: N; last_sequenced_at: string | null };
  moderation: { open_reports: N; banned_accounts: N };
  backup: { last_at: string | null; size_bytes: N } | null;
}

export interface StatsDay {
  date: string;
  registrations: N;
  /** Accounts deleted that day (by their owner, the operator or for inactivity); undefined from older servers. */
  accounts_deleted?: N;
  /** Of those, the ones deleted for inactivity. */
  accounts_deleted_inactive?: N;
  /** Accounts their owner deleted from the app that day; counted from the server version that adds it. */
  accounts_deleted_self?: N;
  new_devices: N;
  envelopes_sent: N;
  attachments_uploaded: N;
  /** Call offers (one per call and callee); undefined from servers that do not count them. */
  calls_started?: N;
  /** Accounts that connected at least once that day. */
  active_accounts?: N;
  /** Times an account started or accepted a call (or joined a group call); undefined from older servers. */
  call_sessions?: N;
  /** Distinct accounts with a call session that day (never which ones). */
  call_accounts?: N;
  /** The most call sessions one account had that day. */
  call_sessions_top?: N;
  /** Sends to a group (one per request: messages, reactions, receipts); undefined from older servers. */
  group_sends?: N;
  /** The envelopes of those sends, a part of envelopes_sent. */
  group_envelopes?: N;
  /** Bytes of the attachments uploaded that day (encrypted, as stored). */
  attachment_bytes?: N;
  /** The most devices connected at the same time that day. */
  connections_peak?: N;
  /** Messages bots sent to people; undefined from older servers. */
  bot_messages?: N;
  /** Text messages people wrote to bots. */
  bot_user_messages?: N;
  /** Buttons of bot messages that people pressed. */
  bot_callbacks?: N;
  /** Chats with a bot started for the first time. */
  bot_starts?: N;
  /** Distinct bots that sent a message that day (never which ones). */
  bots_sending?: N;
  /** Distinct accounts that wrote to a bot, pressed a button or started one that day. */
  bot_users?: N;
}

export interface Stats {
  days: StatsDay[];
}

export type ReportStatus = "open" | "dismissed" | "banned" | "resolved" | string;

export interface Report {
  id: string;
  created_at: string;
  reporter_account_id: string | null;
  reported_account_id: string | null;
  reported_number: string | null;
  reason: string | null;
  /** The reporter's own words. This and the next field are absent from older servers. */
  comment?: string | null;
  /** Messages of the conversation the reporter chose to send. */
  message_count?: N;
  /** How often this reporter reported this account. */
  report_count?: N;
  envelope_count: N;
  status: ReportStatus;
  resolved_at: string | null;
}

/** A message as the reporter's app sent it: the server cannot verify it. */
export interface ReportMessage {
  from_reporter: boolean;
  /** Unix ms, by the sender's clock. */
  sent_at: number;
  kind: "text" | "image" | "video" | "audio" | "file" | "other";
  /** The text, or the caption (possibly empty). */
  text: string;
}

/** `GET /v1/admin/reports/{id}`. */
export interface ReportDetail extends Report {
  /** Oldest first; empty when the reporter sent none. */
  messages: ReportMessage[];
  /** The comment and messages, if any, are past their time and deleted. */
  details_expired: boolean;
}

export interface Reports {
  total: number;
  items: Report[];
}

export interface AccountSummary {
  id: string;
  number: string | null;
  username: string | null;
  created_at: string | null;
  banned_at: string | null;
  devices: N;
  /** The systems of its devices, as `GET /platforms` groups them (absent on an older server). */
  platforms?: string[];
  /** How many aliases the account has (absent on an older server). */
  aliases?: N;
  /** The verified phone number, E.164; null = none (absent on an older server). */
  phone?: string | null;
  /** Can be found by that number (absent on an older server). */
  discoverable?: boolean;
  /** Most recent activity of any of its devices. */
  last_seen_at?: string | null;
}

/** One more name that leads to an account, with the name shown to whoever finds it that way. */
export interface AccountAlias {
  alias: string;
  display_name: string | null;
  created_at: string | null;
}

/** `GET /accounts`. `filter`: the filters the server applied (absent on a server older than them). */
export interface AccountList {
  total?: number;
  items: AccountSummary[];
  /** `with_phone`: absent on a server that does not know that filter. */
  filter?: { active_hours: number | null; created_since: number | null; with_phone?: boolean | null };
}

export interface Device {
  device_id: number;
  platform: string | null;
  /** The group of `GET /platforms`: a desktop by its system (absent on an older server). */
  system?: string | null;
  created_at: string | null;
  last_seen_at: string | null;
}

export interface AccountDetail {
  id: string;
  number: string | null;
  username: string | null;
  created_at: string | null;
  banned_at: string | null;
  ban_reason: string | null;
  login_approval: boolean | null;
  totp_enabled: boolean | null;
  discoverable: boolean | null;
  /** The verified phone number, E.164; null = none (absent on an older server). */
  phone?: string | null;
  /** Last time a device of the account connected (undefined from older servers). */
  last_active_at?: string | null;
  /** Days without a connection after which the account is deleted; 0 = never. */
  inactive_delete_days?: number | null;
  /** When it is deleted if it stays away; null = never (also for banned accounts). */
  inactive_delete_at?: string | null;
  devices: Device[];
  /** The account's aliases, oldest first (absent on an older server). */
  aliases?: AccountAlias[];
  reports_against: N;
  reports_by: N;
  /** What a badge is signed over (base64); undefined from servers without operator statements. */
  identity_key?: string | null;
  /** The official badge of the account, if it has one. */
  badge?: { label: string; issued_at: number } | null;
  /** The account may post stories that every user sees; undefined from servers without them. */
  public_stories?: boolean;
}

export interface SettingValue<T> {
  value: T;
  source: "env" | "override" | "default" | string;
}

export interface ServerSettings {
  registration_enabled: SettingValue<boolean>;
  pow_bits: SettingValue<number>;
  max_devices: SettingValue<number>;
  attachment_max_bytes: SettingValue<number>;
  inactive_device_days: SettingValue<number>;
  /** Servers before it omit it: a login at the device limit is refused there. */
  login_replaces_idle_device_hours?: SettingValue<number>;
  /** Servers before it was a runtime setting omit it. */
  message_ttl_days?: SettingValue<number>;
  pow_adaptive?: SettingValue<boolean>;
  pow_adaptive_threshold?: SettingValue<number>;
  pow_adaptive_max_bits?: SettingValue<number>;
  /** App versions announced to the apps ("" = not announced); servers before it omit them. */
  client_latest_desktop?: SettingValue<string>;
  client_min_desktop?: SettingValue<string>;
  client_latest_android?: SettingValue<string>;
  client_min_android?: SettingValue<string>;
  client_latest_ios?: SettingValue<string>;
  client_min_ios?: SettingValue<string>;
  /** Calls with people who are not a user's contacts go through the TURN relay only (off by
   *  default); servers before it omit it. */
  calls_relay_strangers?: SettingValue<boolean>;
  /** Whether the users' own "relay only" choice counts for calls; servers before it omit it. */
  calls_relay_policy?: SettingValue<RelayPolicy>;
  /** Large group calls through the media server (off by default); servers before it omit it. */
  calls_large_enabled?: SettingValue<boolean>;
  /** Defaults for the apps (`defaults` of /v1/info, on by default), followed by an app until
   *  its user changes the setting on the device; servers before them omit them. The phone's
   *  call screen and notifications show who is calling. */
  default_call_show_caller?: SettingValue<boolean>;
  /** Calls appear in the phone's own call history and can be called back from there. */
  default_call_system_history?: SettingValue<boolean>;
  /** How the apps behave in calls (`call_rules` of /v1/info); servers before them omit all six. A
   *  phone that is called opens its connection while it rings. */
  calls_prepare_ringing?: SettingValue<boolean>;
  /** The caller's addresses go out while it rings, to people whose chat is accepted. */
  calls_early_candidates?: SettingValue<boolean>;
  calls_video_models?: SettingValue<VideoModel[]>;
  /** Phones that cancel the echo in the app: models. */
  calls_echo_models?: SettingValue<string[]>;
  calls_no_capture?: SettingValue<boolean>;
  /** Seconds to agree to a recording in a conference. */
  calls_consent_seconds?: SettingValue<number>;
  /** People share posts with their contacts for 24 hours (off by default); servers before the
   *  switch omit it. */
  stories_enabled?: SettingValue<boolean>;
  /** Users can confirm their phone number by sending a code from it to `phone_confirm_number`
   *  (E.164, "" = none). */
  phone_confirm_enabled?: SettingValue<boolean>;
  phone_confirm_number?: SettingValue<string>;
  /** Facts, read only: which of the message provider's secrets are set on the server. Servers
   *  before the number was a setting omit them. */
  phone_confirm_verify_token_configured?: boolean;
  phone_confirm_app_secret_configured?: boolean;
  /** Not a setting, a fact: a media server is configured (CHATAPP_SFU_URL). Read only. */
  sfu_configured?: boolean;
}

/** Calls and the TURN relay: each user decides, direct whenever possible, or always relayed. */
export const RELAY_POLICIES = ["user", "direct", "relay"] as const;
export type RelayPolicy = (typeof RELAY_POLICIES)[number];

/** The largest picture a camera is opened at. */
export const VIDEO_STARTS = ["720", "480", "360"] as const;
export type VideoStart = (typeof VIDEO_STARTS)[number];

/** Phones of a model ("SM-A125F", or "SM-A12*") and what they leave out in video. */
export interface VideoModel {
  model: string;
  no_vp9: boolean;
  /** null: as the app decides. */
  start: VideoStart | null;
}

export type SettingsPatch = Partial<{
  registration_enabled: boolean;
  pow_bits: number;
  max_devices: number;
  attachment_max_bytes: number;
  inactive_device_days: number;
  login_replaces_idle_device_hours: number;
  message_ttl_days: number;
  pow_adaptive: boolean;
  pow_adaptive_threshold: number;
  pow_adaptive_max_bits: number;
  client_latest_desktop: string;
  client_min_desktop: string;
  client_latest_android: string;
  client_min_android: string;
  client_latest_ios: string;
  client_min_ios: string;
  calls_relay_strangers: boolean;
  calls_relay_policy: RelayPolicy;
  calls_large_enabled: boolean;
  calls_prepare_ringing: boolean;
  calls_early_candidates: boolean;
  calls_video_models: VideoModel[];
  calls_echo_models: string[];
  calls_no_capture: boolean;
  calls_consent_seconds: number;
  default_call_show_caller: boolean;
  default_call_system_history: boolean;
  stories_enabled: boolean;
  phone_confirm_enabled: boolean;
  /** "" goes back to the value of the server's environment. */
  phone_confirm_number: string;
}>;

/** Adaptive registration proof-of-work (features.pow_adaptive in /overview). */
export interface PowAdaptive {
  enabled: boolean;
  base_bits: number;
  extra_bits: number;
  effective_bits: number;
  threshold_per_hour: number;
  max_bits: number;
  registrations_last_hour: number;
  changed_at: number | null;
}

export interface SecurityStats {
  since: string | null;
  failed_auth_logins: N;
  failed_totp: N;
  rate_limited: Record<string, number>;
  failed_admin_auth: N;
  pow_rejected: N;
}

export type LogLevel = "warn" | "error";

export interface LogLine {
  ts: string;
  level: string;
  target: string;
  message: string;
}

export interface Logs {
  items: LogLine[];
}

export interface CallsStats {
  turn_enabled: boolean | null;
  turn_urls_count: N;
  turn_credentials_issued_24h: N;
  voip_push_enabled: boolean | null;
  push_enabled: boolean | null;
  pushes_sent_24h: N;
  push_failures_24h: N;
}

/** A username nobody can take: a name, or a name with * at the start and/or the end. */
export interface BlockedUsername {
  pattern: string;
  created_at: number;
}

export interface BlockedUsernames {
  items: BlockedUsername[];
}

/** What blocking a pattern would take away (the first usernames only). */
export interface UsernameMatches {
  pattern: string;
  count: number;
  usernames: string[];
}

/** Accounts per country over a period (daily totals; the server keeps no country per account). */
export interface CountryStat {
  /** ISO 3166-1 alpha-2; "ZZ": unknown. */
  country: string;
  active_today: number;
  /** Sum of the daily active accounts over the period (an account counts once per day). */
  active_days: number;
  registrations: number;
  /** Active accounts per day summed over the period, by the system they connected with (absent on an older server). */
  systems?: Record<string, number>;
}

export interface Countries {
  /** false: the server has no GeoIP database (CHATAPP_GEOIP_DB). */
  enabled: boolean;
  days: number;
  items: CountryStat[];
  attribution: string;
}

/** A statement signed with the admin key: the time put into it, the key and the signature. */
export interface Statement {
  time: number;
  key: string;
  signature: string;
}

export interface Notice {
  id: number;
  /** "*" (everyone) or an account id. */
  target: string;
  number: string | null;
  title: string;
  body: string;
  created_at: number;
  /** Its video; null (or absent on an older server) without one. */
  media?: NoticeMedia | null;
  /** How many accounts got it and how many read it, of how many it is for (1 or every account
   * there is now). Absent on an older server. */
  received?: number;
  read?: number;
  audience?: number;
}

/** A file on the server, as the operator's signature names it. */
export interface NoticeMedia {
  sha256: string;
  size: number;
  mime: string;
}

/** The signature of a notice and, when it has a video, the one over that video. */
export interface NoticeStatement extends Statement {
  media_signature?: string;
}

export interface Notices {
  total: number;
  items: Notice[];
  /** The largest video the server takes; absent on a server that knows no videos. */
  media_max_bytes?: number;
}

export interface Badges {
  items: { account_id: string; label: string; issued_at: number; number: string; username: string | null }[];
}

/** A bot (API section 22) as the operator sees it: its owner, never its subscribers. */
export interface AdminBot {
  id: string;
  username: string;
  name: string;
  about: string;
  owner_account_id: string;
  owner_number: string;
  created_at: number;
  /** When the operator switched it off; null while it works. */
  disabled_at: number | null;
  /** Chats started and not stopped. */
  subscribers: number;
  /** Updates its script has not collected. */
  pending_updates: number;
}

export interface AdminBots {
  items: AdminBot[];
  total: number;
}

/** One classic group as the server holds it (`GET /v1/admin/groups/list`). Its name is end-to-end encrypted: never here. */
export interface AdminGroup {
  id: string;
  created_at: number;
  created_by: string;
  /** Null once the creator's account is gone. */
  creator_number: string | null;
  creator_username: string | null;
  /** The @name the admins published the group under, if any. */
  public_name: string | null;
  invite_link: boolean;
  invite_approval: boolean;
  members: number;
  admins: number;
  last_joined_at: number | null;
  /** The minute a member last sent to the group; null if none since the server began recording it (or an older server). */
  last_message_at: number | null;
  join_requests: number;
  bans: number;
  only_admins_send: boolean;
  only_admins_edit: boolean;
  disappearing_seconds: number;
  hide_members: boolean;
}

/** The kinds of a story post; "link": a text story that is only a link. */
export const STORY_KINDS = ["text", "photo", "link"] as const;
export type StoryCounts = Record<(typeof STORY_KINDS)[number], number>;

/** `GET /stories`: the stories posted in a period; never what the private ones say. */
export interface StoryStats {
  days: number;
  /** How long the server keeps that an account posted a story. */
  keep_days: number;
  /** Stories are on (server setting). */
  enabled: boolean;
  public_max_ttl_seconds: number;
  total: number;
  /** Distinct accounts that posted. */
  authors: number;
  private: StoryCounts;
  public: StoryCounts;
  series: { date: string; private: StoryCounts; public: StoryCounts; authors: number }[];
}

export interface StoryAuthors {
  total: number;
  items: {
    account_id: string;
    number: string | null;
    username: string | null;
    /** It may post public stories now. */
    public_stories: boolean;
    stories: number;
    /** Of those, for everyone. */
    public: number;
    last_at: number;
  }[];
}

/** A public story there is now. */
export interface PublicStory {
  id: string;
  account_id: string;
  number: string | null;
  username: string | null;
  kind: "text" | "photo";
  text: string | null;
  link: string | null;
  views: number;
  created_at: number;
  expires_at: number;
  /** False: the account may not post them any more, so the apps do not show it. */
  shown: boolean;
}

export interface PublicStories {
  items: PublicStory[];
}

export interface AdminGroups {
  items: AdminGroup[];
  total: number;
}

export interface AdminGroupMember {
  account_id: string;
  number: string;
  username: string | null;
  role: "admin" | "member";
  joined_at: number;
  banned_at: number | null;
}

/** `GET /v1/admin/groups/{id}`: the row of the list plus the members, oldest first. */
export interface AdminGroupDetail extends AdminGroup {
  member_list: AdminGroupMember[];
}

/** Groups of one kind (`GET /v1/admin/groups`): "v1" with the member list on the server, "v2" private groups. */
export interface GroupKindStat {
  kind: "v1" | "v2";
  /** Groups that exist now. */
  total: number;
  /** Of those, created today / in the last 7 / 30 UTC days. */
  new_today: number;
  new_7d: number;
  new_30d: number;
  /** Groups by number of members; `max` null: no upper bound. */
  sizes: { min: number; max: number | null; groups: number }[];
}

/** Counts of groups: nothing about a single group, its name, members or creator. */
/** Files and their total size. */
export interface FileTotal {
  files: number;
  bytes: number;
}

/**
 * `GET /transfers?days=`: files sent straight from one device to another, as the sending apps
 * reported them. Totals per day only: no account, conversation, file name or exact size.
 */
export interface DirectTransfers {
  days: number;
  offered: number;
  /** The other side accepted (a connection was tried). */
  accepted: number;
  done: number;
  declined: number;
  cancelled: number;
  failed: number;
  /** Always all four, by the total size of a transfer. */
  sizes: { size: "10mb" | "100mb" | "1gb" | "more"; offered: number; done: number }[];
  /** Only the systems that offered something. */
  systems: { system: PlatformStat["platform"]; offered: number; done: number; failed: number }[];
  /** One entry per UTC day, oldest first; `accounts`: distinct accounts that offered files. */
  series: { date: string; offered: number; done: number; failed: number; accounts: number }[];
}

/** `GET /attachments/summary`: what the stored attachments take up. */
export interface AttachmentSummary {
  /** Days a message attachment is kept. */
  ttl_days: number;
  /** Hours after which an upload that never completed is removed. */
  unfinished_hours: number;
  /** Uploaded files (messages and avatars). */
  stored: FileTotal;
  /** Uploads started and not completed, by the size they announced. */
  unfinished: FileTotal;
  /** Accounts with at least one uploaded file. */
  accounts: number;
  kinds: { message: FileTotal; avatar: FileTotal };
  /** Uploaded files by size: `from` ≤ size < `to` bytes (`to` null: no upper bound). */
  sizes: (FileTotal & { from: number; to: number | null })[];
  /** Files still stored, by the UTC day they were uploaded. */
  days: (FileTotal & { date: string })[];
}

export interface AttachmentAccount {
  account_id: string;
  number: string | null;
  username: string | null;
  files: number;
  bytes: number;
  largest: number;
  first_at: number | null;
  last_at: number | null;
}

/** `GET /attachments/accounts`: accounts by the space of their uploaded files. */
export interface AttachmentAccounts {
  total: number;
  items: AttachmentAccount[];
}

export interface AttachmentFile {
  account_id: string;
  number: string | null;
  username: string | null;
  kind: "message" | "avatar";
  size: number;
  state: "uploaded" | "unfinished";
  created_at: number;
  uploaded_at: number | null;
  /** When the server removes it; null: kept (an avatar). */
  expires_at: number | null;
}

/** `GET /attachments`. */
export interface AttachmentFiles {
  total: number;
  items: AttachmentFile[];
}

export interface Groups {
  days: number;
  total: number;
  new_today: number;
  new_7d: number;
  new_30d: number;
  kinds: GroupKindStat[];
  /** Groups created per UTC day that still exist. */
  series: { date: string; v1: number; v2: number }[];
}

/** Devices and accounts of one platform (`GET /v1/admin/platforms`). */
export interface PlatformStat {
  /** "desktop": a desktop app that has not told its system yet (an older version); "other": web and cli. */
  platform: "android" | "ios" | "windows" | "macos" | "linux" | "desktop" | "other";
  /** Devices linked now. */
  devices: number;
  /** Devices linked in the period that are still linked. */
  new_devices: number;
  /** Devices seen in the period. */
  active_devices: number;
  /** Accounts with a device of this platform seen in the period (an account on two platforms counts for both). */
  active_accounts: number;
}

export interface Platforms {
  days: number;
  /** Accounts seen in the period, each counted once. */
  active_accounts: number;
  items: PlatformStat[];
}

/** Ratings of one slice of calls. `stars[0]`: one-star ratings ... `stars[4]`: five-star. */
export interface CallRatings {
  total: number;
  /** null: no ratings. */
  average: N;
  stars: number[];
}

export type CallIssue = "cut" | "echo" | "silent" | "delay" | "noise" | "frozen" | "blurry" | "dropped" | "slow";

/** What people answered when asked to rate a call (`GET /v1/admin/calls/feedback`): daily totals only. */
export interface CallFeedback extends CallRatings {
  days: number;
  audio: CallRatings;
  video: CallRatings;
  /** Only the systems that have ratings. */
  systems: (CallRatings & { system: PlatformStat["platform"] })[];
  /** By total, at most 30. */
  versions: { system: PlatformStat["platform"]; version: string; total: number; average: N }[];
  /** Always all nine. */
  issues: { issue: CallIssue; count: number }[];
  /** One entry per UTC day, oldest first. */
  series: { date: string; total: number; average: N }[];
  /** Reports of bad calls kept over the same days (absent from older servers). */
  reports?: number;
}

/** Technical statistics of a rated call, as the server checked and kept them. All optional. */
export interface CallReportStats {
  v?: number;
  duration_s?: number;
  rtt_p50?: number;
  rtt_p90?: number;
  jitter_p50?: number;
  jitter_p90?: number;
  loss_p50?: number;
  loss_p90?: number;
  freezes?: number;
  freeze_s?: number;
  relayed?: boolean;
  audio_codec?: string;
  video_codec?: string;
  video_down?: number;
  video_step_max?: number;
  video_reduced_s?: number;
  end?: "local" | "remote" | "dropped" | "failed";
  samples?: number;
  role?: "caller" | "callee";
  setup_ms?: number;
  ring_ms?: number;
  ice_ms?: number;
  reconnects?: number;
  path?: "direct" | "relay";
  relay_proto?: "udp" | "tcp" | "tls";
  local_cand?: "host" | "srflx" | "prflx" | "relay";
  remote_cand?: "host" | "srflx" | "prflx" | "relay";
  net?: "wifi" | "cellular" | "ethernet" | "other" | "none";
  net_changed?: boolean;
  device?: string;
  os?: string;
  // Layout 3: the steps of the setup, and what the picture and the sound were made with.
  ice_fetch_ms?: number;
  media_ms?: number;
  first_cand_ms?: number;
  answer_ms?: number;
  ice_up_ms?: number;
  limited_cpu?: number;
  limited_net?: number;
  encoder?: string;
  decoder?: string;
  sent_fps?: number;
  sent_w?: number;
  sent_h?: number;
  recv_fps?: number;
  recv_w?: number;
  recv_h?: number;
  concealed?: number;
  loss_out_p50?: number;
  loss_out_p90?: number;
}

/** One report of a bad call (3 stars or less, with statistics): no account, no call, no address. */
export interface CallReport {
  id: number;
  /** The hour (ms since 1970, UTC); never finer. */
  created_at: number;
  system: PlatformStat["platform"];
  version: string | null;
  video: boolean;
  stars: number;
  issues: CallIssue[];
  stats: CallReportStats;
  /** ISO 3166-1 alpha-2, derived from the connection; null without a country database. */
  country: string | null;
  /** Network operator derived from the connection; null without an operator database. */
  asn: number | null;
  operator: string | null;
}

/** `GET /v1/admin/calls/reports`: newest first; `next` is the `before` of the following page. */
export interface CallReports {
  total: number;
  items: CallReport[];
  next: string | null;
}

/** New accounts of a period and how many came back (`eligible_*`: old enough to be judged). */
export interface RetentionCounts {
  registered: number;
  eligible_7: number;
  retained_7: number;
  eligible_30: number;
  retained_30: number;
}

/** `GET /v1/admin/deletion-reasons`: why people deleted their accounts, naming none of them. */
export interface DeletionReasons {
  days: number;
  keep_days: number;
  /** Accounts their owner deleted in the period. */
  deleted: number;
  no_reason: number;
  reasons: { reason: string; count: number }[];
  /** What people wrote, the newest day first; `date` is a UTC day. */
  comments: { total: number; items: { date: string; reason: string; comment: string; system: string; age_from_days: number }[] };
}

/** `GET /v1/admin/retention`: by week of registration (Monday to Sunday, UTC), newest first. */
export interface Retention {
  weeks: (RetentionCounts & { from: string; to: string })[];
  total: RetentionCounts;
}
