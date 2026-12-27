// One person's page: who they are, what they pay for, how much they used and
// cost, their devices, and everything the app keeps about them as counts. The
// counts come from the one list in surfaces.ts, which also says of each kind
// whether its words can be read in the timeline; nothing here reads a word
// anybody wrote. timeline.ts reads those.
import { InsightError, reading, type Reader } from "./source.ts";
import { PROVIDER, UUID, iso, nameSql, num, profile, tier, usdOf } from "./people.ts";
import { BOTS, KINDS, METER, SURFACES, countSql, kept, switchOf } from "./surfaces.ts";
import { surfaceCounts } from "./timeline.ts";
import type { Holding, PersonPage } from "./types.ts";

type Plan = PersonPage["plan"];
type Usage = PersonPage["usage"];
type Device = PersonPage["devices"][number];

const NO_PERSON = "No such person.";

// The windows, on the database's own clock: the last thirty days counted back from now (as the list counts them),
// this calendar month, and the thirty UTC days the daily chart draws.
const MS30 = "(extract(epoch from now() - interval '30 days') * 1000)::bigint";
const AT30 = "now() - interval '30 days'";
const MONTH = "(date_trunc('month', now() at time zone 'utc') at time zone 'utc')";
const TODAY = "(now() at time zone 'utc')::date";
const FIRST_DAY = `((${TODAY} - 29)::timestamp at time zone 'utc')`;

// ---- who they are -------------------------------------------------------------------------------

interface Who {
  id: string; name: string | null; username: string | null; email: string | null; phone: string | null; provider: string | null;
  created_at: Date | null; last_active: Date | null; onboarded: boolean | null; onboarded_at: Date | null; gender: string | null; language: string | null;
  consent: string | null; keeps: unknown; delete_at: Date | null; github: string | null;
}

async function whoIs(r: Reader, id: string): Promise<Who> {
  const turns = r.has("bot_chat_turns") ? "(select to_timestamp(max(at_ms) / 1000.0) from public.bot_chat_turns where user_id = u.id and role = 'me')" : "null::timestamptz";
  const keyboard = r.has("cleanup_history") ? "(select max(created_at) from public.cleanup_history where user_id = u.id and deleted_at is null)" : "null::timestamptz";
  const style = r.has("personalities") && r.col("personalities", "data");
  // Their GitHub name, from the app's installation or the account they linked, where the app keeps it.
  const github = [
    r.col("code_installations", "github_login") ? "(select github_login from public.code_installations where user_id = u.id and github_login is not null order by updated_at desc limit 1)" : null,
    r.col("code_oauth_links", "github_login") ? "(select github_login from public.code_oauth_links where user_id = u.id and github_login is not null limit 1)" : null,
  ].filter(Boolean);
  const row = (await r.q<Who>(
    `select u.id, ${nameSql(r)} as name, nullif(${profile(r, "username", "text")}, '') as username,
            nullif(u.email, '')::text as email, nullif(u.phone, '')::text as phone, ${PROVIDER}::text as provider,
            u.created_at, ${profile(r, "onboarded", "boolean")} as onboarded, ${profile(r, "onboarded_at", "timestamptz")} as onboarded_at,
            ${profile(r, "gender", "text")} as gender, ${profile(r, "language", "text")} as language,
            greatest(u.last_sign_in_at, ${profile(r, "last_seen_at", "timestamptz")}, ${turns}, ${keyboard}) as last_active,
            ${style ? "pe.data->>'aiConsentAt'" : "null"} as consent, ${style ? "pe.data->'retainHistory'" : "null"} as keeps,
            ${r.has("account_deletions") ? "(select delete_at from public.account_deletions d where d.user_id = u.id)" : "null::timestamptz"} as delete_at,
            ${github.length ? `coalesce(${github.join(", ")})` : "null"}::text as github
     from auth.users u
     left join public.profiles p on p.user_id = u.id
     ${style ? "left join public.personalities pe on pe.user_id = u.id" : ""}
     where u.id = $1 and u.deleted_at is null`, [id]))[0];
  if (!row) throw new InsightError(NO_PERSON, 404);
  return row;
}

// ---- what they pay for --------------------------------------------------------------------------

/**
 * Their plan: the Razorpay subscription or the store purchase that is paid
 * right now, by the rules people.ts lists everyone under. When nothing is paid,
 * the latest record of either is still told (a purchase that ran out, a test
 * one), under the plan "Free".
 */
async function planOf(r: Reader, id: string): Promise<Plan> {
  const parts: string[] = [];
  const z = (c: string) => r.col("razorpay_subscriptions", c);
  if (r.has("razorpay_subscriptions") && z("user_id") && z("plan_id") && z("entitled_until")) {
    const real = z("environment") ? "environment = 'LIVE'" : "true";
    const paid = `(${real} and entitled_until > now())`;
    parts.push(`select 'razorpay'::text as source, ${tier("plan_id", "'Paid'")} as label, ${paid} as paying, plan_id::text as product,
        case when not ${real} then 'test' when ${paid} and ${z("cancel_at_period_end") ? "cancel_at_period_end" : "false"} then 'ending'
             else ${z("status") ? "status" : "null"} end::text as status,
        entitled_until as until, 0 as rank
      from public.razorpay_subscriptions where user_id = $1`);
  }
  const e = (c: string) => r.col("entitlements", c);
  if (r.has("entitlements") && e("user_id") && e("active") && e("expires_at")) {
    const product = e("product") ? "btrim(split_part(coalesce(product, ''), ':', 1))" : "''";
    const real = e("environment") ? "environment = 'PRODUCTION'" : "true";
    const paid = `(active and (expires_at is null or expires_at > now()) and ${real})`;
    parts.push(`select 'store'::text as source, ${tier(product, `coalesce(nullif(${product}, ''), 'Paid')`)} as label, ${paid} as paying, nullif(${product}, '')::text as product,
        case when not active then 'ended' when expires_at <= now() then 'expired' when not ${real} then 'test' else 'active' end::text as status,
        expires_at as until, 1 as rank
      from public.entitlements where user_id = $1`);
  }
  if (!parts.length) return { label: "Free", paying: false, source: "none", product: null, status: null, until: null };
  const x = (await r.q<{ source: "store" | "razorpay"; label: string; paying: boolean; product: string | null; status: string | null; until: Date | null }>(
    `select * from (${parts.join(" union all ")}) x order by paying desc, case when paying then rank end, until desc nulls last, rank limit 1`, [id]))[0];
  if (!x) return { label: "Free", paying: false, source: "none", product: null, status: null, until: null };
  return { label: x.paying ? x.label : "Free", paying: x.paying === true, source: x.source, product: x.product, status: x.status, until: iso(x.until) };
}

// ---- how much they used -------------------------------------------------------------------------

async function usageOf(r: Reader, id: string): Promise<Usage> {
  const turns = r.has("bot_chat_turns");
  const keyboard = r.has("cleanup_history");
  const spend = r.has("you_spend");
  const jobs = r.has("code_jobs");
  const tokens = r.has("token_uses");
  // What an answer cost is the member's who asked, when a plan is shared: `by` names them, else it is the payer's own.
  const mine = r.col("you_spend", "by") ? "((user_id = $1 and \"by\" is null) or \"by\" = $1)" : "user_id = $1";
  // A database with none of these tables is asked nothing about the person: the id goes only where a query names it.
  const of = (text: string): unknown[] => (text.includes("$1") ? [id] : []);

  const totals = `select * from
      (${turns ? `select count(*) as t_all, count(*) filter (where at_ms >= ${MS30}) as t_30, min(at_ms) as t_first
          from public.bot_chat_turns where user_id = $1 and role = 'me'` : "select 0 as t_all, 0 as t_30, null::bigint as t_first"}) a,
      (${keyboard ? `select count(*) as k_all, count(*) filter (where created_at >= ${AT30}) as k_30, (extract(epoch from min(created_at)) * 1000)::bigint as k_first
          from public.cleanup_history where user_id = $1 and deleted_at is null` : "select 0 as k_all, 0 as k_30, null::bigint as k_first"}) b,
      (${spend ? `select coalesce(sum(paise), 0) as s_all, coalesce(sum(paise) filter (where at >= ${AT30}), 0) as s_30,
                 coalesce(sum(paise) filter (where at >= ${MONTH}), 0) as s_month
          from public.you_spend where ${mine}` : "select 0 as s_all, 0 as s_30, 0 as s_month"}) c,
      (${jobs ? `select coalesce(sum(spent_paise), 0) as j_all, coalesce(sum(spent_paise) filter (where updated_at >= ${AT30}), 0) as j_30,
                coalesce(sum(spent_paise) filter (where updated_at >= ${MONTH}), 0) as j_month
          from public.code_jobs where user_id = $1` : "select 0 as j_all, 0 as j_30, 0 as j_month"}) d,
      (${tokens ? `select coalesce(sum(tokens_in), 0) as in_30, coalesce(sum(tokens_out), 0) as out_30
          from public.token_uses where user_id = $1 and at_ms >= ${MS30}` : "select 0 as in_30, 0 as out_30"}) e`;
  const t = (await r.q<Record<string, number | null>>(totals, of(totals)))[0] ?? {};

  // One point a UTC day, thirty of them, the days with nothing included.
  const halves = [
    turns ? `select (to_timestamp(at_ms / 1000.0) at time zone 'utc')::date as day, count(*) as asks, 0 as paise
      from public.bot_chat_turns where user_id = $1 and role = 'me' and at_ms >= (extract(epoch from ${FIRST_DAY}) * 1000)::bigint group by 1` : null,
    keyboard ? `select (created_at at time zone 'utc')::date as day, count(*) as asks, 0 as paise
      from public.cleanup_history where user_id = $1 and deleted_at is null and created_at >= ${FIRST_DAY} group by 1` : null,
    spend ? `select (at at time zone 'utc')::date as day, 0 as asks, sum(paise) as paise from public.you_spend where ${mine} and at >= ${FIRST_DAY} group by 1` : null,
    jobs ? `select (updated_at at time zone 'utc')::date as day, 0 as asks, sum(spent_paise) as paise from public.code_jobs where user_id = $1 and updated_at >= ${FIRST_DAY} group by 1` : null,
  ].filter(Boolean);
  const daily = `with d as (select generate_series(${TODAY} - 29, ${TODAY}, interval '1 day')::date as day),
          a as (${halves.length ? halves.join(" union all ") : "select null::date as day, 0 as asks, 0 as paise where false"})
     select to_char(d.day, 'YYYY-MM-DD') as day, coalesce(sum(a.asks), 0) as asks, coalesce(sum(a.paise), 0) as paise
     from d left join a on a.day = d.day group by d.day order by d.day`;
  const days = await r.q<{ day: string; asks: number; paise: number }>(daily, of(daily));

  // By part of the app, thirty days: what they asked each bot and the keyboard, and what each cost.
  const pieces = [
    turns ? `select bot as part, count(*) as asks, 0 as paise from public.bot_chat_turns where user_id = $1 and role = 'me' and at_ms >= ${MS30} group by 1` : null,
    keyboard ? `select 'keybot' as part, count(*) as asks, 0 as paise from public.cleanup_history where user_id = $1 and deleted_at is null and created_at >= ${AT30}` : null,
    spend ? `select bot as part, 0 as asks, sum(paise) as paise from public.you_spend where ${mine} and at >= ${AT30} group by 1` : null,
    jobs ? `select 'code' as part, 0 as asks, coalesce(sum(spent_paise), 0) as paise from public.code_jobs where user_id = $1 and updated_at >= ${AT30}` : null,
  ].filter(Boolean);
  const byKey = new Map<string, { asks: number; paise: number }>();
  if (pieces.length) {
    for (const x of await r.q<{ part: string; asks: number; paise: number }>(pieces.map((p) => `(${p})`).join(" union all "), [id])) {
      if (!x.part || (num(x.asks) === 0 && num(x.paise) === 0)) continue;
      const key = METER[x.part] ?? x.part;
      const had = byKey.get(key) ?? { asks: 0, paise: 0 };
      byKey.set(key, { asks: had.asks + num(x.asks), paise: had.paise + num(x.paise) });
    }
  }
  // A slug that is none of the app's own is a bot somebody made: it goes by the name its maker gave it.
  const made = [...byKey.keys()].filter((k) => !BOTS[k]);
  const names = new Map<string, string>();
  if (made.length && r.has("bots")) {
    for (const b of await r.q<{ slug: string; name: string }>("select slug, name from public.bots where slug = any($1::text[])", [made])) if (b.name) names.set(b.slug, b.name);
  }
  const byPart = [...byKey].map(([key, v]) => ({ key, label: BOTS[key] ?? names.get(key) ?? key, usd: usdOf(v.paise, r.usdInr), asks: v.asks }))
    .sort((a, b) => b.usd - a.usd || b.asks - a.asks || a.label.localeCompare(b.label));

  const byModel = tokens
    ? (await r.q<{ model: string; calls: number; tin: number; tout: number }>(
        `select model, count(*) as calls, coalesce(sum(tokens_in), 0) as tin, coalesce(sum(tokens_out), 0) as tout
         from public.token_uses where user_id = $1 and at_ms >= ${MS30} group by 1 order by 2 desc, 1 limit 200`, [id]))
        .map((x) => ({ model: x.model || "(not named)", calls: num(x.calls), tokensIn: num(x.tin), tokensOut: num(x.tout) }))
    : [];

  const firsts = [t.t_first, t.k_first].filter((v): v is number => typeof v === "number" && v > 0);
  return {
    usdMonth: usdOf(num(t.s_month) + num(t.j_month), r.usdInr),
    usd30: usdOf(num(t.s_30) + num(t.j_30), r.usdInr),
    usdAll: usdOf(num(t.s_all) + num(t.j_all), r.usdInr),
    asks30: num(t.t_30) + num(t.k_30),
    asksAll: num(t.t_all) + num(t.k_all),
    firstAskAt: firsts.length ? new Date(Math.min(...firsts)).toISOString() : null,
    tokensIn30: num(t.in_30), tokensOut30: num(t.out_30),
    daily: days.map((d) => ({ day: d.day, asks: num(d.asks), usd: usdOf(d.paise, r.usdInr) })),
    byPart, byModel,
  };
}

// ---- their devices ------------------------------------------------------------------------------

async function devicesOf(r: Reader, id: string): Promise<Device[]> {
  const parts = [
    r.has("push_tokens") ? `select 'phone'::text as kind, case platform when 'ios' then 'iPhone' when 'android' then 'Android phone' else 'Phone' end as name,
        platform::text as platform, ${r.col("push_tokens", "app_version") ? "app_version" : "null"}::text as version, updated_at as seen
      from public.push_tokens where user_id = $1` : null,
    r.has("you_computers") ? `select 'computer'::text as kind, coalesce(nullif(name, ''), 'A computer') as name, os::text as platform, null::text as version, last_seen as seen
      from public.you_computers where user_id = $1` : null,
    r.has("device_tokens") ? `select case when kind = 'cli' then 'terminal' else 'computer' end::text as kind,
        coalesce(nullif(name, ''), case when kind = 'cli' then 'A terminal' else 'The desktop app' end) as name,
        platform::text as platform, null::text as version, coalesce(last_used_at, created_at) as seen
      from public.device_tokens where user_id = $1 and revoked_at is null` : null,
  ].filter(Boolean);
  if (!parts.length) return [];
  const rows = await r.q<{ kind: Device["kind"]; name: string; platform: string | null; version: string | null; seen: Date | null }>(
    `select * from (${parts.map((p) => `(${p})`).join(" union all ")}) x order by seen desc nulls last, name`, [id]);
  return rows.map((x) => ({ kind: x.kind, name: x.name, platform: x.platform ?? "", version: x.version, lastSeenAt: iso(x.seen) }));
}

// ---- everything kept ----------------------------------------------------------------------------

/** Each kind of thing the app keeps about them that they have any of, counted. No kind's content is read to count it. */
async function holdingsOf(r: Reader, id: string): Promise<Holding[]> {
  const kinds = KINDS.filter((k) => kept(k, r));
  if (!kinds.length) return [];
  const rows = await r.q<{ key: string; n: number; last: Date | null }>(kinds.map((k) => `(${countSql(k)})`).join(" union all "), [id]);
  const got = new Map(rows.map((x) => [x.key, x]));
  return kinds.flatMap((k) => {
    const x = got.get(k.key);
    return x && num(x.n) > 0 ? [{ key: k.key, label: k.label, group: k.group, count: num(x.n), lastAt: iso(x.last), visibility: k.visibility }] : [];
  });
}

// ---- the page -----------------------------------------------------------------------------------

export async function personPage(id: string): Promise<PersonPage> {
  return reading(async (r) => {
    if (!UUID.test(String(id))) throw new InsightError(NO_PERSON, 404);
    const who = await whoIs(r, id);
    const plan = await planOf(r, id);
    const usage = await usageOf(r, id);
    const devices = await devicesOf(r, id);
    const holdings = await holdingsOf(r, id);
    const counts = await surfaceCounts(r, id);
    const consent = who.consent ? iso(who.consent) : null;
    return {
      person: {
        id: who.id, name: who.name, username: who.username, email: who.email, phone: who.phone, provider: who.provider,
        createdAt: iso(who.created_at), lastActiveAt: iso(who.last_active), onboarded: who.onboarded,
        plan: plan.label, paying: plan.paying, asks30: usage.asks30, usd30: usage.usd30,
        gender: who.gender, language: who.language, onboardedAt: iso(who.onboarded_at),
        aiConsentAt: consent,
        // Kept unless they switched it off; when they never chose, the app's own default decides and this page does not guess.
        keepsHistory: typeof who.keeps === "boolean" ? who.keeps : null,
        deleteAt: iso(who.delete_at), github: who.github,
      },
      plan, usage, devices, holdings,
      surfaces: SURFACES.flatMap((s) => {
        const count = counts.get(s.id) ?? 0;
        const waits = switchOf(s.id);
        return count > 0 ? [{ id: s.id, label: s.label, count, hidden: !!waits && !r.show[waits] }] : [];
      }),
    };
  });
}
