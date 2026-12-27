// App insights' Pipelines page: the app's map of itself (every pipeline as a
// short row of steps, and the models behind each step), with what each purpose
// did in the window laid over it, whether each model is still on the
// provider's list, and the purposes that ran and are on no step of the map.
import { catalogOf } from "./catalog.ts";
import { reading } from "./source.ts";
import { UNANSWERED_SQL, hasCallLog, modelsOn, num, onMap, spanOf, usd } from "./use.ts";
import type { ModelState, PipelinesPage } from "./types.ts";

type Use = PipelinesPage["use"][string];

export async function pipelinesPage(days: number): Promise<PipelinesPage> {
  const w = spanOf(days);
  return reading(async (r) => {
    // Keyed by what the app recorded, so no name on it may be taken for one of an object's own.
    const use = Object.create(null) as Record<string, Use>;

    // The call log knows how every try ended. A try that was skipped was never sent, so it is no call.
    if (hasCallLog(r)) {
      const rows = await r.q<{ purpose: string; calls: number; failed: number; usd: number; tin: number; tout: number }>(
        `select purpose, coalesce(sum(calls) filter (where outcome <> 'skipped'), 0) as calls,
                coalesce(sum(calls) filter (where ${UNANSWERED_SQL}), 0) as failed,
                sum(usd) as usd, sum(tokens_in) as tin, sum(tokens_out) as tout
         from public.insight_calls where day >= $1::date and purpose <> '' group by 1 order by 2 desc limit 2000`, [w.first]);
      for (const x of rows) use[x.purpose] = { calls: num(x.calls), failed: num(x.failed), usd: usd(x.usd), tokensIn: num(x.tin), tokensOut: num(x.tout) };
    }

    // Where it has nothing for a purpose, the token log still knows the calls that were answered: no failures, no dollars.
    if (r.has("token_uses") && ["purpose", "at_ms", "tokens_in", "tokens_out"].every((c) => r.col("token_uses", c))) {
      const rows = await r.q<{ purpose: string; calls: number; tin: number; tout: number }>(
        `select purpose, count(*) as calls, sum(tokens_in) as tin, sum(tokens_out) as tout
         from public.token_uses where at_ms >= $1::bigint and purpose <> '' group by 1 order by 2 desc limit 2000`, [w.fromMs]);
      for (const x of rows) use[x.purpose] ??= { calls: num(x.calls), failed: 0, usd: 0, tokensIn: num(x.tin), tokensOut: num(x.tout) };
    }

    const models = Object.create(null) as Record<string, ModelState>;
    for (const [id, c] of Object.entries(catalogOf(modelsOn(r.map)))) models[id] = { status: c.status, expiresOn: c.expiresOn };

    const known = onMap(r.map);
    const offMap = Object.entries(use).filter(([purpose, u]) => u.calls > 0 && !known(purpose))
      .map(([purpose, u]) => ({ purpose, calls: u.calls }))
      .sort((a, b) => b.calls - a.calls || a.purpose.localeCompare(b.purpose));

    return { map: r.map, live: r.mapLive, days: w.days, use, models, offMap };
  });
}
