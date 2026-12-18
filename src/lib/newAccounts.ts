// A sound of the panel's own each time someone registers, while the panel is open and unlocked.
// The server is asked for its number of accounts twice a minute; a rise since the last answer
// means new accounts. The sound is made here (two pairs of rising beeps), not a system sound.

import { notifications } from "@mantine/notifications";
import { useEffect } from "react";
import { create } from "zustand";
import i18n from "../i18n";
import { adminGet } from "./api";
import type { Overview } from "./types";

const KEY = "dialog-admin-new-account-sound";
const POLL_MS = 30_000;

function load(): boolean {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
}

export const useNewAccountSound = create<{ on: boolean; setOn: (on: boolean) => void }>()((set) => ({
  on: load(),
  setOn: (on) => {
    try {
      localStorage.setItem(KEY, on ? "on" : "off");
    } catch {
      /* ignore */
    }
    set({ on });
  },
}));

let audio: AudioContext | null = null;

/** The webview lets a page make sound only after a click or a key: wake the audio then. */
function wake() {
  try {
    audio ??= new AudioContext();
    if (audio.state === "suspended") void audio.resume();
  } catch {
    /* no audio on this device */
  }
}
if (typeof window !== "undefined") {
  window.addEventListener("pointerdown", wake, { passive: true });
  window.addEventListener("keydown", wake, { passive: true });
}

/** "bip-bip, bip-bip": two pairs, the second note of each pair higher. */
export function playNewAccountSound() {
  wake();
  const ctx = audio;
  if (!ctx) return;
  const start = ctx.currentTime + 0.03;
  const beep = (at: number, freq: number) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(0.28, at + 0.012);
    gain.gain.setValueAtTime(0.28, at + 0.09);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.14);
    osc.connect(gain).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + 0.16);
  };
  for (const pair of [0, 0.52]) {
    beep(start + pair, 1175);
    beep(start + pair + 0.17, 1568);
  }
}

/** Watches the number of accounts while the panel is open. Mounted once, in the shell. */
export function useNewAccountAlert() {
  useEffect(() => {
    let last: number | null = null;
    let stopped = false;
    const look = async () => {
      try {
        const total = Number((await adminGet<Overview>("/v1/admin/overview")).accounts.total);
        if (stopped || !Number.isFinite(total)) return;
        // The first answer only sets the level; a fall (deleted accounts) lowers it.
        if (last !== null && total > last) {
          notifications.show({ color: "brand", message: i18n.t("app.newAccountToast", { n: total - last }) });
          if (useNewAccountSound.getState().on) playNewAccountSound();
        }
        last = total;
      } catch {
        /* the pages say when the server cannot be reached */
      }
    };
    void look();
    const id = window.setInterval(() => void look(), POLL_MS);
    return () => {
      stopped = true;
      window.clearInterval(id);
    };
  }, []);
}
