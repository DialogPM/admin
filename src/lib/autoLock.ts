// The window's side of the automatic lock (src-tauri/src/autolock.rs): it tells the Rust side that
// someone is using the app, and shows the unlock screen when the app locked itself.
import { modals } from "@mantine/modals";
import { useEffect } from "react";
import { backend } from "./api";
import { useSession } from "./session";

/** Something a person did in the window. */
const ACTIVITY = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"] as const;
/** Told at most this often. */
const TELL_EVERY_MS = 10_000;

export function useAutoLock() {
  useEffect(() => {
    let told = 0;
    const active = () => {
      const now = Date.now();
      if (Math.abs(now - told) < TELL_EVERY_MS) return;
      told = now;
      void backend.activity().catch(() => undefined);
    };
    for (const name of ACTIVITY) window.addEventListener(name, active, { capture: true, passive: true });
    const listening = backend.onLocked(() => {
      // Dialogs live outside the panel and would stay over the unlock screen.
      modals.closeAll();
      void useSession.getState().refreshStatus();
    });
    return () => {
      for (const name of ACTIVITY) window.removeEventListener(name, active, { capture: true });
      void listening.then((stop) => stop()).catch(() => undefined);
    };
  }, []);
}
