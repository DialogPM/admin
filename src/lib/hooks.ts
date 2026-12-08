import { useCallback, useEffect, useState } from "react";
import { adminGet, toAdminError, type AdminError } from "./api";

export interface Query<T> {
  data: T | null;
  error: AdminError | null;
  loading: boolean;
  updatedAt: number | null;
  reload: () => void;
}

/**
 * GET an admin API path, optionally refreshing every `refreshMs`. Changing `path` reloads.
 * `version` forces a reload when it changes (bumped after mutations). Pass `null` to skip. Stale responses (an older path) are ignored.
 */
export function useAdminQuery<T>(path: string | null, refreshMs?: number | null, version = 0): Query<T> {
  const [tick, setTick] = useState(0);
  const [state, setState] = useState<{
    data: T | null;
    error: AdminError | null;
    updatedAt: number | null;
    path: string | null;
    /** `${path}#${tick}` of the last completed request. */
    done: string | null;
  }>({ data: null, error: null, updatedAt: null, path: null, done: null });

  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    const key = `${path}#${tick}#${version}`;
    adminGet<T>(path).then(
      (data) => {
        if (!cancelled) setState({ data, error: null, updatedAt: Date.now(), path, done: key });
      },
      (e: unknown) => {
        if (!cancelled)
          setState((s) => ({ ...s, data: s.path === path ? s.data : null, error: toAdminError(e), path, done: key }));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [path, tick, version]);

  useEffect(() => {
    if (!path || !refreshMs) return;
    const id = window.setInterval(() => setTick((t) => t + 1), refreshMs);
    return () => window.clearInterval(id);
  }, [path, refreshMs]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  const samePath = state.path === path;
  return {
    data: samePath ? state.data : null,
    error: samePath ? state.error : null,
    loading: !!path && state.done !== `${path}#${tick}#${version}`,
    updatedAt: samePath ? state.updatedAt : null,
    reload,
  };
}

/** Re-renders every `ms` (for "updated 12 s ago" labels). */
export function useNow(ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(id);
  }, [ms]);
  return now;
}
