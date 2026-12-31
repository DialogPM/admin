// Phone models in the call settings, as the server checks them (server-rs/src/call_rules.rs): a
// model as the phone names itself, or its beginning followed by "*".

import type { VideoModel } from "./types";

export const MAX_MODELS = 50;
const MODEL_RE = /^(?=.{1,64}$)[A-Za-z0-9 \-_.,()+/&']*\*?$/;

/** The rows as they are sent: without the empty ones. */
export function cleanVideoModels(rows: VideoModel[]): VideoModel[] {
  return rows.map((r) => ({ ...r, model: r.model.trim() })).filter((r) => r.model !== "");
}

/** One model per line. */
export function echoModels(text: string): string[] {
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "");
}

/** Error key of a list of models, and the one it is about. */
export function modelsError(models: string[]): { key: string; model: string } | null {
  const seen = new Set<string>();
  for (const model of models) {
    if (!MODEL_RE.test(model)) return { key: "srv.modelFormat", model };
    if (seen.has(model.toLowerCase())) return { key: "srv.modelTwice", model };
    seen.add(model.toLowerCase());
  }
  return models.length > MAX_MODELS ? { key: "srv.modelsTooMany", model: "" } : null;
}
