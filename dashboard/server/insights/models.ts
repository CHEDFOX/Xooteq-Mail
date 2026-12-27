// App insights' Models page: every model the app names (and any other it
// called), whether the provider still lists it, where the app uses it, and how
// its tries ended in the window: answered, failed and how, as a second choice,
// how long, what it cost. From the app's call log (insight_calls); before the
// app keeps one, only the answered calls are known, from its token log, and
// failures are not. Then the older signs of model trouble the app already kept.
import { catalogInfo, catalogOf } from "./catalog.ts";
import { reading, type Reader } from "./source.ts";
import { UNANSWERED_SQL, callLogOf, callTotals, modelsOn, num, slotsOf, spanOf, stepsOf, unanswered, usd, type Span } from "./use.ts";
import type { Door, FailureRow, ModelRow, ModelsPage, Outcome, Via } from "./types.ts";

/** The latest failures shown. */
const FAILURES = 100;

const fresh = (id: string, via: Via, configured: boolean): ModelRow => ({
  id, via, name: null, status: "unchecked", expiresOn: null, goneSince: null, priceIn: null, priceOut: null,
  configured, usedBy: [], steps: [],
  calls: 0, ok: 0, failed: 0, byOutcome: {}, statuses: {}, fallbacks: 0, failRate: null, lastFailMs: null, avgMs: null,
  usd: 0, tokensIn: 0, tokensOut: 0, daily: [],
});

/** Signs of model trouble the app kept before it had a call log. */
async function otherOf(r: Reader, w: Span): Promise<ModelsPage["other"]> {
  const from = "to_timestamp($1::bigint / 1000.0)";
  let jobsNoModel = 0, asksNoModel = 0;
  // A Xode job that gave up on its models ends with these words as its reason. Only the start is matched; the reason is not read out.
  if (r.has("code_jobs") && r.col("code_jobs", "reason") && r.col("code_jobs", "updated_at")) {
    jobsNoModel = num((await r.q<{ n: number }>(
      `select count(*) as n from public.code_jobs where updated_at >= ${from} and reason like 'No model could be reached%'`, [w.fromMs]))[0]?.n);
  }
  if (r.has("agent_runs") && r.col("agent_runs", "reason") && r.col("agent_runs", "started_at")) {
    asksNoModel = num((await r.q<{ n: number }>(
      `select count(*) as n from public.agent_runs where started_at >= ${from} and reason = 'model_unavailable'`, [w.fromMs]))[0]?.n);
  }
  let cinema: ModelsPage["other"]["cinema"] = [];
  if (r.has("cinema_model_record") && ["model", "work", "checks", "passes", "refused", "updated_at"].every((c) => r.col("cinema_model_record", c))) {
    const rows = await r.q<{ model: string; work: string; checks: number; passes: number; refused: number; updated_at: Date | null }>(
      `select model, work, checks, passes, refused, updated_at from public.cinema_model_record order by updated_at desc nulls last, model, work limit 300`);
    cinema = rows.map((x) => ({
      model: x.model, work: x.work, checks: num(x.checks), passes: num(x.passes), refused: num(x.refused),
      updatedAt: x.updated_at instanceof Date ? x.updated_at.toISOString() : null,
    }));
  }
  return { jobsNoModel, asksNoModel, cinema };
}

export async function modelsPage(days: number): Promise<ModelsPage> {
  const w = spanOf(days);
  return reading(async (r) => {
    const rows = new Map<string, ModelRow>();
    const refs = modelsOn(r.map);
    for (const m of refs) rows.set(m.id, fresh(m.id, m.via, true));

    // Where each is named, and the steps that can reach it through those slots.
    const slots = slotsOf(r.map);
    const steps = stepsOf(r.map);
    for (const s of slots) {
      s.models.forEach((m, position) => {
        const row = rows.get(m.id)!;
        if (!row.usedBy.some((u) => u.slot === s.id)) row.usedBy.push({ slot: s.id, label: s.label, position, how: s.how });
      });
    }
    for (const row of rows.values()) {
      const mine = new Set(row.usedBy.map((u) => u.slot));
      row.steps = [...new Set(steps.filter((x) => x.step.slots.some((id) => mine.has(id))).map((x) => x.path))];
    }
    /** A model the calls name and the map does not: OpenRouter's ids have a maker before a slash, the rest are OpenAI's own. */
    const rowOf = (id: string): ModelRow => {
      let row = rows.get(id);
      if (!row) { row = fresh(id, id.includes("/") ? "openrouter" : "openai", false); rows.set(id, row); }
      return row;
    };

    const log = await callLogOf(r, w.first);
    const dayOk = new Map<string, Map<string, { ok: number; failed: number }>>();
    const noteDay = (model: string, day: string, ok: number, failed: number) => {
      if (!dayOk.has(model)) dayOk.set(model, new Map());
      dayOk.get(model)!.set(day, { ok, failed });
    };
    let failures: FailureRow[] = [];

    if (log.some) {
      const ms = new Map<string, number>();
      for (const x of await callTotals(r, w.first)) {
        if (!x.model) continue;
        const row = rowOf(x.model);
        row.byOutcome[x.outcome] = (row.byOutcome[x.outcome] ?? 0) + x.calls;
        row.fallbacks += x.fallbacks;
        row.usd += x.usd;
        row.tokensIn += x.tokensIn;
        row.tokensOut += x.tokensOut;
        // A try that was skipped was never sent: it is no call, and took no time.
        if (x.outcome === "skipped") continue;
        row.calls += x.calls;
        ms.set(x.model, (ms.get(x.model) ?? 0) + x.msTotal);
        if (x.outcome === "ok") row.ok += x.calls;
        if (unanswered(x.outcome)) {
          row.failed += x.calls;
          if (x.status) row.statuses[String(x.status)] = (row.statuses[String(x.status)] ?? 0) + x.calls;
          if (x.lastMs > (row.lastFailMs ?? 0)) row.lastFailMs = x.lastMs;
        }
      }
      for (const row of rows.values()) {
        row.usd = usd(row.usd);
        row.failRate = row.calls > 0 ? Math.round((row.failed / row.calls) * 10_000) / 10_000 : null;
        const took = ms.get(row.id) ?? 0;
        row.avgMs = row.calls > 0 && took > 0 ? Math.round(took / row.calls) : null;
      }
      for (const x of await r.q<{ model: string; day: string; ok: number; failed: number }>(
        `select model, day, coalesce(sum(calls) filter (where outcome = 'ok'), 0) as ok,
                coalesce(sum(calls) filter (where ${UNANSWERED_SQL}), 0) as failed
         from public.insight_calls where day >= $1::date and model <> '' group by 1, 2 limit 20000`, [w.first])) noteDay(x.model, x.day, num(x.ok), num(x.failed));
      failures = (await r.q<{ day: string; door: Door; purpose: string; model: string; outcome: Outcome; status: number; calls: number; last_ms: number }>(
        `select day, door, purpose, model, outcome, status, calls, last_ms
         from public.insight_calls where day >= $1::date and outcome not in ('ok', 'stopped')
         order by last_ms desc, day desc, calls desc, model, purpose limit ${FAILURES}`, [w.first]))
        .map((x) => ({ day: x.day, door: x.door, purpose: x.purpose, model: x.model, outcome: x.outcome, status: num(x.status), calls: num(x.calls), lastMs: num(x.last_ms) }));
    } else if (r.has("token_uses") && ["model", "at_ms", "tokens_in", "tokens_out"].every((c) => r.col("token_uses", c))) {
      // No call log: the token log has a row for each call that was answered, and nothing for one that was not.
      for (const x of await r.q<{ model: string; day: string; calls: number; tin: number; tout: number }>(
        `select model, (to_timestamp(at_ms / 1000.0) at time zone 'utc')::date as day, count(*) as calls, sum(tokens_in) as tin, sum(tokens_out) as tout
         from public.token_uses where at_ms >= $1::bigint and model <> '' group by 1, 2 limit 20000`, [w.fromMs])) {
        const row = rowOf(x.model);
        row.calls += num(x.calls);
        row.ok += num(x.calls);
        row.byOutcome.ok = row.ok;
        row.tokensIn += num(x.tin);
        row.tokensOut += num(x.tout);
        noteDay(x.model, x.day, num(x.calls), 0);
      }
    }

    // What the provider's list said of each, by its own naming of it.
    const listed = catalogOf([...refs, ...[...rows.values()].filter((x) => !x.configured).map((x) => x.id)]);
    for (const row of rows.values()) {
      const c = listed[row.id];
      if (c) Object.assign(row, { name: c.name, status: c.status, expiresOn: c.expiresOn, goneSince: c.goneSince, priceIn: c.priceIn, priceOut: c.priceOut });
      const mine = dayOk.get(row.id);
      // Day by day only for a model that was called: most of the map's models never are, and ninety empty days each is a heavy answer.
      row.daily = mine ? w.list.map((day) => ({ day, ok: mine.get(day)?.ok ?? 0, failed: mine.get(day)?.failed ?? 0 })) : [];
    }

    // Trouble first: gone, then about to go, then by how much failed, then by how much it is used.
    const rank = (x: ModelRow) => (x.status === "gone" ? 0 : x.status === "retiring" ? 1 : 2);
    const models = [...rows.values()].sort((a, b) => rank(a) - rank(b) || b.failed - a.failed || b.calls - a.calls || a.id.localeCompare(b.id));

    return {
      days: w.days,
      callLog: log.some,
      since: log.some && log.firstDay !== null && log.firstDay > w.first ? log.firstDay : null,
      models, failures,
      catalog: catalogInfo(),
      other: await otherOf(r, w),
    };
  });
}
