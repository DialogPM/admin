// Session state: key status from the Rust side, current page and the account drawer.
import { create } from "zustand";
import { backend } from "./api";
import type { AdminStatus } from "./types";

export type Page = "dashboard" | "moderation" | "accounts" | "groups" | "stories" | "attachments" | "usernames" | "bots" | "notices" | "server" | "security" | "calls" | "logs" | "ai" | "settings";

interface Session {
  status: AdminStatus | null;
  page: Page;
  /** Account shown in the detail drawer. */
  accountId: string | null;
  /** Bumped after a mutation so lists reload. */
  version: number;
  refreshStatus: () => Promise<AdminStatus>;
  setPage: (p: Page) => void;
  openAccount: (id: string | null) => void;
  bump: () => void;
}

export const useSession = create<Session>()((set, get) => ({
  status: null,
  page: "dashboard",
  accountId: null,
  version: 0,
  refreshStatus: async () => {
    const status = await backend.status();
    set({ status });
    return status;
  },
  setPage: (page) => set({ page }),
  openAccount: (accountId) => set({ accountId }),
  bump: () => set({ version: get().version + 1 }),
}));
