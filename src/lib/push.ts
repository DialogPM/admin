// Notifications on a phone (docs/ADMIN-API.md, "Notifications"): the server keeps what this device
// is told about, the Rust side (src-tauri/src/push.rs) has the system's permission, the push token
// and the notification that was tapped.
import { useEffect } from "react";
import { adminCall, adminGet, backend } from "./api";
import { useSession, type Page } from "./session";
import type { PushRegistration } from "./types";

export const PUSH_KINDS = ["report", "signup", "abuse", "admin_login", "health"] as const;
export type PushKind = (typeof PUSH_KINDS)[number];

/** Where a tapped notification leads. */
const PAGE_OF: Record<PushKind, Page> = {
  report: "moderation",
  signup: "accounts",
  abuse: "security",
  admin_login: "security",
  health: "dashboard",
};

export const pushRegistration = () => adminGet<PushRegistration>("/v1/admin/push");

/** Gives the server this device's token, unless it already has it. */
async function register(current: PushRegistration, ask: boolean): Promise<void> {
  const { token, token_sha256, platform, environment } = await backend.pushToken(ask);
  if (current.registered && current.token_sha256 === token_sha256 && current.environment === environment) return;
  await adminCall("PUT", "/v1/admin/push", { token, platform, environment });
}

/** Saves the choice. The system is asked for its permission with the first kind; with none left the device is forgotten. */
export async function choosePush(kinds: PushKind[]): Promise<PushRegistration> {
  if (kinds.length === 0) {
    await adminCall("POST", "/v1/admin/push/unregister");
    await backend.pushStop();
  } else {
    await register(await pushRegistration(), true);
    await adminCall("PUT", "/v1/admin/push/kinds", { kinds });
  }
  return pushRegistration();
}

/** Before this device leaves its server or its key: that admin's notifications end here. */
export async function forgetPush(): Promise<void> {
  try {
    if (!(await backend.pushStatus()).supported) return;
    await adminCall("POST", "/v1/admin/push/unregister");
  } catch {
    // Locked or out of reach. The Rust side stops them on the device, and the server drops the
    // registration when Apple refuses its token.
  }
}

/** While the panel is open and unlocked: keeps the token at the server current, and opens the page of a tapped notification. */
export function usePush() {
  useEffect(() => {
    const open = () =>
      void backend
        .pushOpened()
        .then((event) => {
          const page = event && PAGE_OF[event as PushKind];
          if (!page) return;
          useSession.getState().openAccount(null);
          useSession.getState().setPage(page);
        })
        .catch(() => undefined);
    // One that was tapped while the app was closed or locked waits for this moment.
    open();
    const listening = backend.onPushOpened(open);
    void (async () => {
      if (!(await backend.pushStatus()).supported) return;
      const current = await pushRegistration();
      if (current.registered && current.kinds.length > 0) await register(current, false);
    })().catch(() => undefined);
    return () => {
      void listening.then((stop) => stop()).catch(() => undefined);
    };
  }, []);
}
