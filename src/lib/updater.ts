// The app's signed self-update (src-tauri/src/updater.rs): what the last check found, and
// whether an installation is running. Only copies that can replace themselves have it (the
// Windows setup program, the AppImage, the macOS app); elsewhere `enabled` stays false.
import { create } from "zustand";
import { backend } from "./api";
import type { UpdateStatus } from "./types";

interface UpdaterState extends UpdateStatus {
  /** Download, signature check and installation are running; then the app restarts. */
  installing: boolean;
}

export const useUpdater = create<UpdaterState>(() => ({ enabled: false, available: null, installing: false }));

/** The Rust side looks at start and every few hours; the window asks it this often. */
const READ_EVERY_MS = 10 * 60 * 1000;
let started = false;

const read = () =>
  backend.updateStatus().then(
    (s) => useUpdater.setState({ enabled: s.enabled, available: s.available }),
    () => undefined,
  );

/** Follows what the checks find. Safe to call from several components. */
export function startUpdater(): void {
  if (started) return;
  started = true;
  void read();
  // The check at start takes a moment.
  window.setTimeout(() => void read(), 15_000);
  window.setInterval(() => void read(), READ_EVERY_MS);
}

/** Looks for an update now. */
export async function checkForUpdate(): Promise<UpdateStatus> {
  const s = await backend.updateCheck();
  useUpdater.setState({ enabled: s.enabled, available: s.available });
  return s;
}

/** Downloads, verifies and installs the update; the app restarts when it succeeds. */
export async function installUpdate(): Promise<void> {
  const { installing, available } = useUpdater.getState();
  if (installing || !available) return;
  useUpdater.setState({ installing: true });
  try {
    // Only the version that was shown: when there is another one by now, it is shown instead.
    await backend.updateInstall(available.version);
  } catch (e) {
    await read();
    throw e;
  } finally {
    useUpdater.setState({ installing: false });
  }
}
