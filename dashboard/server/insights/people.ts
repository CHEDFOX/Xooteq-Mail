// The People list: everyone with an account in the app, a page of fifty at a
// time, with how they sign in, what they pay for, when they were last around
// and how much they asked and cost in thirty days. The sums for everybody are
// made once per table and joined, so a sort by asks or by cost orders the whole
// list, not one page of it. person.ts reads the same name and plan from here.
import { reading, type Reader } from "./source.ts";
import type { PeopleFilter, PeoplePage, PeopleSort, PersonRow } from "./types.ts";

export const PAGE_SIZE = 50;

const SORTS: readonly PeopleSort[] = ["active", "joined", "asks", "cost", "name"];
const FILTERS: readonly PeopleFilter[] = ["all", "active7", "new30", "paying", "quiet"];

// ---- small things person.ts and timeline.ts use too ---------------------------------------------

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A time from the database as the page gets it. */
export const iso = (v: unknown): string | null => {
  const d = v instanceof Date ? v : typeof v === "string" && v ? new Date(v) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toISOString() : null;
};

export const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : v === null || v === undefined ? 0 : Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** The meter's paise as US dollars, to six places. */
export const usdOf = (paise: unknown, usdInr: number): number => Math.round((num(paise) / 100 / usdInr) * 1e6) / 1e6;

/** A pattern for ILIKE that finds the text as typed: its %, _ and \ mean themselves. */
export const contains = (text: string): string => `%${text.replace(/[\\%_]/g, "\\$&")}%`;

/** A person in a few words, for the record of who looked at whom. */
export const labelOf = (p: { name: string | null; email: string | null; phone: string | null; username?: string | null }): string =>
  p.name ?? p.email ?? p.phone ?? (p.username ? `@${p.username}` : "Someone with no name");

// ---- who a person is, in SQL --------------------------------------------------------------------

const meta = (k: string) => `nullif(btrim(u.raw_user_meta_data->>'${k}'), '')`;
const pair = (a: string, b: string) => `nullif(concat_ws(' ', ${meta(a)}, ${meta(b)}), '')`;

/** A column of public.profiles (as p), or nothing when an older database lacks it. */
export const profile = (r: Reader, column: string, type: string): string => (r.col("profiles", column) ? `p.${column}` : `null::${type}`);

/** The name they gave the app, else the one their sign-in provider sent (the keys server/appUsers.ts reads). */
export const nameSql = (r: Reader): string =>
  `coalesce(nullif(btrim(${profile(r, "full_name", "text")}), ''),
    ${["full_name", "name", "display_name", "fullName", "displayName", "user_name", "nickname", "preferred_username"].map(meta).join(", ")},
    ${pair("first_name", "last_name")}, ${pair("given_name", "family_name")}, ${pair("firstName", "lastName")})`;

/** How they sign in; an account with no sign-in at all is anonymous whatever else it says. */
export const PROVIDER = "coalesce(case when u.is_anonymous then 'anonymous' end, nullif(u.raw_app_meta_data->>'provider', ''))";

// ---- what a person pays for, in SQL -------------------------------------------------------------

/** "Elite" or "Lite" when the product or plan is named for one (elite first: the word holds "lite"), else `other`. */
export const tier = (name: string, other: string): string =>
  `case when lower(${name}) like '%elite%' then 'Elite' when lower(${name}) like '%lite%' then 'Lite' else ${other} end`;

const none = (columns: string) => `select ${columns} where false`;

/**
 * The two places a plan is paid, as sub-selects with (user_id, label): a store
 * purchase that is active, not expired and a real one (PRODUCTION), named by
 * its product without what Google Play adds after a colon; and the Razorpay
 * subscription that is a real one (LIVE) and paid up the longest.
 */
export function planSql(r: Reader): { store: string; razorpay: string } {
  const e = (c: string) => r.col("entitlements", c);
  const product = e("product") ? "btrim(split_part(coalesce(product, ''), ':', 1))" : "''";
  const store = r.has("entitlements") && e("user_id") && e("active") && e("expires_at")
    ? `select user_id, ${tier(product, `coalesce(nullif(${product}, ''), 'Paid')`)} as label
       from public.entitlements where active and (expires_at is null or expires_at > now())${e("environment") ? " and environment = 'PRODUCTION'" : ""}`
    : none("null::uuid as user_id, null::text as label");
  const z = (c: string) => r.col("razorpay_subscriptions", c);
  const razorpay = r.has("razorpay_subscriptions") && z("user_id") && z("plan_id") && z("entitled_until")
    ? `select distinct on (user_id) user_id, ${tier("plan_id", "'Paid'")} as label
       from public.razorpay_subscriptions where entitled_until > now()${z("environment") ? " and environment = 'LIVE'" : ""}
       order by user_id, entitled_until desc`
    : none("null::uuid as user_id, null::text as label");
  return { store, razorpay };
}

/** With `rz` and `st` joined: the plan's name (Razorpay first, as the app itself asks it first) and whether anything is paid. */
export const PLAN = "coalesce(rz.label, st.label, 'Free')";
export const PAYING = "(rz.user_id is not null or st.user_id is not null)";

// ---- the list -----------------------------------------------------------------------------------

interface Row {
  everyone: number; new30: number; active7: number; paying_now: number; total: number;
  id: string | null; name: string | null; username: string | null; email: string | null; phone: string | null; provider: string | null;
  created_at: Date | null; last_active: Date | null; onboarded: boolean | null; plan: string | null; paying: boolean | null;
  asks30: number | null; paise30: number | null;
}

/** One person's sums per table, or an empty table of the same shape when the database lacks it. */
function sums(r: Reader): { turns: string; keyboard: string; spend: string; jobs: string } {
  const turns = r.has("bot_chat_turns")
    ? `select user_id, max(at_ms) as last_ms, count(*) filter (where at_ms >= (extract(epoch from now() - interval '30 days') * 1000)::bigint) as n30
       from public.bot_chat_turns where role = 'me' group by user_id`
    : none("null::uuid as user_id, null::bigint as last_ms, 0::bigint as n30");
  const keyboard = r.has("cleanup_history")
    ? `select user_id, max(created_at) as last_at, count(*) filter (where created_at >= now() - interval '30 days') as n30
       from public.cleanup_history where deleted_at is null group by user_id`
    : none("null::uuid as user_id, null::timestamptz as last_at, 0::bigint as n30");
  // What an answer cost is the member's who asked, when a plan is shared: `by` names them, else it is the payer's own.
  const who = r.col("you_spend", "by") ? "coalesce(\"by\", user_id)" : "user_id";
  const spend = r.has("you_spend")
    ? `select ${who} as user_id, sum(paise) as paise from public.you_spend where at >= now() - interval '30 days' group by 1`
    : none("null::uuid as user_id, 0::bigint as paise");
  const jobs = r.has("code_jobs")
    ? `select user_id, sum(spent_paise) as paise from public.code_jobs where spent_paise > 0 and updated_at >= now() - interval '30 days' group by user_id`
    : none("null::uuid as user_id, 0::bigint as paise");
  return { turns, keyboard, spend, jobs };
}

const ORDER: Record<PeopleSort, string> = {
  active: "last_active desc nulls last, created_at desc nulls last, id",
  joined: "created_at desc nulls last, id",
  asks: "asks30 desc, last_active desc nulls last, id",
  cost: "paise30 desc, asks30 desc, last_active desc nulls last, id",
  name: "lower(name) nulls last, lower(coalesce(email, phone, '')), id",
};

const KEEP: Record<PeopleFilter, string> = {
  all: "true",
  active7: "last_active >= now() - interval '7 days'",
  new30: "created_at >= now() - interval '30 days'",
  paying: "paying",
  quiet: "(last_active is null or last_active < now() - interval '30 days')",
};

export async function peoplePage(opts: { q?: string; sort?: string; filter?: string; page?: number | string } = {}): Promise<PeoplePage> {
  const q = String(opts.q ?? "").trim().slice(0, 200);
  const sort = SORTS.includes(opts.sort as PeopleSort) ? opts.sort as PeopleSort : "active";
  const filter = FILTERS.includes(opts.filter as PeopleFilter) ? opts.filter as PeopleFilter : "all";
  const asked = Math.max(1, Math.trunc(Number(opts.page)) || 1);

  return reading(async (r) => {
    const s = sums(r);
    const plan = planSql(r);
    // Found by any part of a name, username, email or phone as typed, or by the whole id.
    const search = q
      ? `and (name ilike $2 or username ilike $2 or email ilike $2 or phone ilike $2 or id::text = $3)`
      : "";
    const params: unknown[] = [asked];
    if (q) params.push(contains(q), q.toLowerCase());

    const rows = await r.q<Row>(
      `with base as materialized (
         select u.id, ${nameSql(r)} as name, nullif(${profile(r, "username", "text")}, '') as username,
                nullif(u.email, '')::text as email, nullif(u.phone, '')::text as phone, ${PROVIDER}::text as provider,
                u.created_at, ${profile(r, "onboarded", "boolean")} as onboarded,
                greatest(u.last_sign_in_at, ${profile(r, "last_seen_at", "timestamptz")}, to_timestamp(t.last_ms / 1000.0), k.last_at) as last_active,
                ${PLAN} as plan, ${PAYING} as paying,
                coalesce(t.n30, 0) + coalesce(k.n30, 0) as asks30,
                coalesce(sp.paise, 0) + coalesce(j.paise, 0) as paise30
         from auth.users u
         left join public.profiles p on p.user_id = u.id
         left join (${s.turns}) t on t.user_id = u.id
         left join (${s.keyboard}) k on k.user_id = u.id
         left join (${s.spend}) sp on sp.user_id = u.id
         left join (${s.jobs}) j on j.user_id = u.id
         left join (${plan.razorpay}) rz on rz.user_id = u.id
         left join (${plan.store}) st on st.user_id = u.id
         where u.deleted_at is null),
       found as (select * from base where ${KEEP[filter]} ${search}),
       c as (select count(*) as everyone, count(*) filter (where ${KEEP.new30}) as new30,
                    count(*) filter (where ${KEEP.active7}) as active7, count(*) filter (where paying) as paying_now from base),
       n as (select count(*) as total from found)
       select c.*, n.total, x.*
       from c cross join n
       left join lateral (
         select * from found order by ${ORDER[sort]}
         limit ${PAGE_SIZE} offset greatest(0, least($1::bigint - 1, (n.total - 1) / ${PAGE_SIZE})) * ${PAGE_SIZE}) x on true`,
      params);

    const first = rows[0];
    const total = num(first?.total);
    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const people: PersonRow[] = rows.filter((x) => x.id !== null).map((x) => ({
      id: x.id!, name: x.name, username: x.username, email: x.email, phone: x.phone, provider: x.provider,
      createdAt: iso(x.created_at), lastActiveAt: iso(x.last_active), onboarded: x.onboarded,
      plan: x.plan ?? "Free", paying: x.paying === true,
      asks30: num(x.asks30), usd30: usdOf(x.paise30, r.usdInr),
    }));
    return {
      total, page: Math.min(asked, totalPages), totalPages, people,
      counts: { total: num(first?.everyone), new30: num(first?.new30), active7: num(first?.active7), paying: num(first?.paying_now) },
    };
  });
}
