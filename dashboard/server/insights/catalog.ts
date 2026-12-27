// The provider's list. OpenRouter publishes every model it serves, with a date
// when one is about to be taken off; nothing in X0 Bot reads that, so a retired
// model is only found when calls to it start failing. This reads the list once a
// day (and when asked), and keeps for each model the app names: on the list
// (live), on it with a date (retiring), or not on it (gone, and since when), with
// its name and list prices. Models served by anyone else are "unchecked".
import { db, now, tx } from "../db.ts";
import { reading, type Reader } from "./source.ts";
import type { ModelRef, ModelState } from "./types.ts";

/**
 * Every kind of model in one answer. The bare /models lists only the ones that
 * write text; the app's picture, video and speech models are on the same list
 * only when all kinds are asked for, and would read as gone without it.
 */
export const CATALOG_URL = "https://openrouter.ai/api/v1/models?output_modalities=all";
const PROVIDER = "openrouter";
const AT = "insight_catalog_at", ERROR = "insight_catalog_error";

/** What the list said of one model when it was last read. */
export interface CatalogState extends ModelState {
  /** The provider's own name for it. */
  name: string | null;
  /** When it was first seen missing from the list, epoch milliseconds. */
  goneSince: number | null;
  /** List price, US dollars a million tokens. */
  priceIn: number | null;
  priceOut: number | null;
}

interface Listed { id?: unknown; name?: unknown; expiration_date?: unknown; pricing?: { prompt?: unknown; completion?: unknown } | null }
interface Row { model: string; name: string | null; status: string; expires_on: string | null; price_in: number | null; price_out: number | null; gone_since: number | null }

const meta = (key: string): string | null =>
  (db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as { value: string | null } | undefined)?.value ?? null;
const setMeta = (key: string, value: string): void => {
  db.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
};

/** When the list was last read through, and what went wrong on the latest try if it failed. */
export function catalogInfo(): { checkedAt: number | null; error: string | null } {
  const at = Number(meta(AT));
  return { checkedAt: at > 0 ? at : null, error: meta(ERROR) || null };
}

/** The list prices are US dollars a token, as text; kept a million tokens. A price that is no price (the list's -1) is none. */
const perMillion = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 1e12) / 1e6 : null;
};

/** A suffix that asks OpenRouter to route a model some way; the model on the list is the id without it. */
const ROUTED = /:(nitro|floor|online|exacto)$/;

async function fetchList(fetchImpl: typeof fetch): Promise<Map<string, Listed>> {
  let res: Response;
  try {
    res = await fetchImpl(CATALOG_URL, { headers: { accept: "application/json", "user-agent": "xooteq-mail" }, signal: AbortSignal.timeout(20_000) });
  } catch (e) {
    const err = e as Error;
    throw new Error(err.name === "TimeoutError" || err.name === "AbortError"
      ? "OpenRouter's model list didn't answer in time."
      : `OpenRouter's model list couldn't be reached (${err.message}).`);
  }
  if (!res.ok) throw new Error(`OpenRouter's model list couldn't be read (it answered ${res.status}).`);
  const body = await res.json().catch(() => null) as { data?: unknown } | null;
  const list = new Map<string, Listed>();
  for (const m of Array.isArray(body?.data) ? body.data as Listed[] : []) {
    if (m && typeof m.id === "string" && m.id) list.set(m.id, m);
  }
  // An empty answer would call every model gone.
  if (!list.size) throw new Error("OpenRouter's model list came back empty.");
  return list;
}

/**
 * Reads the list and files every OpenRouter model in `models` (the ones the app
 * names) as live, retiring or gone. `seen` are ids from the app's calls: one
 * that is on the list has its price kept, so its cost can be estimated; one
 * that is not is left alone, unless it was on the list before and has gone.
 * A read that fails changes nothing but the error it leaves.
 */
export async function refreshCatalog(models: ModelRef[], fetchImpl: typeof fetch = fetch, seen: string[] = []): Promise<{ checkedAt: number | null; error: string | null }> {
  let list: Map<string, Listed>;
  try {
    list = await fetchList(fetchImpl);
  } catch (e) {
    setMeta(ERROR, (e as Error).message);
    return catalogInfo();
  }
  const named = new Set(models.filter((m) => m.via === PROVIDER && m.id).map((m) => m.id));
  const t = now();
  tx(() => {
    const had = new Map((db.prepare("SELECT model, gone_since FROM insight_catalog WHERE provider = ?").all(PROVIDER) as { model: string; gone_since: number | null }[])
      .map((r) => [r.model, r]));
    const put = db.prepare(`INSERT INTO insight_catalog (provider, model, name, status, expires_on, price_in, price_out, first_seen, last_seen, gone_since)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
      ON CONFLICT(provider, model) DO UPDATE SET name = excluded.name, status = excluded.status, expires_on = excluded.expires_on,
        price_in = excluded.price_in, price_out = excluded.price_out, last_seen = excluded.last_seen, gone_since = NULL`);
    // What was known of a model stays when it goes: its name, its prices, the date it was due off.
    const lose = db.prepare(`INSERT INTO insight_catalog (provider, model, status, first_seen, gone_since) VALUES (?, ?, 'gone', ?, ?)
      ON CONFLICT(provider, model) DO UPDATE SET status = 'gone', gone_since = coalesce(insight_catalog.gone_since, excluded.gone_since)`);
    for (const id of new Set([...named, ...seen.filter(Boolean)])) {
      const m = list.get(id) ?? list.get(id.replace(ROUTED, ""));
      if (m) {
        const expires = typeof m.expiration_date === "string" && m.expiration_date ? m.expiration_date.slice(0, 10) : null;
        put.run(PROVIDER, id, typeof m.name === "string" ? m.name : null, expires ? "retiring" : "live", expires,
          perMillion(m.pricing?.prompt), perMillion(m.pricing?.completion), t, t);
      } else if (named.has(id) || had.has(id)) {
        lose.run(PROVIDER, id, t, t);
      }
    }
    setMeta(AT, String(t));
    setMeta(ERROR, "");
  });
  return catalogInfo();
}

const UNCHECKED: CatalogState = { status: "unchecked", expiresOn: null, name: null, goneSince: null, priceIn: null, priceOut: null };

/** What the list said of each model, by id. One served by another provider, or never looked up, is "unchecked". */
export function catalogOf(ids: (string | ModelRef)[]): Record<string, CatalogState> {
  const get = db.prepare("SELECT model, name, status, expires_on, price_in, price_out, gone_since FROM insight_catalog WHERE provider = ? AND model = ?");
  const out: Record<string, CatalogState> = {};
  for (const x of ids) {
    const id = typeof x === "string" ? x : x.id;
    const r = typeof x !== "string" && x.via !== PROVIDER ? undefined : get.get(PROVIDER, id) as Row | undefined;
    out[id] = !r ? { ...UNCHECKED } : {
      status: r.status === "gone" ? "gone" : r.status === "retiring" ? "retiring" : "live",
      expiresOn: r.expires_on, name: r.name, goneSince: r.gone_since, priceIn: r.price_in, priceOut: r.price_out,
    };
  }
  return out;
}

// ---- for the connected app ------------------------------------------------------------------

/** The models the app's map names, and the ones its calls went to in the last 90 days. */
async function wanted(r: Reader): Promise<{ models: ModelRef[]; seen: string[] }> {
  const models = new Map<string, ModelRef>();
  for (const s of r.map.slots) for (const m of s.models ?? []) if (m?.id && !models.has(m.id)) models.set(m.id, m);
  const seen = new Set<string>();
  if (r.has("token_uses") && r.col("token_uses", "model") && r.col("token_uses", "at_ms")) {
    for (const x of await r.q<{ model: string }>(
      "select distinct model from public.token_uses where at_ms >= $1 and model <> '' limit 500", [now() - 90 * 86_400_000])) seen.add(x.model);
  }
  if (r.has("insight_calls") && r.col("insight_calls", "model") && r.col("insight_calls", "day")) {
    for (const x of await r.q<{ model: string }>(
      "select distinct model from public.insight_calls where day >= current_date - 90 and model <> '' limit 500")) seen.add(x.model);
  }
  return { models: [...models.values()], seen: [...seen] };
}

/** Reads the list for the connected app's models. 409 when no app is connected. */
export async function checkCatalog(fetchImpl: typeof fetch = fetch): Promise<{ checkedAt: number | null; error: string | null }> {
  const { models, seen } = await reading(wanted);
  return refreshCatalog(models, fetchImpl, seen);
}

/** The daily check: a minute after start when the last one is over twelve hours old, then every day. Returns how to stop it. */
export function startCatalog(): () => void {
  const run = () => { void checkCatalog().catch(() => { /* nothing connected, or the database is away: the next day tries again */ }); };
  const first = setTimeout(() => { if (now() - (catalogInfo().checkedAt ?? 0) > 12 * 3_600_000) run(); }, 60_000);
  const every = setInterval(run, 86_400_000);
  first.unref();
  every.unref();
  return () => { clearTimeout(first); clearInterval(every); };
}
