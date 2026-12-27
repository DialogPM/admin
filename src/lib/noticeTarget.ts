import type { AccountSummary } from "./types";

/**
 * Whether an account the server found is the one that was typed (its number, its @username, or
 * its id or the beginning of it: what the server searches by). A notice is signed for the id in
 * the server's answer, so an answer about somebody else is not taken.
 */
export function isTypedAccount(typed: string, a: Pick<AccountSummary, "id" | "number" | "username">): boolean {
  const q = typed.trim().toLowerCase();
  const username = a.username?.toLowerCase();
  if (q.startsWith("@")) return username === q.slice(1);
  if (/^\d{16}$/.test(q)) return a.number?.replace(/\D/g, "") === q;
  return username === q || (q.length >= 4 && a.id.toLowerCase().startsWith(q));
}
