// App insights' Costs page: what the app spent by day (the meter's answers,
// Xode's jobs, phone calls), by part of the app, by model, by what the calls
// were for, and by the people who cost most; how much speech was heard; who
// pays; and what these numbers leave out. Dollars by model are the provider's
// own charge when the app keeps its call log, and tokens at list price when it
// does not. The app keeps no amounts paid, so paying people are only counted.
import { catalogOf } from "./catalog.ts";
import { reading, type Reader } from "./source.ts";
import {
  askersOf, callLogOf, callTotals, costOf, costSum, dayOf, filer, monthStart, num, partLabel, payingOf, slotsOf, spanOf, usd,
  type Span,
} from "./use.ts";
import type { CostsPage, Manifest } from "./types.ts";

const TOP_PEOPLE = 10;

/** What these numbers leave out, said once and shown under them. */
const NOT_COUNTED = [
  "The meeting bot's provider: the app records no charge for the bot that joins a meeting.",
  "Web search and reading pages from the web: what those services charge is recorded nowhere.",
  "Storage, servers and everything else the app runs on: none of that is in its database.",
  "The mail worker and the oracle worker run apart from the app, with their own keys: what their models cost is not on this meter.",
  "Some parts of the app call models without putting the charge on the meter (Babbl, the Wall, Sites and Discover, the widget, video checks): their tokens are counted here, their dollars are missing from the totals.",
  "Every charge is rounded up to a whole paisa, and a call the provider put no price on is counted at a high estimate, so the totals lean a little high.",
];

type Tally = { calls: number; tokensIn: number; tokensOut: number; usd: number };
const add = <K>(to: Map<K, Tally>, key: K, x: Tally): void => {
  const t = to.get(key) ?? { calls: 0, tokensIn: 0, tokensOut: 0, usd: 0 };
  t.calls += x.calls; t.tokensIn += x.tokensIn; t.tokensOut += x.tokensOut; t.usd += x.usd;
  to.set(key, t);
};

/** The token log by task and model: the calls that were answered, and their tokens. Xode's jobs, one task each, are folded into one. */
async function tokensOf(r: Reader, w: Span): Promise<{ key: string; label: string; model: string; calls: number; tokensIn: number; tokensOut: number }[]> {
  if (!r.has("token_uses") || !["task_key", "model", "at_ms", "tokens_in", "tokens_out"].every((c) => r.col("token_uses", c))) return [];
  const label = r.col("token_uses", "task_label") ? "task_label" : "''";
  const rows = await r.q<{ key: string; label: string | null; model: string; calls: number; tin: number; tout: number }>(
    `select (case when task_key like 'job:%' then 'jobs' else task_key end) as key,
            max(case when task_key like 'job:%' then '' else ${label} end) as label, model,
            count(*) as calls, sum(tokens_in) as tin, sum(tokens_out) as tout
     from public.token_uses where at_ms >= $1::bigint group by 1, 3 order by 4 desc limit 5000`, [w.fromMs]);
  return rows.map((x) => ({ key: x.key, label: x.key === "jobs" ? "Xode jobs" : x.label || x.key, model: x.model, calls: num(x.calls), tokensIn: num(x.tin), tokensOut: num(x.tout) }));
}

/** The ten people the app spent most on in the window: the meter by who really used it, and their Xode jobs. */
async function topPeopleOf(r: Reader, w: Span, names: boolean): Promise<CostsPage["topPeople"]> {
  const from = "to_timestamp($1::bigint / 1000.0)";
  const halves: string[] = [];
  if (r.has("you_spend") && ["user_id", "at", "paise"].every((c) => r.col("you_spend", c))) {
    const who = r.col("you_spend", "by") ? "coalesce(by, user_id)" : "user_id";
    halves.push(`select ${who} as id, sum(paise)::numeric as paise from public.you_spend where at >= ${from} group by 1`);
  }
  if (r.has("code_jobs") && ["user_id", "spent_paise", "updated_at"].every((c) => r.col("code_jobs", c))) {
    halves.push(`select user_id, sum(spent_paise)::numeric from public.code_jobs where spent_paise > 0 and updated_at >= ${from} group by 1`);
  }
  if (!halves.length) return [];
  const full = r.has("profiles") && r.col("profiles", "full_name") && r.col("profiles", "user_id");
  const rows = await r.q<{ id: string; paise: number; name: string | null; email: string | null }>(
    `with s as (${halves.join(" union all ")}),
     t as (select id, sum(paise) as paise from s group by 1 having sum(paise) > 0 order by 2 desc, 1 limit ${TOP_PEOPLE})
     select t.id, t.paise, u.email::text as email,
            coalesce(${full ? "nullif(p.full_name, '')," : ""} nullif(u.raw_user_meta_data->>'full_name', ''), nullif(u.raw_user_meta_data->>'name', '')) as name
     from t left join auth.users u on u.id = t.id ${full ? "left join public.profiles p on p.user_id = t.id" : ""}
     order by t.paise desc, t.id`, [w.fromMs]);
  // Who they are is for those who may open the People pages; anyone else sees what was spent, not on whom.
  return rows.map((x) => ({ id: x.id, name: names ? x.name : null, email: names ? x.email || null : null, usd: usd(num(x.paise) / 100 / r.usdInr) }));
}

/**
 * What a minute of speech costs at most: the dearest list price among the
 * engines that can hear a recording (the map's "stt:file" slot), or among all
 * the engines priced when that slot names none of them.
 */
function speechRate(map: Manifest): number {
  const prices = map.prices?.sttUsdPerMinute ?? {};
  const price = (k: string | undefined) => (k !== undefined && Number.isFinite(prices[k]) && prices[k]! > 0 ? prices[k]! : null);
  const heard = (slotsOf(map).find((s) => s.id === "stt:file")?.models ?? [])
    .map((m) => price(m.via) ?? price(m.id.split("/")[0])).filter((p): p is number => p !== null);
  const all = heard.length ? heard : Object.keys(prices).map(price).filter((p): p is number => p !== null);
  return all.length ? Math.max(...all) : 0;
}

async function speechOf(r: Reader, w: Span): Promise<CostsPage["speech"]> {
  if (!r.has("usage_events") || !r.col("usage_events", "audio_seconds") || !r.col("usage_events", "created_at")) return { minutes: 0, requests: 0, usdEstimate: 0 };
  const x = (await r.q<{ seconds: number; requests: number }>(
    `select coalesce(sum(audio_seconds), 0) as seconds, count(*) filter (where audio_seconds > 0) as requests
     from public.usage_events where created_at >= to_timestamp($1::bigint / 1000.0)`, [w.fromMs]))[0];
  const minutes = num(x?.seconds) / 60;
  // An estimate, and no more: every minute at the dearest engine's list price. What the meter really charged for speech is
  // already inside the answers' total, so this is never added to anything.
  return { minutes: Math.round(minutes * 100) / 100, requests: num(x?.requests), usdEstimate: usd(minutes * speechRate(r.map)) };
}

/** `names`: whether the reader may see who the people are (the People pages are open to them). */
export async function costsPage(days: number, names = true): Promise<CostsPage> {
  const at = Date.now();
  const w = spanOf(days, at);
  return reading(async (r) => {
    const month = monthStart(at), lastMonth = monthStart(at, 1);
    const cost = await costOf(r, Math.min(w.fromMs, lastMonth));
    const inWindow = cost.filter((x) => x.day >= w.first && x.day <= w.today);
    const window = costSum(inWindow, () => true);
    const askers = await askersOf(r, w);

    const byDay = new Map<string, { answers: number; xode: number; calls: number }>();
    const byPart = new Map<string, number>();
    for (const x of inWindow) {
      const d = byDay.get(x.day) ?? { answers: 0, xode: 0, calls: 0 };
      d[x.src] += x.usd;
      byDay.set(x.day, d);
      byPart.set(x.part, (byPart.get(x.part) ?? 0) + x.usd);
    }

    // By model and by task. The call log has the provider's own charge; the token log has tokens, priced here at list price.
    const log = await callLogOf(r, w.first);
    const covers = log.some && log.firstDay !== null && log.firstDay <= w.first;
    const tokens = covers ? [] : await tokensOf(r, w);
    const listed = catalogOf([...new Set(tokens.map((t) => t.model))]);
    const unlisted = r.map.prices?.unlisted;
    const price = (v: number | null | undefined, fallback: number | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : num(fallback));
    const estimate = (t: { model: string; tokensIn: number; tokensOut: number }) =>
      (t.tokensIn * price(listed[t.model]?.priceIn, unlisted?.usdPerMIn) + t.tokensOut * price(listed[t.model]?.priceOut, unlisted?.usdPerMOut)) / 1e6;

    const models = new Map<string, Tally>();
    if (log.some) {
      for (const x of await callTotals(r, w.first)) {
        add(models, x.model, { calls: x.outcome === "skipped" ? 0 : x.calls, tokensIn: x.tokensIn, tokensOut: x.tokensOut, usd: x.usd });
      }
    } else {
      for (const t of tokens) add(models, t.model, { ...t, usd: estimate(t) });
    }

    const tasks = new Map<string, Tally>();
    const labels = new Map<string, string>();
    if (covers) {
      const file = filer(r.map);
      const rows = await r.q<{ purpose: string; calls: number; usd: number; tin: number; tout: number }>(
        `select purpose, coalesce(sum(calls) filter (where outcome <> 'skipped'), 0) as calls, sum(usd) as usd, sum(tokens_in) as tin, sum(tokens_out) as tout
         from public.insight_calls where day >= $1::date group by 1 order by 2 desc limit 2000`, [w.first]);
      for (const x of rows) {
        const part = file(x.purpose);
        add(tasks, part.key, { calls: num(x.calls), tokensIn: num(x.tin), tokensOut: num(x.tout), usd: num(x.usd) });
        labels.set(part.key, part.label);
      }
    } else {
      for (const t of tokens) {
        add(tasks, t.key, { ...t, usd: estimate(t) });
        if (!labels.get(t.key) || labels.get(t.key) === t.key) labels.set(t.key, t.label);
      }
    }

    return {
      days: w.days,
      usdInr: r.usdInr,
      totals: {
        today: costSum(cost, (x) => x.day === w.today),
        month: costSum(cost, (x) => x.day >= dayOf(month) && x.day <= w.today),
        lastMonth: costSum(cost, (x) => x.day >= dayOf(lastMonth) && x.day < dayOf(month)),
        window,
        perActivePerson: askers.active > 0 ? usd(window / askers.active) : null,
      },
      daily: w.list.map((day) => {
        const d = byDay.get(day);
        return { day, answers: usd(d?.answers), xode: usd(d?.xode), calls: usd(d?.calls) };
      }),
      byPart: [...byPart].map(([key, v]) => ({ key, label: partLabel(key), usd: usd(v) })).filter((p) => p.usd > 0)
        .sort((a, b) => b.usd - a.usd || a.label.localeCompare(b.label)),
      byModel: [...models].filter(([model, t]) => model && (t.calls > 0 || t.usd > 0))
        .map(([model, t]) => ({ model, usd: usd(t.usd), exact: log.some, calls: t.calls, tokensIn: t.tokensIn, tokensOut: t.tokensOut }))
        .sort((a, b) => b.usd - a.usd || b.calls - a.calls || a.model.localeCompare(b.model)),
      byTask: [...tasks].map(([key, t]) => ({ key, label: labels.get(key) || key, calls: t.calls, tokensIn: t.tokensIn, tokensOut: t.tokensOut, usd: usd(t.usd), exact: covers }))
        .sort((a, b) => b.usd - a.usd || b.calls - a.calls || a.label.localeCompare(b.label)),
      topPeople: await topPeopleOf(r, w, names),
      speech: await speechOf(r, w),
      paying: await payingOf(r),
      freeForAll: typeof r.map.plans?.freeForAll === "boolean" ? r.map.plans.freeForAll : null,
      notCounted: NOT_COUNTED,
    };
  });
}
