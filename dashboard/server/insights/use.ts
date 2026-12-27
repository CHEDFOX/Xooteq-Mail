// What more than one App insights page counts: a window of UTC days, what
// people asked and who was active, what the app cost by day, who pays, how each
// model's tries ended, and how a bot or a purpose is filed under a part of the
// app. Every reader here guards its tables, so a database without one reads as
// zero. Nothing here reads a word anybody wrote: rows are only counted.
import { dayList, type Reader } from "./source.ts";
import type { Manifest, ModelRef, Outcome, Slot, Step } from "./types.ts";

export const DAY_MS = 86_400_000;

/** A count or a sum as a number, and nothing as zero. */
export const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : v === null || v === undefined ? 0 : Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** US dollars to six places at most. */
export const usd = (v: unknown): number => Math.round(num(v) * 1e6) / 1e6;

/** "a", "a and b", "a, b and c"; past `most` the rest are counted. */
export function listOf(items: string[], most = 4): string {
  const shown = items.length > most ? [...items.slice(0, most), `${items.length - most} more`] : items;
  return shown.length <= 1 ? shown.join("") : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`;
}

// ---- a window of days -----------------------------------------------------------------------

/** The UTC days a page is about, oldest first and ending today. */
export interface Span {
  days: number;
  list: string[];
  first: string;
  today: string;
  /** The first moment of the first day, epoch milliseconds. */
  fromMs: number;
  at: number;
}

export function spanOf(days: number, at: number = Date.now()): Span {
  const list = dayList(days, at);
  return { days: list.length, list, first: list[0]!, today: list.at(-1)!, fromMs: Date.parse(`${list[0]}T00:00:00Z`), at };
}

/** The first moment of a UTC calendar month, `back` months before this one. */
export const monthStart = (at: number, back = 0): number => {
  const d = new Date(at);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - back, 1);
};

/** A moment as its UTC day. */
export const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

// ---- the parts of the app -------------------------------------------------------------------

/** The bots the app ships with, by slug, as people know them. Any other slug is a bot somebody made. */
const BUILT_IN: Record<string, string> = {
  talk: "Talk", code: "Xode", keybot: "Keylessbord", plan: "Nudj", travel: "Nomaz", oracle: "Chamen",
  mail: "Sribbu", lingo: "Babbl", meet: "Meetings", cinema: "Kutt",
};
/** Names the app's meter files spend under that are no bot's slug: Talk's old name, and the two kinds of room, which are meetings. */
const ALSO: Record<string, string> = { tailzu: "talk", room: "meet", rooms: "meet" };
const OWN = "bots";

export const partLabel = (key: string): string => BUILT_IN[key] ?? "Their own bots";

/** SQL: the part of the app a bot's slug (or a name on the meter) belongs to. The names are this file's own, never a value from outside. */
export function partSql(column: string): string {
  const also = Object.entries(ALSO).map(([from, to]) => `when '${from}' then '${to}'`).join(" ");
  const own = Object.keys(BUILT_IN).map((k) => `'${k}'`).join(", ");
  return `(case ${column} ${also} else case when ${column} in (${own}) then ${column} else '${OWN}' end end)`;
}

// ---- what people asked ----------------------------------------------------------------------

/**
 * Something a person asked: their turn in a chat with Talk or a bot, or a use
 * of the keyboard that they have not deleted. SQL for (user_id, ms, part) of
 * every ask since $1 (epoch milliseconds), or null when the database has
 * neither table.
 */
function asksSql(r: Reader): string | null {
  const halves: string[] = [];
  if (r.has("bot_chat_turns") && ["user_id", "bot", "role", "at_ms"].every((c) => r.col("bot_chat_turns", c))) {
    halves.push(`select user_id, at_ms as ms, ${partSql("bot")} as part
      from public.bot_chat_turns where role = 'me' and at_ms >= $1::bigint`);
  }
  if (r.has("cleanup_history") && ["user_id", "created_at", "deleted_at"].every((c) => r.col("cleanup_history", c))) {
    halves.push(`select user_id, (extract(epoch from created_at) * 1000)::bigint as ms, 'keybot' as part
      from public.cleanup_history where deleted_at is null and created_at >= to_timestamp($1::bigint / 1000.0)`);
  }
  return halves.length ? `(${halves.join(" union all ")}) a` : null;
}

/** An account that was deleted is nobody: its asks stay counted, the person does not. */
const PERSON = "user_id not in (select id from auth.users where deleted_at is not null)";

/** Per UTC day of the window: things asked, and the people who asked them. One pass over each table. */
export async function asksByDay(r: Reader, w: Span): Promise<Map<string, { asks: number; active: number }>> {
  const out = new Map<string, { asks: number; active: number }>();
  const a = asksSql(r);
  if (!a) return out;
  // A day is 86,400,000 milliseconds since 1970, in UTC: no time zone comes into it.
  for (const x of await r.q<{ day: number; asks: number; people: number }>(
    `select day, sum(n) as asks, count(*) filter (where ${PERSON}) as people
     from (select a.ms / 86400000 as day, a.user_id, count(*) as n from ${a} group by 1, 2) x group by 1`, [w.fromMs])) {
    out.set(dayOf(num(x.day) * DAY_MS), { asks: num(x.asks), active: num(x.people) });
  }
  return out;
}

/** Per part of the app, over the window: things asked, and the people who asked them. One pass over each table. */
export async function asksByPart(r: Reader, w: Span): Promise<Map<string, { asks: number; people: number }>> {
  const out = new Map<string, { asks: number; people: number }>();
  const a = asksSql(r);
  if (!a) return out;
  for (const x of await r.q<{ part: string; asks: number; people: number }>(
    `select part, sum(n) as asks, count(*) filter (where ${PERSON}) as people
     from (select a.part, a.user_id, count(*) as n from ${a} group by 1, 2) x group by 1`, [w.fromMs])) {
    out.set(x.part, { asks: num(x.asks), people: num(x.people) });
  }
  return out;
}

export interface Askers {
  /** Things asked in the window, and the people who asked them. */
  asks: number;
  active: number;
  /** People with an ask in the last 24 hours, 7 days and 30 days, counted back from now. */
  active1: number; active7: number; active30: number;
}

/** Who asked anything: in the window, and lately. One pass over each table, back to the start of the window or thirty days, whichever is longer. */
export async function askersOf(r: Reader, w: Span): Promise<Askers> {
  const a = asksSql(r);
  if (!a) return { asks: 0, active: 0, active1: 0, active7: 0, active30: 0 };
  const x = (await r.q<{ asks: number; people: number; a1: number; a7: number; a30: number }>(
    `select coalesce(sum(n), 0) as asks,
            count(*) filter (where n > 0 and ${PERSON}) as people,
            count(*) filter (where last >= $3::bigint and ${PERSON}) as a1,
            count(*) filter (where last >= $4::bigint and ${PERSON}) as a7,
            count(*) filter (where last >= $5::bigint and ${PERSON}) as a30
     from (select a.user_id, max(a.ms) as last, count(*) filter (where a.ms >= $2::bigint) as n from ${a} group by 1) x`,
    [Math.min(w.fromMs, w.at - 30 * DAY_MS), w.fromMs, w.at - DAY_MS, w.at - 7 * DAY_MS, w.at - 30 * DAY_MS]))[0];
  return { asks: num(x?.asks), active: num(x?.people), active1: num(x?.a1), active7: num(x?.a7), active30: num(x?.a30) };
}

// ---- what it cost ---------------------------------------------------------------------------

/** What one source spent on one UTC day under one part of the app, US dollars. */
export interface CostRow { day: string; src: "answers" | "xode" | "calls"; part: string; usd: number }

/**
 * The app's spend by day since `fromMs`, from its three ledgers and nothing
 * else: the meter (you_spend, by when it was charged), Xode's jobs (each job's
 * running total, on the day the job last moved, as the app itself counts it)
 * and Nudj's phone calls (real dollars, on the day the call rang). The meter
 * keeps paise; `usdInr` turns them back into dollars.
 */
export async function costOf(r: Reader, fromMs: number): Promise<CostRow[]> {
  const from = "to_timestamp($1::bigint / 1000.0)";
  const halves: string[] = [];
  if (r.has("you_spend") && ["bot", "at", "paise"].every((c) => r.col("you_spend", c))) {
    halves.push(`select (at at time zone 'utc')::date as day, 'answers' as src, ${partSql("bot")} as part, sum(paise)::numeric as paise, 0::numeric as usd
      from public.you_spend where at >= ${from} group by 1, 3`);
  }
  if (r.has("code_jobs") && ["spent_paise", "updated_at"].every((c) => r.col("code_jobs", c))) {
    halves.push(`select (updated_at at time zone 'utc')::date, 'xode', 'code', sum(spent_paise)::numeric, 0::numeric
      from public.code_jobs where spent_paise > 0 and updated_at >= ${from} group by 1`);
  }
  if (r.has("plan_calls") && ["cost_usd", "ring_at_ms"].every((c) => r.col("plan_calls", c))) {
    halves.push(`select (to_timestamp(ring_at_ms / 1000.0) at time zone 'utc')::date, 'calls', 'plan', 0::numeric, sum(cost_usd)::numeric
      from public.plan_calls where cost_usd > 0 and ring_at_ms >= $1::bigint group by 1`);
  }
  if (!halves.length) return [];
  const rows = await r.q<{ day: string; src: CostRow["src"]; part: string; paise: number; usd: number }>(halves.join(" union all "), [fromMs]);
  return rows.map((x) => ({ day: x.day, src: x.src, part: x.part, usd: num(x.paise) / 100 / r.usdInr + num(x.usd) }));
}

/** The dollars of the rows a test lets through. */
export const costSum = (rows: CostRow[], keep: (x: CostRow) => boolean): number => {
  let sum = 0;
  for (const x of rows) if (keep(x)) sum += x.usd;
  return usd(sum);
};

// ---- who pays -------------------------------------------------------------------------------

export interface Paying { source: "store" | "razorpay"; plan: string; people: number }

/**
 * People on a paid plan right now, by where they pay and for what. A store
 * purchase counts while it is active, not expired and a real one (PRODUCTION);
 * a Razorpay subscription while it is a real one (LIVE) and paid up. Somebody
 * with both is counted once, under Razorpay, which the app also asks first.
 */
export async function payingOf(r: Reader): Promise<Paying[]> {
  const razorpay = r.has("razorpay_subscriptions") && ["user_id", "plan_id", "environment", "entitled_until"].every((c) => r.col("razorpay_subscriptions", c));
  const store = r.has("entitlements") && ["user_id", "active", "expires_at", "environment"].every((c) => r.col("entitlements", c));
  if (!razorpay && !store) return [];
  const rz = razorpay
    ? `select distinct on (user_id) user_id, 'razorpay'::text as source, plan_id as plan
       from public.razorpay_subscriptions where environment = 'LIVE' and entitled_until > now() order by user_id, entitled_until desc`
    : "select null::uuid as user_id, null::text as source, null::text as plan where false";
  // The store's product, without what Google Play adds after a colon; a purchase with no product is known by its entitlement.
  const product = r.col("entitlements", "product") ? "nullif(split_part(product, ':', 1), '')" : "null";
  const st = store
    ? `select user_id, 'store'::text as source, coalesce(${product}, ${r.col("entitlements", "entitlement") ? "nullif(entitlement, '')" : "null"}, 'A store purchase') as plan
       from public.entitlements where active and (expires_at is null or expires_at > now()) and environment = 'PRODUCTION'`
    : "select null::uuid as user_id, null::text as source, null::text as plan where false";
  const rows = await r.q<{ source: Paying["source"]; plan: string; people: number }>(
    `with rz as (${rz}), st as (${st}),
     p as (select * from rz union all select * from st where user_id not in (select user_id from rz))
     select p.source, p.plan, count(*) as people
     from p join auth.users u on u.id = p.user_id and u.deleted_at is null
     group by 1, 2 order by 3 desc, 1, 2`);
  return rows.map((x) => ({ source: x.source, plan: x.plan, people: num(x.people) }));
}

// ---- the call log ---------------------------------------------------------------------------

/** A try that did not end in an answer. A stopped one was the person's doing; a skipped one was never sent. */
export const UNANSWERED: readonly Outcome[] = ["failed", "timeout", "empty", "gone", "invalid"];
export const unanswered = (o: string): boolean => (UNANSWERED as readonly string[]).includes(o);

/** SQL: the same test, on the outcome column. */
export const UNANSWERED_SQL = `outcome in (${UNANSWERED.map((o) => `'${o}'`).join(", ")})`;

const CALL_COLUMNS = ["day", "door", "purpose", "model", "outcome", "status", "calls", "fallbacks", "tokens_in", "tokens_out", "usd", "ms_total", "last_ms"];

/** Is the call log (table insight_calls) there, as its migration makes it. */
export const hasCallLog = (r: Reader): boolean => r.has("insight_calls") && CALL_COLUMNS.every((c) => r.col("insight_calls", c));

/** Whether the call log has anything from `first` on, and the first day it has at all. */
export async function callLogOf(r: Reader, first: string): Promise<{ some: boolean; firstDay: string | null }> {
  if (!hasCallLog(r)) return { some: false, firstDay: null };
  const x = (await r.q<{ some: boolean; first_day: string | null }>(
    `select exists (select 1 from public.insight_calls where day >= $1::date) as some,
            (select min(day) from public.insight_calls) as first_day`, [first]))[0];
  return { some: !!x?.some, firstDay: x?.first_day ?? null };
}

/** How one model's tries ended one way, from `first` on. */
export interface CallTotal {
  model: string; outcome: Outcome; status: number;
  calls: number; fallbacks: number; tokensIn: number; tokensOut: number; usd: number; msTotal: number; lastMs: number;
}

export async function callTotals(r: Reader, first: string): Promise<CallTotal[]> {
  if (!hasCallLog(r)) return [];
  const rows = await r.q<{ model: string; outcome: Outcome; status: number; calls: number; fallbacks: number; tin: number; tout: number; usd: number; ms: number; last: number }>(
    `select model, outcome, status, sum(calls) as calls, sum(fallbacks) as fallbacks, sum(tokens_in) as tin, sum(tokens_out) as tout,
            sum(usd) as usd, sum(ms_total) as ms, max(last_ms) as last
     from public.insight_calls where day >= $1::date group by 1, 2, 3 order by 4 desc limit 5000`, [first]);
  return rows.map((x) => ({
    model: x.model, outcome: x.outcome, status: num(x.status), calls: num(x.calls), fallbacks: num(x.fallbacks),
    tokensIn: num(x.tin), tokensOut: num(x.tout), usd: num(x.usd), msTotal: num(x.ms), lastMs: num(x.last),
  }));
}

/** Why a try got no answer, in words, from its outcome and the provider's status. */
export function reasonOf(outcome: string, status: number): string {
  if (outcome === "timeout") return "no answer in time";
  if (outcome === "empty") return "an empty answer";
  if (outcome === "invalid") return "an answer that could not be read";
  if (outcome === "gone") return status ? `the provider saying the model is not there (${status})` : "the provider saying the model is not there";
  return status ? `${status} from the provider` : "a call that failed before any answer";
}

// ---- the map, walked ------------------------------------------------------------------------

/** The map's slots, with a list of models on each whatever the app published. */
export const slotsOf = (map: Manifest): Slot[] =>
  (Array.isArray(map.slots) ? map.slots : []).filter((s) => s && typeof s.id === "string")
    .map((s) => ({ ...s, label: s.label || s.id, models: (Array.isArray(s.models) ? s.models : []).filter((m) => m && typeof m.id === "string" && m.id) }));

/** Every model the map names, once each; the OpenRouter naming of one wins, since that is the list that is read. */
export function modelsOn(map: Manifest): ModelRef[] {
  const out = new Map<string, ModelRef>();
  for (const s of slotsOf(map)) {
    for (const m of s.models) if (!out.has(m.id) || m.via === "openrouter") out.set(m.id, { id: m.id, via: m.via });
  }
  return [...out.values()];
}

/** Every step of every pipeline, with where it sits: "Area · Pipeline · Step". */
export function stepsOf(map: Manifest): { path: string; step: Step }[] {
  const out: { path: string; step: Step }[] = [];
  for (const a of Array.isArray(map.areas) ? map.areas : []) {
    for (const p of Array.isArray(a?.pipelines) ? a.pipelines : []) {
      for (const s of Array.isArray(p?.steps) ? p.steps : []) {
        if (!s) continue;
        out.push({ path: `${a.name} · ${p.name} · ${s.name}`, step: { ...s, slots: Array.isArray(s.slots) ? s.slots : [], purposes: Array.isArray(s.purposes) ? s.purposes : [] } });
      }
    }
  }
  return out;
}

/** Tells whether a purpose is on a step of the map. A step's purpose ending ".*" covers everything under it. Letter case does not count. */
export function onMap(map: Manifest): (purpose: string) => boolean {
  const exact = new Set<string>();
  const under: string[] = [];
  for (const { step } of stepsOf(map)) {
    for (const p of step.purposes) {
      if (typeof p !== "string" || !p) continue;
      const low = p.toLowerCase();
      if (low.endsWith(".*")) { exact.add(low.slice(0, -2)); under.push(low.slice(0, -1)); } else exact.add(low);
    }
  }
  return (purpose) => {
    const low = purpose.toLowerCase();
    return exact.has(low) || under.some((u) => low.startsWith(u));
  };
}

/** Files a purpose under a part of the app the way the app's own token log does: the first pattern that fits, else "Other". */
export function filer(map: Manifest): (purpose: string) => { key: string; label: string } {
  const parts: { test: RegExp; key: string; label: string }[] = [];
  for (const p of Array.isArray(map.parts) ? map.parts : []) {
    if (!p || typeof p.pattern !== "string" || typeof p.key !== "string") continue;
    try { parts.push({ test: new RegExp(p.pattern), key: p.key, label: p.label || p.key }); } catch { /* a pattern this cannot read files nothing */ }
  }
  return (purpose) => {
    const low = purpose.toLowerCase();
    const hit = parts.find((p) => p.test.test(low));
    return hit ? { key: hit.key, label: hit.label } : { key: "f:other", label: "Other" };
  };
}
