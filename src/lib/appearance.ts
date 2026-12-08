// Theme preference (light / dark / auto) kept on this device. Applied as data attributes on
// <html>, where the design tokens copied from the user app pick them up. The admin panel always
// uses design direction "B" (floating panels), which suits a dashboard.

import { create } from "zustand";

export type ThemePref = "light" | "dark" | "auto";
export type Scheme = "light" | "dark";

const KEY = "dialog-admin-theme";

function load(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    if (v === "light" || v === "dark" || v === "auto") return v;
  } catch {
    /* ignore */
  }
  return "auto";
}

const media = typeof window !== "undefined" ? window.matchMedia("(prefers-color-scheme: dark)") : null;
const resolve = (t: ThemePref, systemDark: boolean): Scheme => (t === "auto" ? (systemDark ? "dark" : "light") : t);

interface Store {
  theme: ThemePref;
  systemDark: boolean;
  scheme: Scheme;
  setTheme: (t: ThemePref) => void;
}

const initial = load();
const initialDark = media?.matches ?? false;

export const useAppearance = create<Store>()((set, get) => ({
  theme: initial,
  systemDark: initialDark,
  scheme: resolve(initial, initialDark),
  setTheme: (theme) => {
    try {
      localStorage.setItem(KEY, theme);
    } catch {
      /* ignore */
    }
    set({ theme, scheme: resolve(theme, get().systemDark) });
  },
}));

function apply() {
  const { scheme } = useAppearance.getState();
  const root = document.documentElement;
  root.dataset.direction = "B";
  root.dataset.theme = scheme;
  root.style.colorScheme = scheme;
}

if (typeof document !== "undefined") {
  apply();
  useAppearance.subscribe(apply);
  media?.addEventListener("change", (e) => {
    const s = useAppearance.getState();
    useAppearance.setState({ systemDark: e.matches, scheme: resolve(s.theme, e.matches) });
  });
}
