import i18n from "../i18n";

/** English uses the British formats (24-hour clock, day before month), as before. */
const locale = () => (i18n.language === "en" ? "en-GB" : i18n.language);

export const DASH = "—";

export function fmtNum(n: number | null | undefined, digits = 0): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return DASH;
  return new Intl.NumberFormat(locale(), { maximumFractionDigits: digits }).format(n);
}

/** A number with exactly `digits` decimals ("4.0" for an average rating). */
export function fmtFixed(n: number | null | undefined, digits = 1): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return DASH;
  return new Intl.NumberFormat(locale(), { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
}

/** Compact numbers for chart axes (1,2k, 3M). */
export function fmtCompact(n: number): string {
  return new Intl.NumberFormat(locale(), { notation: "compact", maximumFractionDigits: 1 }).format(n);
}

export function fmtBytes(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return DASH;
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${fmtNum(v, v < 10 && i > 0 ? 1 : 0)} ${units[i]}`;
}

export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return DASH;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return DASH;
  return new Intl.DateTimeFormat(locale(), { dateStyle: "medium", timeStyle: "short" }).format(d);
}

export function fmtTime(iso: string | null | undefined): string {
  if (!iso) return DASH;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return DASH;
  return new Intl.DateTimeFormat(locale(), { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(d);
}

export function fmtDay(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return date;
  return new Intl.DateTimeFormat(locale(), { day: "numeric", month: "short", timeZone: "UTC" }).format(d);
}

/** The day of a time that is midnight UTC (ms since the epoch), with its year. */
export function fmtDate(ms: number): string {
  return new Intl.DateTimeFormat(locale(), { dateStyle: "medium", timeZone: "UTC" }).format(new Date(ms));
}

/** Age in ms of an ISO timestamp (null if missing/invalid). */
export function ageMs(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? null : Date.now() - t;
}

/** "3 min ago" / "acum 3 min." */
export function fmtRelative(iso: string | null | undefined): string {
  const ms = ageMs(iso);
  if (ms === null) return DASH;
  const rtf = new Intl.RelativeTimeFormat(locale(), { numeric: "auto", style: "short" });
  const s = Math.round(ms / 1000);
  if (Math.abs(s) < 60) return rtf.format(-s, "second");
  const m = Math.round(s / 60);
  if (Math.abs(m) < 60) return rtf.format(-m, "minute");
  const h = Math.round(m / 60);
  if (Math.abs(h) < 48) return rtf.format(-h, "hour");
  const d = Math.round(h / 24);
  if (Math.abs(d) < 60) return rtf.format(-d, "day");
  return rtf.format(-Math.round(d / 30), "month");
}

/** "6d 3h" style uptime. */
export function fmtDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return DASH;
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

/** Country calling codes of one or two digits; every other one has three. */
const CALLING_CODE = /^\+(1|7|2[07]|3[0-469]|4[013-9]|5[1-8]|6[0-6]|8[1246]|9[0-58]|\d{3})(\d+)$/;

/** An E.164 number with spaces: "+40 722 123 456". */
export function fmtPhone(phone: string): string {
  const m = CALLING_CODE.exec(phone);
  // By threes; one digit is never left alone at the end.
  return m ? `+${m[1]} ${m[2].replace(/(\d{3})(?=\d{2})/g, "$1 ")}` : phone;
}

export function shortId(id: string | null | undefined): string {
  if (!id) return DASH;
  return id.length > 10 ? `${id.slice(0, 8)}…` : id;
}

/** "🇷🇴 Romania" for "RO"; unknown countries by their code. */
export function countryName(code: string, unknown: string): string {
  if (code === "ZZ" || !/^[A-Z]{2}$/.test(code)) return unknown;
  const flag = String.fromCodePoint(...[...code].map((ch) => 0x1f1e6 + ch.charCodeAt(0) - 65));
  let name = code;
  try {
    name = new Intl.DisplayNames([i18n.language], { type: "region" }).of(code) ?? code;
  } catch {
    /* an unknown region code: the code itself */
  }
  return `${flag} ${name}`;
}

/** "10 minutes", "4 hours": in whole hours from one hour on. */
export function fmtMinutes(minutes: number): string {
  const hours = minutes >= 60 && minutes % 60 === 0;
  return new Intl.NumberFormat(locale(), { style: "unit", unit: hours ? "hour" : "minute", unitDisplay: "long" }).format(hours ? minutes / 60 : minutes);
}
