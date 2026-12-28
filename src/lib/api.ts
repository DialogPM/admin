// Single entry point to the Rust side. In Tauri every call goes through a command (the private
// key never reaches the webview); in a plain browser or with VITE_MOCK=1 an in-memory mock
// with realistic data is used instead (lazy-loaded, not part of the Tauri bundle's main chunk).

import type { AdminStatus, McpEntry, McpLevel, McpStatus, NoticeMedia, NoticeStatement, PushStatus, PushToken, RawResponse, Statement, UpdateStatus } from "./types";

export const IS_TAURI =
  typeof window !== "undefined" &&
  (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ !== undefined;

/** Mock mode: forced with VITE_MOCK=1, or automatically in a plain browser. */
export const USE_MOCK = import.meta.env.VITE_MOCK === "1" || !IS_TAURI;

export type Method = "GET" | "POST" | "PUT" | "DELETE";

export interface Backend {
  status(): Promise<AdminStatus>;
  createKey(password: string): Promise<string>;
  unlock(password: string): Promise<string>;
  lock(): Promise<void>;
  /** Someone is using the window: the time to the automatic lock starts again. */
  activity(): Promise<void>;
  /** Minutes without use before the app locks itself (one of `auto_lock_choices`). */
  setAutoLock(minutes: number): Promise<void>;
  /** Calls `handler` when the app locked itself; resolves with what stops it. */
  onLocked(handler: () => void): Promise<() => void>;
  changePassword(oldPassword: string, newPassword: string): Promise<void>;
  resetKey(): Promise<void>;
  setServer(url: string): Promise<string>;
  /** The code another device scans to take this key (still encrypted with the password). */
  exportKey(): Promise<string>;
  /** Takes the key from the code of another device; the password of that device unlocks it. */
  importKey(code: string): Promise<string>;
  /** Turns "unlock with Touch ID" on (the key must be unlocked). `reason` is the line of the system prompt. */
  touchIdEnable(reason: string): Promise<void>;
  touchIdDisable(): Promise<void>;
  /** Unlocks with a fingerprint instead of the password. */
  touchIdUnlock(reason: string): Promise<string>;
  request(method: Method, path: string, body?: unknown): Promise<RawResponse>;
  /** Signs "this account is official" with the admin key (the apps verify it). */
  signBadge(accountId: string, identityKey: string, label: string): Promise<Statement>;
  /** Signs a notice for one account (its id) or for everyone ("*"). */
  signNotice(target: string, title: string, body: string, media: NoticeMedia | null): Promise<NoticeStatement>;
  /** Hands the video of a notice over in pieces and sends it (use `uploadNoticeVideo`). */
  sendMedia(file: Blob, progress: (sent: number) => void): Promise<RawResponse>;
  /** Whether this device can have notifications, and the system's permission for them. */
  pushStatus(): Promise<PushStatus>;
  /** The push token of this device. `ask`: shows the system's question when it was not answered yet. */
  pushToken(ask: boolean): Promise<PushToken>;
  /** No more notifications on this device. */
  pushStop(): Promise<void>;
  /** The kind of event of the notification that was tapped, once. */
  pushOpened(): Promise<string | null>;
  /** Calls `handler` when a notification was tapped; resolves with what stops it. */
  onPushOpened(handler: () => void): Promise<() => void>;
  /** What the last look for a newer version of this app found. */
  updateStatus(): Promise<UpdateStatus>;
  /** Looks for a newer version now. */
  updateCheck(): Promise<UpdateStatus>;
  /** Downloads, verifies and installs the update; the app then restarts. */
  /** `version`: the one shown; another one is not installed. */
  updateInstall(version: string): Promise<void>;
  /** Access for an AI assistant (computers only, `mcp_supported`). */
  mcpStatus(): Promise<McpStatus>;
  /** The key must be unlocked, here and for a new token. */
  mcpSet(settings: { enabled: boolean; port: number; network: boolean; level: McpLevel }): Promise<void>;
  /** Makes a token and returns it, this once; the one before stops working. */
  mcpNewToken(): Promise<string>;
  /** What assistants did, newest first. */
  mcpActivity(changesOnly: boolean): Promise<McpEntry[]>;
  mcpClearActivity(): Promise<void>;
  /** Calls `handler` when something was added; resolves with what stops it. */
  onMcpActivity(handler: () => void): Promise<() => void>;
}

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const core = await import("@tauri-apps/api/core");
  return core.invoke<T>(cmd, args);
}

/** How much of a picked file is read at a time: it may be hundreds of megabytes. */
const PIECE = 2 * 1024 * 1024;

async function sendMedia(file: Blob, progress: (sent: number) => void): Promise<RawResponse> {
  const core = await import("@tauri-apps/api/core");
  await core.invoke("admin_media_begin");
  for (let at = 0; at < file.size; at += PIECE) {
    await core.invoke("admin_media_piece", new Uint8Array(await file.slice(at, at + PIECE).arrayBuffer()));
  }
  const channel = new core.Channel<number>();
  channel.onmessage = progress;
  return core.invoke<RawResponse>("admin_media_send", { progress: channel });
}

const tauriBackend: Backend = {
  status: () => invoke("admin_status"),
  createKey: (password) => invoke("admin_create_key", { password }),
  unlock: (password) => invoke("admin_unlock", { password }),
  lock: () => invoke("admin_lock"),
  activity: () => invoke("admin_activity"),
  setAutoLock: (minutes) => invoke("admin_set_auto_lock", { minutes }),
  onLocked: async (handler) => (await import("@tauri-apps/api/event")).listen("admin_locked", handler),
  changePassword: (oldPassword, newPassword) => invoke("admin_change_password", { oldPassword, newPassword }),
  resetKey: () => invoke("admin_reset_key"),
  setServer: (url) => invoke("admin_set_server", { url }),
  exportKey: () => invoke("admin_export_key"),
  importKey: (code) => invoke("admin_import_key", { code }),
  touchIdEnable: (reason) => invoke("admin_touch_id_enable", { reason }),
  touchIdDisable: () => invoke("admin_touch_id_disable"),
  touchIdUnlock: (reason) => invoke("admin_touch_id_unlock", { reason }),
  request: (method, path, body) => invoke("admin_request", { method, path, body: body ?? null }),
  signBadge: (accountId, identityKey, label) => invoke("admin_sign_badge", { accountId, identityKey, label }),
  signNotice: (target, title, body, media) => invoke("admin_sign_notice", { target, title, body, media }),
  sendMedia,
  pushStatus: () => invoke("push_status"),
  pushToken: (ask) => invoke("push_token", { ask }),
  pushStop: () => invoke("push_stop"),
  pushOpened: () => invoke("push_opened"),
  onPushOpened: async (handler) => (await import("@tauri-apps/api/event")).listen("push_opened", handler),
  updateStatus: () => invoke("update_status"),
  updateCheck: () => invoke("update_check"),
  updateInstall: (version) => invoke("update_install", { version }),
  mcpStatus: () => invoke("mcp_status"),
  mcpSet: (settings) => invoke("mcp_set", { ...settings }),
  mcpNewToken: () => invoke("mcp_new_token"),
  mcpActivity: (changesOnly) => invoke("mcp_activity", { changesOnly }),
  mcpClearActivity: () => invoke("mcp_clear_activity"),
  onMcpActivity: async (handler) => (await import("@tauri-apps/api/event")).listen("mcp_activity", handler),
};

let mock: Promise<Backend> | null = null;
const loadMock = () => (mock ??= import("./mock").then((m) => m.mockBackend));

const mockBackend: Backend = new Proxy({} as Backend, {
  get(_t, prop: string) {
    return (...args: unknown[]) =>
      loadMock().then((b) => (b as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[prop](...args));
  },
});

export const backend: Backend = USE_MOCK ? mockBackend : tauriBackend;

// ------------------------------------------------------------------------- errors

export type ErrorKind = "network" | "locked" | "unauthorized" | "disabled" | "notFound" | "http" | "local";

export class AdminError extends Error {
  kind: ErrorKind;
  status: number;
  code: string | null;
  constructor(kind: ErrorKind, message: string, status = 0, code: string | null = null) {
    super(message);
    this.kind = kind;
    this.status = status;
    this.code = code;
  }
}

/** Turns a rejected command (a string from Rust) or anything else into an AdminError. */
export function toAdminError(e: unknown): AdminError {
  if (e instanceof AdminError) return e;
  const msg = typeof e === "string" ? e : e instanceof Error ? e.message : String(e);
  if (msg.startsWith("network")) return new AdminError("network", msg);
  if (msg === "locked") return new AdminError("locked", msg);
  return new AdminError("local", msg, 0, msg.split(":")[0]);
}

function errorFromResponse(path: string, r: RawResponse): AdminError {
  const body = (r.json && typeof r.json === "object" ? r.json : {}) as { error?: unknown; message?: unknown };
  const code = typeof body.error === "string" ? body.error : null;
  const message = typeof body.message === "string" ? body.message : (code ?? `HTTP ${r.status}`);
  if (r.status === 401 || r.status === 403) return new AdminError("unauthorized", message, r.status, code);
  // The admin API is not mounted (CHATAPP_ADMIN_PUBLIC_KEYS not set): the server then answers
  // like for any unknown path, on purpose (it does not reveal that an admin API exists). A 404
  // on /overview (always present when enabled) or without an error code means exactly that; a
  // 404 elsewhere with a code is a missing object (unknown account, report, ...).
  const base = path.split("?")[0];
  if (r.status === 404 && (code === null || code === "admin_disabled" || base === "/v1/admin/overview") && path.startsWith("/v1/admin")) {
    return new AdminError("disabled", message, 404, code);
  }
  if (r.status === 404) return new AdminError("notFound", message, 404, code);
  return new AdminError("http", message, r.status, code);
}

/** Signed call to the admin API; resolves with the JSON body of a 2xx response. */
export async function adminCall<T>(method: Method, path: string, body?: unknown): Promise<T> {
  let r: RawResponse;
  try {
    r = await backend.request(method, path, body);
  } catch (e) {
    throw toAdminError(e);
  }
  if (r.status >= 200 && r.status < 300) return r.json as T;
  throw errorFromResponse(path, r);
}

/** Uploads the video of a notice about to be published. */
export async function uploadNoticeVideo(file: Blob, progress: (sent: number) => void): Promise<NoticeMedia> {
  let r: RawResponse;
  try {
    r = await backend.sendMedia(file, progress);
  } catch (e) {
    throw toAdminError(e);
  }
  if (r.status === 200) return r.json as NoticeMedia;
  throw errorFromResponse("/v1/admin/notices/media", r);
}

export const adminGet = <T>(path: string) => adminCall<T>("GET", path);

/** Builds `path?k=v&...`, skipping empty values. */
export function withQuery(path: string, params: Record<string, string | number | null | undefined>): string {
  const q = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== "")
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join("&");
  return q ? `${path}?${q}` : path;
}
