// User-facing messages for local (Rust command) errors and failed admin calls.
import { notifications } from "@mantine/notifications";
import { toAdminError } from "./api";

/** Translated message for an error of a local command (unlock, set server, ...). */
export function localError(t: (k: string) => string, e: unknown): string {
  const code = toAdminError(e).code ?? "";
  const known = ["wrong_password", "weak_password", "https_required", "invalid_url", "url_path_not_allowed", "key_exists", "no_key", "corrupt_key_file", "no_server"];
  return known.includes(code) ? t(`errors.${code}`) : String(toAdminError(e).message);
}

export function notifyError(e: unknown) {
  const err = toAdminError(e);
  notifications.show({ color: "red", title: err.status ? `HTTP ${err.status}` : undefined, message: err.message });
}
