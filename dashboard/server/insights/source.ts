// App insights' one connection: X0 Bot's own Postgres, read only (pgRead.ts),
// its string sealed at rest like the others. Every other file under insights/
// reads through the Reader made here: a query inside the read-only transaction,
// which tables and columns this database really has (so a missing one reads as
// nothing rather than failing), and the app's map of itself: the one its
// server published into the database, else the copy this dashboard ships with.
import fs from "node:fs";
import pg from "pg";
import { db, json, now } from "../db.ts";
import { open, seal } from "../crypto.ts";
import { dropPool, hintOf, poolFor, readOnly, withUrl } from "../pgRead.ts";
import type { InsightSource, Manifest, PrivateSurface, SavedConnection } from "./types.ts";

export class InsightError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/**
 * What a reader of the app's database is handed.
 *
 * Numbers arrive as numbers: bigint (the app's epoch-millisecond columns, every
 * count) and numeric are parsed, so nothing needs Number(). A `date` column
 * arrives as its text, "YYYY-MM-DD", never shifted by a time zone; a
 * `timestamptz` arrives as a Date.
 */
export interface Reader {
  /** One query, inside the read-only transaction. */
  q<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Is public.<table> in this database (and readable by this login). */
  has(table: string): boolean;
  /** Is that column there. */
  col(table: string, column: string): boolean;
  map: Manifest;
  /** True when the map came from the database; false for the shipped copy. */
  mapLive: boolean;
  /** Rupees to a dollar as the app's meter counts. */
  usdInr: number;
  show: Record<PrivateSurface, boolean>;
}

/** The app is one, for now: its row in insight_app and its key among the pools. */
const APP = "x0";
const POOL = "insights:x0";
const NAME = "X0 Bot";
const NOT_CONNECTED = "Connect X0 Bot's database first.";

/** The tables this dashboard reads; any that are absent are listed, and their numbers read as zero. */
const TABLES = ["profiles", "personalities", "bot_chat_turns", "bot_sessions", "bots", "cleanup_history", "code_jobs",
  "code_chat_threads", "code_projects", "token_uses", "you_spend", "usage_events", "plan_calls", "entitlements",
  "razorpay_subscriptions", "insight_manifest", "insight_calls"];

interface Row { name: string; url_enc: string; url_hint: string; show: string; updated_at: number }

const saved = (): Row | undefined =>
  db.prepare("SELECT name, url_enc, url_hint, show, updated_at FROM insight_app WHERE id = ?").get(APP) as Row | undefined;

const showOf = (s: unknown): Record<PrivateSurface, boolean> => {
  const x = (s && typeof s === "object" ? s : {}) as Record<string, unknown>;
  return { keyboard: x.keyboard === true, requests: x.requests === true };
};

// ---- the map --------------------------------------------------------------------------------

/** Enough of a look to trust the rest: version 1, and every part a reader walks is there. */
function asManifest(x: unknown): Manifest | null {
  const m = x as Partial<Manifest> | null;
  const obj = (v: unknown) => !!v && typeof v === "object" && !Array.isArray(v);
  if (!m || !obj(m) || m.v !== 1) return null;
  if (!Array.isArray(m.areas) || !Array.isArray(m.slots) || !Array.isArray(m.parts)) return null;
  if (!obj(m.prices) || !obj(m.prices!.sttUsdPerMinute) || !obj(m.prices!.unlisted) || !obj(m.plans)) return null;
  return m as Manifest;
}

const EMPTY: Manifest = {
  v: 1, app: APP, name: NAME, version: "", atMs: 0, usdInr: 88, areas: [], slots: [], parts: [],
  prices: { sttUsdPerMinute: {}, ttsUsdPerMChars: 15, unlisted: { usdPerMIn: 3, usdPerMOut: 15 } },
  plans: { freeForAll: true, freeMonthUsd: 3, liteMonthUsd: 35, eliteMonthUsd: 450 },
  callLog: false,
};

/** The copy of the map this dashboard ships with, read once at start. */
const SHIPPED: Manifest = (() => {
  try {
    return asManifest(JSON.parse(fs.readFileSync(new URL("./map.shipped.json", import.meta.url), "utf8"))) ?? EMPTY;
  } catch { return EMPTY; }
})();

type Q = Reader["q"];

async function mapOf(tables: Map<string, Set<string>>, q: Q): Promise<{ map: Manifest; live: boolean }> {
  if (tables.has("insight_manifest")) {
    const rows = await q<{ body: unknown }>("select body from public.insight_manifest where app = $1 order by at_ms desc limit 1", [APP]);
    const map = asManifest(rows[0]?.body);
    if (map) return { map, live: true };
  }
  return { map: SHIPPED, live: false };
}

// ---- what the database has ------------------------------------------------------------------

// Read once per connection (a new connection string is a new version), kept five minutes.
let schema: { version: string; at: number; tables: Map<string, Set<string>> } | null = null;
const SCHEMA_TTL = 5 * 60_000;

async function schemaOf(version: string, q: Q): Promise<Map<string, Set<string>>> {
  if (schema && schema.version === version && now() - schema.at < SCHEMA_TTL) return schema.tables;
  const rows = await q<{ table_name: string; column_name: string }>(
    "select table_name, column_name from information_schema.columns where table_schema = 'public'");
  const tables = new Map<string, Set<string>>();
  for (const r of rows) {
    if (!tables.has(r.table_name)) tables.set(r.table_name, new Set());
    tables.get(r.table_name)!.add(r.column_name);
  }
  schema = { version, at: now(), tables };
  return tables;
}

// ---- reading --------------------------------------------------------------------------------

// bigint and numeric as numbers (epoch milliseconds and counts are far inside what a number holds), a date as its text.
const types: pg.CustomTypesConfig = {
  getTypeParser: ((oid: number, format?: string) => {
    if (format !== "binary" && (oid === 20 || oid === 1700)) return (v: string) => Number(v);
    if (format !== "binary" && oid === 1082) return (v: string) => v;
    return pg.types.getTypeParser(oid, format as "text");
  }) as typeof pg.types.getTypeParser,
};

/** A table or column a query named is not in this database: said for what it is. */
const gone = (msg: string) => `X0 Bot's database doesn't have what this page reads (${msg}).`;

function urlOf(row: Row): string {
  try { return open(row.url_enc); } catch { throw new InsightError("The saved connection can't be opened any more. Connect X0 Bot's database again.", 409); }
}

/** fn with a Reader on the connected database; 409 when none is connected. */
export async function reading<T>(fn: (r: Reader) => Promise<T>): Promise<T> {
  const row = saved();
  if (!row) throw new InsightError(NOT_CONNECTED, 409);
  // The sealed string is new whenever the connection string is saved: it is the version.
  const pool = poolFor(POOL, urlOf(row), row.url_enc, InsightError, { types });
  return readOnly(pool, async (c) => {
    const q: Q = async <T2 = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await c.query(sql, params)).rows as T2[];
    const tables = await schemaOf(row.url_enc, q);
    const { map, live } = await mapOf(tables, q);
    return fn({
      q,
      has: (table) => tables.has(table),
      col: (table, column) => !!tables.get(table)?.has(column),
      map, mapLive: live,
      usdInr: Number.isFinite(map.usdInr) && map.usdInr > 0 ? map.usdInr : EMPTY.usdInr,
      show: showOf(json(row.show, {})),
    });
  }, InsightError, gone);
}

/** What is connected, which map is showing, and which tables this database lacks. */
export async function sourceOf(): Promise<InsightSource> {
  const row = saved();
  if (!row) return { connected: false };
  return reading(async (r) => ({
    connected: true as const,
    name: row.name, hint: row.url_hint, updatedAt: row.updated_at,
    show: r.show,
    map: { live: r.mapLive, atMs: r.map.atMs > 0 ? r.map.atMs : null, version: r.map.version || null },
    missing: TABLES.filter((t) => !r.has(t)),
  }));
}

// ---- connecting -----------------------------------------------------------------------------

/**
 * Is this X0 Bot's database, and can this login really read it. The app's
 * tables are behind row security with no policy for anyone but the service
 * role, so a login that cannot see past it reads every table as empty and the
 * dashboard would show zeros without a word: that is refused here instead.
 */
async function check(url: string): Promise<void> {
  await withUrl(url, (pool) => readOnly(pool, async (c) => {
    const tableIs = (schemaName: string, table: string) => `exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = '${schemaName}' and c.relname = '${table}' and c.relkind in ('r', 'p', 'v', 'm'))`;
    const r = (await c.query<{ users: boolean; profiles: boolean; past: boolean | null; walled: boolean; who: string }>(
      `select ${tableIs("auth", "users")} as users, ${tableIs("public", "profiles")} as profiles,
              (select rolbypassrls or rolsuper from pg_roles where rolname = current_user) as past,
              exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                where n.nspname = 'public' and c.relkind in ('r', 'p') and c.relrowsecurity
                  and (c.relforcerowsecurity or not pg_has_role(c.relowner, 'USAGE'))) as walled,
              current_user::text as who`)).rows[0]!;
    const lacks = [r.users ? null : "auth.users", r.profiles ? null : "public.profiles"].filter(Boolean);
    if (lacks.length) throw new InsightError(`That database doesn't look like X0 Bot's: it has no ${lacks.join(" and no ")}.`);
    if (!r.past && r.walled) {
      throw new InsightError(`The login "${r.who}" can't see past the database's row security, so every page here would read as empty. ` +
        "Use the postgres login from Supabase's Connect screen (the direct or the session pooler connection string), not a restricted one.");
    }
    // Reading the two for real: a login without the grant is told so now, not on the first page.
    await c.query("select 1 from auth.users limit 1");
    await c.query("select 1 from public.profiles limit 1");
  }, InsightError, gone), InsightError);
}

/**
 * Connects the app's database (a pasted connection string, or one already saved
 * under a Users tab), or changes the name and what is shown of the one
 * connected. Saved only once the database has answered and is X0 Bot's.
 */
export async function connect(input: { url?: string; reuse?: string; name?: string; show?: Partial<Record<PrivateSurface, boolean>> }): Promise<InsightSource> {
  const had = saved();
  let url = typeof input.url === "string" ? input.url.trim() : "";
  if (!url && typeof input.reuse === "string" && input.reuse) {
    const r = db.prepare("SELECT url_enc FROM app_user_sources WHERE app_id = ?").get(input.reuse) as { url_enc: string } | undefined;
    if (!r) throw new InsightError("That saved connection isn't there any more.", 404);
    url = open(r.url_enc);
  }
  if (!url && !had) throw new InsightError("Paste the connection string of X0 Bot's database.");
  if (url) await check(url);

  const name = (typeof input.name === "string" ? input.name.trim().slice(0, 60) : "") || had?.name || NAME;
  const show = showOf(json(had?.show, {}));
  for (const k of ["keyboard", "requests"] as const) {
    const v = input.show?.[k];
    if (typeof v === "boolean") show[k] = v;
  }
  const t = now();
  if (url) {
    db.prepare(`INSERT INTO insight_app (id, name, url_enc, url_hint, show, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, url_enc = excluded.url_enc, url_hint = excluded.url_hint,
        show = excluded.show, updated_at = excluded.updated_at`)
      .run(APP, name, seal(url), hintOf(url), JSON.stringify(show), t, t);
    dropPool(POOL);
    schema = null;
  } else {
    db.prepare("UPDATE insight_app SET name = ?, show = ?, updated_at = ? WHERE id = ?").run(name, JSON.stringify(show), t, APP);
  }
  return sourceOf();
}

export function disconnect(): void {
  db.prepare("DELETE FROM insight_app WHERE id = ?").run(APP);
  dropPool(POOL);
  schema = null;
}

/** The Users-tab connections already saved, newest first, named by their company or app where the dashboard knows it. */
export function savedConnections(): SavedConnection[] {
  const rows = db.prepare("SELECT app_id, url_hint FROM app_user_sources ORDER BY updated_at DESC").all() as { app_id: string; url_hint: string }[];
  return rows.map((r) => {
    const company = r.app_id.startsWith("company:")
      ? (db.prepare("SELECT name FROM companies WHERE id = ?").get(r.app_id.slice(8)) as { name: string } | undefined)?.name
      : undefined;
    const app = company === undefined
      ? (db.prepare("SELECT app_name FROM forms WHERE app_id = ? AND app_name <> '' LIMIT 1").get(r.app_id) as { app_name: string } | undefined)?.app_name
      : undefined;
    return { key: r.app_id, label: company ?? app ?? r.app_id.replace(/^company:/, ""), hint: r.url_hint };
  });
}

// ---- windows of days ------------------------------------------------------------------------

/** A window of days as the pages offer them: 1, 7, 30 or 90. Anything else is the next one up, and the longest at most. */
export function clampDays(v: unknown, fallback: number = 30): 1 | 7 | 30 | 90 {
  const asked = typeof v === "number" || (typeof v === "string" && v.trim() !== "") ? Number(v) : NaN;
  const n = Number.isFinite(asked) ? asked : fallback;
  return n <= 1 ? 1 : n <= 7 ? 7 : n <= 30 ? 30 : 90;
}

/** The UTC days of a window as YYYY-MM-DD, oldest first, ending today. */
export function dayList(days: number, at: number = Date.now()): string[] {
  const out: string[] = [];
  for (let i = Math.max(1, Math.trunc(days)) - 1; i >= 0; i--) out.push(new Date(at - i * 86_400_000).toISOString().slice(0, 10));
  return out;
}
