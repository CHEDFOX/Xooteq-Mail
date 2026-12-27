// How App insights writes numbers, money, days and times, in one place so
// every page says "1.2k", "$0.42" and "3 days ago" the same way.

export const n = (v: number | null | undefined): string => Math.round(v ?? 0).toLocaleString();

/** 1,240 → 1.2k, 3,400,000 → 3.4M: for tokens and other counts that run long. */
export function short(v: number | null | undefined): string {
  const x = v ?? 0;
  const a = Math.abs(x);
  if (a < 1000) return String(Math.round(x));
  if (a < 1e6) return `${(x / 1e3).toFixed(a < 1e4 ? 1 : 0).replace(/\.0$/, "")}k`;
  if (a < 1e9) return `${(x / 1e6).toFixed(a < 1e7 ? 1 : 0).replace(/\.0$/, "")}M`;
  return `${(x / 1e9).toFixed(1).replace(/\.0$/, "")}B`;
}

/** Dollars: cents once it is a dollar or more, and enough places to see a small amount. */
export function usd(v: number | null | undefined): string {
  const x = v ?? 0;
  if (x === 0) return "$0";
  const a = Math.abs(x);
  if (a >= 1000) return `$${Math.round(x).toLocaleString()}`;
  if (a >= 1) return `$${x.toFixed(2)}`;
  if (a >= 0.01) return `$${x.toFixed(3).replace(/0$/, "")}`;
  return `$${x.toFixed(4)}`;
}

/** The same amount in rupees, at the rate the app's own meter counts with. */
export function inr(v: number | null | undefined, usdInr: number): string {
  const x = (v ?? 0) * usdInr;
  if (x === 0) return "₹0";
  return `₹${x >= 100 ? Math.round(x).toLocaleString("en-IN") : x.toFixed(x >= 1 ? 1 : 2)}`;
}

export const pct = (part: number, whole: number): string => (whole > 0 ? `${Math.round((100 * part) / whole)}%` : "0%");

/** A share as it reads in a sentence: under one in a hundred is "<1%". */
export function rate(v: number | null | undefined): string {
  if (v === null || v === undefined) return "";
  const p = v * 100;
  if (p === 0) return "0%";
  if (p < 1) return "<1%";
  return `${p >= 10 ? Math.round(p) : p.toFixed(1).replace(/\.0$/, "")}%`;
}

export function ms(v: number | null | undefined): string {
  if (v === null || v === undefined) return "";
  return v >= 1000 ? `${(v / 1000).toFixed(v >= 10_000 ? 0 : 1)} s` : `${Math.round(v)} ms`;
}

const DAY = 86_400_000;

/** "2026-12-27" → "27 Dec". A UTC day, written as that day whatever the reader's zone. */
export function dayText(day: string, year = false): string {
  const d = new Date(`${day}T00:00:00Z`);
  return d.toLocaleDateString([], { day: "numeric", month: "short", year: year ? "numeric" : undefined, timeZone: "UTC" });
}

export function dateText(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  return d.toLocaleDateString([], { day: "numeric", month: "short", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
}

export function timeText(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

/** "just now", "5 min ago", "3 h ago", "yesterday", "4 days ago", then the date. From an ISO time or epoch milliseconds. */
export function ago(at: string | number | null | undefined): string {
  if (at === null || at === undefined || at === "") return "";
  const t = typeof at === "number" ? at : Date.parse(at);
  if (!Number.isFinite(t)) return "";
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  const d = Math.floor(s / 86400);
  if (d < 31) return d === 1 ? "yesterday" : `${d} days ago`;
  return dateText(new Date(t).toISOString());
}

/** Whole days from today to a day still to come ("2027-01-28"); negative once it is past. */
export function daysUntil(day: string): number {
  const now = new Date();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((Date.parse(`${day}T00:00:00Z`) - today) / DAY);
}

/** "anthropic/claude-haiku-5.5" → "claude-haiku-5.5", with its maker apart, for a narrow column. */
export function modelParts(id: string): { maker: string; name: string } {
  const i = id.indexOf("/");
  return i < 0 ? { maker: "", name: id } : { maker: id.slice(0, i), name: id.slice(i + 1) };
}

export const plural = (count: number, one: string, many = `${one}s`): string => `${n(count)} ${count === 1 ? one : many}`;
