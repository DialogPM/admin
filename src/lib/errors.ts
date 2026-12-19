// User-facing messages for local (Rust command) errors and failed admin calls.
import { notifications } from "@mantine/notifications";
import { toAdminError } from "./api";
import { useSession } from "./session";

/** This device unlocks with Face ID (an iPhone or iPad with it), not with a fingerprint. */
export const faceId = () => useSession.getState().status?.biometry === "face";

/** Translated message for an error of a local command (unlock, set server, ...). */
export function localError(t: (k: string) => string, e: unknown): string {
  const raw = toAdminError(e).code ?? "";
  // On a device that reads a face, the two messages that name the fingerprint say Face ID.
  const code = faceId() && (raw === "touch_id_failed" || raw === "touch_id_changed") ? raw.replace("touch", "face") : raw;
  const known = ["wrong_password", "weak_password", "https_required", "invalid_url", "url_path_not_allowed", "key_exists", "no_key", "corrupt_key_file", "invalid_key_code", "no_server", "touch_id_failed", "touch_id_changed", "touch_id_missing", "touch_id_unsupported", "face_id_failed", "face_id_changed"];
  return known.includes(code) ? t(`errors.${code}`) : String(toAdminError(e).message);
}

/** The user closed the Touch ID prompt: nothing to say. */
export const touchIdCancelled = (e: unknown) => toAdminError(e).code === "touch_id_cancelled";

export function notifyError(e: unknown) {
  const err = toAdminError(e);
  notifications.show({ color: "red", title: err.status ? `HTTP ${err.status}` : undefined, message: err.message });
}
