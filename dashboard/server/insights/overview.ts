// App insights' first page: how many people the app has and how many were
// active, what they asked and what it cost by day, the parts of the app by how
// much each was used, and what needs somebody's attention (a model the
// provider has dropped or is about to, a model that keeps failing, an app
// server that has gone quiet, tables this database lacks). Counts only.
import { catalogOf, type CatalogState } from "./catalog.ts";
import { reading, sourceOf, type Reader } from "./source.ts";
import {
  DAY_MS, askersOf, asksByDay, asksByPart, callTotals, costOf, costSum, dayOf, listOf, modelsOn, monthStart, num, partLabel, payingOf, reasonOf, slotsOf, spanOf, unanswered, usd,
  type CallTotal, type Span,
} from "./use.ts";
import type { Alert, Manifest, Overview, Slot } from "./types.ts";

/** A model is said to be failing when this many tries got no answer in the week, and they are this share of its tries. */
const FAILING_MIN = 10;
const FAILING_SHARE = 0.2;
/** The app's server writes its map every six hours while it runs: two misses and it has gone quiet. */
const QUIET_MS = 12 * 3_600_000;

// ---- people ---------------------------------------------------------------------------------

async function peopleOf(r: Reader, w: Span): Promise<{ total: number; new7: number; new30: number; onboarded: number; joined: Map<string, number> }> {
  const onboarded = r.has("profiles") && r.col("profiles", "onboarded") && r.col("profiles", "user_id");
  const x = (await r.q<{ total: number; new7: number; new30: number; onboarded: number }>(
    `select count(*) as total,
            count(*) filter (where u.created_at >= to_timestamp($1::bigint / 1000.0)) as new7,
            count(*) filter (where u.created_at >= to_timestamp($2::bigint / 1000.0)) as new30,
            ${onboarded ? "count(*) filter (where p.onboarded)" : "0"} as onboarded
     from auth.users u ${onboarded ? "left join public.profiles p on p.user_id = u.id" : ""}
     where u.deleted_at is null`, [w.at - 7 * DAY_MS, w.at - 30 * DAY_MS]))[0];
  const days = await r.q<{ day: string; n: number }>(
    `select (created_at at time zone 'utc')::date as day, count(*) as n
     from auth.users where deleted_at is null and created_at >= to_timestamp($1::bigint / 1000.0) group by 1`, [w.fromMs]);
  return {
    total: num(x?.total), new7: num(x?.new7), new30: num(x?.new30), onboarded: num(x?.onboarded),
    joined: new Map(days.map((d) => [d.day, num(d.n)])),
  };
}

// ---- what needs attention -------------------------------------------------------------------

const RANK: Record<Alert["level"], number> = { error: 0, warn: 1, info: 2 };

/** "28 January 2027" */
const inWords = (day: string): string =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** Where a model is named, and what happens there without it. */
function placesOf(slots: Slot[]): { named: string; without: string } {
  const alone = slots.filter((s) => s.models.length === 1).map((s) => s.label);
  const backed = slots.filter((s) => s.models.length > 1).map((s) => s.label);
  const named = slots.length ? `It is named in ${listOf(slots.map((s) => s.label))}.` : "";
  const without = !slots.length ? ""
    : !alone.length ? "Calls there fall to the next model in line."
    : !backed.length ? `Nothing is behind it${slots.length > 1 ? " in any of them" : ""}, so calls there fail until another model is set.`
    : `Nothing is behind it in ${listOf(alone)}, so calls there fail until another model is set. Elsewhere calls fall to the next model in line.`;
  return { named, without };
}

/** How a model's tries went over the week the alerts look at. */
function weekOf(rows: CallTotal[]): Map<string, { tries: number; lost: number; why: string }> {
  const out = new Map<string, { tries: number; lost: number; why: string; most: number }>();
  for (const x of rows) {
    if (x.outcome === "skipped") continue;
    const m = out.get(x.model) ?? { tries: 0, lost: 0, why: "", most: 0 };
    m.tries += x.calls;
    if (unanswered(x.outcome)) {
      m.lost += x.calls;
      if (x.calls > m.most) { m.most = x.calls; m.why = `${reasonOf(x.outcome, x.status)}, ${count(x.calls, "time")}`; }
    }
    out.set(x.model, m);
  }
  return out;
}

export function alertsOf(input: {
  map: Manifest; mapLive: boolean; catalog: Record<string, CatalogState>; week: CallTotal[]; missing: string[]; at: number;
}): Alert[] {
  const { map, at } = input;
  const slots = slotsOf(map);
  const slotsWith = (id: string) => slots.filter((s) => s.models.some((m) => m.id === id));
  const week = weekOf(input.week);
  const lostLine = (id: string) => {
    const k = week.get(id);
    return k && k.lost > 0 ? ` In the last 7 days ${k.lost} of its ${count(k.tries, "try", "tries")} got no answer.` : "";
  };
  const out: (Alert & { order: number })[] = [];
  // A pool is picked from: a model in one that its provider does not list is left out by the app itself, and nothing fails.
  // Those are said once for the pool, quietly, not once each as if something were broken.
  const pooled = new Map<string, string[]>();

  for (const [id, c] of Object.entries(input.catalog)) {
    const places = placesOf(slotsWith(id));
    const mine = slotsWith(id);
    if (c.status === "gone" && mine.length > 0 && mine.every((s) => s.how === "pool")) {
      for (const s of mine) pooled.set(s.id, [...(pooled.get(s.id) ?? []), id]);
      continue;
    }
    if (c.status === "gone") {
      const since = c.goneSince ? ` It was first found missing on ${inWords(dayOf(c.goneSince))}.` : "";
      out.push({
        level: "error", kind: "gone", model: id, view: "models",
        title: `${id} is no longer on the provider's list.`,
        detail: `${[places.named, places.without].filter(Boolean).join(" ")}${since}${lostLine(id)}`.trim(),
        // The ones with nothing behind them first.
        order: slotsWith(id).some((s) => s.models.length === 1) ? 0 : 1,
      });
    } else if (c.status === "retiring" && c.expiresOn) {
      const left = Math.round((Date.parse(`${c.expiresOn}T00:00:00Z`) - Date.parse(`${dayOf(at)}T00:00:00Z`)) / DAY_MS);
      const when = left > 1 ? `That is in ${left} days.` : left === 1 ? "That is tomorrow." : left === 0 ? "That is today."
        : `That was ${count(-left, "day")} ago, and it is still on the list for now.`;
      out.push({
        level: "warn", kind: "retiring", model: id, view: "models",
        title: `${id} ${left >= 0 ? "will be" : "was to be"} taken off the provider's list on ${inWords(c.expiresOn)}.`,
        detail: [when, places.named, places.named ? "Choose what replaces it before then." : ""].filter(Boolean).join(" "),
        order: 10_000 + left,
      });
    }
  }

  for (const [slotId, ids] of pooled) {
    const s = slots.find((x) => x.id === slotId)!;
    out.push({
      level: "info", kind: "gone", view: "models", order: 5_000_000,
      title: `${count(ids.length, "model")} of the ${s.models.length} in ${s.label} ${ids.length === 1 ? "is" : "are"} not on the provider's list.`,
      detail: `${ids.join(", ")}. The app picks from the ones that are there, so nothing fails. Take ${ids.length === 1 ? "it" : "them"} off its list, or check the ${ids.length === 1 ? "name" : "names"}.`,
    });
  }

  // A model that is gone has already said so above, with its failures.
  for (const [id, k] of week) {
    if (input.catalog[id]?.status === "gone") continue;
    if (k.lost < FAILING_MIN || k.lost < FAILING_SHARE * k.tries) continue;
    const places = placesOf(slotsWith(id));
    out.push({
      level: "warn", kind: "failing", model: id, view: "models",
      title: `${id} is failing: ${k.lost} of its ${count(k.tries, "try", "tries")} in the last 7 days got no answer.`,
      detail: [`Mostly ${k.why}.`, places.named].filter(Boolean).join(" "),
      order: 1_000_000 - k.lost,
    });
  }

  if (!input.mapLive) {
    out.push({
      level: "info", kind: "quiet", view: "pipelines", order: 0,
      title: "The pipelines shown are the copy this dashboard ships with.",
      detail: "X0 Bot's server has not published its own map into the database yet. Until it does, the models shown are the app's defaults, not what its server is set to right now.",
    });
  } else if (map.atMs > 0 && at - map.atMs > QUIET_MS) {
    const hours = Math.floor((at - map.atMs) / 3_600_000);
    const age = hours < 48 ? count(hours, "hour") : count(Math.floor(hours / 24), "day");
    out.push({
      level: "warn", kind: "quiet", view: "pipelines", order: 2_000_000,
      title: `X0 Bot's server last published its map ${age} ago.`,
      detail: `It writes the map every six hours while it runs, so the app's server may be down. What is shown is as it was on ${inWords(dayOf(map.atMs))}.`,
    });
  }

  if (input.missing.length) {
    out.push({
      level: "info", kind: "setup", view: "connect", order: 1,
      title: `X0 Bot's database is missing ${count(input.missing.length, "table")} this dashboard reads.`,
      detail: `Not there: ${listOf(input.missing, 12)}. Their numbers read as zero until the app's database has them.`,
    });
  }

  return out.sort((a, b) => RANK[a.level] - RANK[b.level] || a.order - b.order || (a.model ?? "").localeCompare(b.model ?? ""))
    .map(({ order: _order, ...a }) => a);
}

// ---- the page -------------------------------------------------------------------------------

export async function overview(days: number): Promise<Overview> {
  const at = Date.now();
  const w = spanOf(days, at);
  const source = await sourceOf();
  const missing = source.connected ? source.missing : [];
  return reading(async (r) => {
    const month = monthStart(at);
    const people = await peopleOf(r, w);
    const askers = await askersOf(r, w);
    const askedByDay = await asksByDay(r, w);
    const askedByPart = await asksByPart(r, w);
    const cost = await costOf(r, Math.min(w.fromMs, month));
    const paying = await payingOf(r);
    const week = await callTotals(r, spanOf(7, at).first);

    const inWindow = cost.filter((x) => x.day >= w.first && x.day <= w.today);
    const usdByDay = new Map<string, number>();
    const usdByPart = new Map<string, number>();
    for (const x of inWindow) {
      usdByDay.set(x.day, (usdByDay.get(x.day) ?? 0) + x.usd);
      usdByPart.set(x.part, (usdByPart.get(x.part) ?? 0) + x.usd);
    }
    const parts = [...new Set([...askedByPart.keys(), ...usdByPart.keys()])]
      .map((key) => ({ key, label: partLabel(key), asks: askedByPart.get(key)?.asks ?? 0, people: askedByPart.get(key)?.people ?? 0, usd: usd(usdByPart.get(key)) }))
      .filter((p) => p.asks > 0 || p.usd > 0)
      .sort((a, b) => b.asks - a.asks || b.usd - a.usd || a.label.localeCompare(b.label));

    return {
      at,
      people: {
        total: people.total, new7: people.new7, new30: people.new30,
        active1: askers.active1, active7: askers.active7, active30: askers.active30,
        onboarded: people.onboarded,
        paying: paying.reduce((n, p) => n + p.people, 0),
      },
      daily: w.list.map((day) => ({
        day, joined: people.joined.get(day) ?? 0, active: askedByDay.get(day)?.active ?? 0, asks: askedByDay.get(day)?.asks ?? 0, usd: usd(usdByDay.get(day)),
      })),
      cost: {
        today: costSum(cost, (x) => x.day === w.today),
        month: costSum(cost, (x) => x.day >= dayOf(month) && x.day <= w.today),
        window: costSum(inWindow, () => true),
      },
      asks: { today: askedByDay.get(w.today)?.asks ?? 0, window: askers.asks },
      alerts: alertsOf({ map: r.map, mapLive: r.mapLive, catalog: catalogOf(modelsOn(r.map)), week, missing, at }),
      parts,
      server: { mapLive: r.mapLive, mapAtMs: r.map.atMs > 0 ? r.map.atMs : null, version: r.map.version || null },
    };
  });
}
