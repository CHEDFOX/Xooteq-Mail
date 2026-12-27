// Pipelines: every pipeline of the app as a short row of steps, and the models
// behind each step. A step shows the model it asks first; opening it shows the
// whole ladder behind it, whether each model is still served, and how much the
// step was used.
import { useMemo, useState } from "react";
import { cls } from "../../util";
import { Alert as AlertIcon, ChevronRight, Search } from "../../icons";
import { Mark } from "./charts";
import { Card, Pill, Segmented } from "../../ui";
import { PageHead } from "../settings/Settings";
import type { ModelState, Pipeline, PipelinesPage, Slot, Step, StepKind } from "../../insights/types";
import type { Connected } from "./Insights";
import { DAYS, LoadState, type Days } from "./Overview";
import { dayText, daysUntil, modelParts, n, short, usd } from "./format";
import { useLoad } from "./load";

const KIND: Record<StepKind, string> = {
  rules: "No model", text: "Text", vision: "Sees", speech_in: "Hears", speech_out: "Speaks", realtime: "Live voice",
  image: "Makes pictures", video: "Makes video", audio: "Makes sound", moderation: "Safety check", embedding: "Index",
};
const VIA: Record<string, string> = { openrouter: "OpenRouter", openai: "OpenAI", groq: "Groq", deepgram: "Deepgram", sarvam: "Sarvam", recall: "Recall", local: "Our own machine" };
const HOW: Record<Slot["how"], string> = { ladder: "Tried in this order; the first that answers wins.", pool: "One of these is picked for each call.", together: "All of these hear the same thing at once." };

type Use = { calls: number; failed: number; usd: number; tokensIn: number; tokensOut: number };

/** The recorded purposes a step's calls are filed under: a purpose ending ".*" takes everything under it. */
function keysOf(step: Step, use: PipelinesPage["use"]): string[] {
  const out = new Set<string>();
  for (const p of step.purposes) {
    const want = p.toLowerCase();
    for (const k of Object.keys(use)) {
      const key = k.toLowerCase();
      if (want.endsWith(".*") ? key === want.slice(0, -2) || key.startsWith(want.slice(0, -1)) : key === want) out.add(k);
    }
  }
  return [...out];
}

/** What a step's purposes did in the window. */
function useOf(step: Step, use: PipelinesPage["use"]): Use {
  const out: Use = { calls: 0, failed: 0, usd: 0, tokensIn: 0, tokensOut: 0 };
  for (const k of keysOf(step, use)) {
    const u = use[k]!;
    out.calls += u.calls; out.failed += u.failed; out.usd += u.usd; out.tokensIn += u.tokensIn; out.tokensOut += u.tokensOut;
  }
  return out;
}

/** How many steps of the whole map each recorded purpose belongs to: calls filed under one purpose by several steps cannot be told apart. */
function sharedBy(data: PipelinesPage): Map<string, number> {
  const out = new Map<string, number>();
  for (const a of data.map.areas) for (const p of a.pipelines) for (const s of p.steps) for (const k of keysOf(s, data.use)) out.set(k, (out.get(k) ?? 0) + 1);
  return out;
}

/** The worst state among the models a step asks first. */
function firstState(slots: Slot[], models: Record<string, ModelState>): "gone" | "retiring" | null {
  let worst: "gone" | "retiring" | null = null;
  for (const s of slots) {
    // A pool is picked from: one of its models missing is not trouble for the step.
    if (s.how === "pool") continue;
    const st = s.models[0] ? models[s.models[0].id]?.status : undefined;
    if (st === "gone") return "gone";
    if (st === "retiring") worst = "retiring";
  }
  return worst;
}

/** Whether a model is still served, said by a mark and a word: a ring for live, a dashed ring for on its way out, an X for gone. */
export function StatusPill({ state }: { state: ModelState | undefined }) {
  if (!state || state.status === "unchecked") return <span className="ins-status is-quiet">Not checked</span>;
  if (state.status === "gone") return <span className="ins-status"><Mark kind="failed" />Gone</span>;
  if (state.status === "retiring") return <span className="ins-status"><Mark kind="waiting" />Retires {state.expiresOn ? dayText(state.expiresOn) : "soon"}</span>;
  return <span className="ins-status"><Mark kind="done" />Live</span>;
}

export function Pipelines({ src }: { src: Connected }) {
  const [days, setDays] = useState<Days>("30");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const { data, error, loading } = useLoad<PipelinesPage>(`/api/insights/pipelines?days=${days}`);
  const slots = useMemo(() => new Map((data?.map.slots ?? []).map((s) => [s.id, s])), [data]);
  const shared = useMemo(() => (data ? sharedBy(data) : new Map<string, number>()), [data]);
  const query = q.trim().toLowerCase();
  const areas = useMemo(() => (data?.map.areas ?? []).map((a) => ({
    ...a,
    pipelines: a.pipelines.filter((p) => !query || `${a.name} ${p.name} ${p.what} ${p.steps.map((s) => `${s.name} ${s.slots.map((id) => slots.get(id)?.models.map((m) => m.id).join(" ")).join(" ")}`).join(" ")}`.toLowerCase().includes(query)),
  })).filter((a) => a.pipelines.length), [data, query, slots]);
  const counts = useMemo(() => {
    const m = data?.map;
    if (!m) return null;
    const ids = new Set<string>();
    for (const s of m.slots) for (const x of s.models) ids.add(x.id);
    return { pipelines: m.areas.reduce((a, x) => a + x.pipelines.length, 0), steps: m.areas.reduce((a, x) => a + x.pipelines.reduce((b, p) => b + p.steps.length, 0), 0), models: ids.size };
  }, [data]);

  return (
    <>
      <PageHead title="Pipelines" sub={counts ? `${n(counts.pipelines)} pipelines, ${n(counts.steps)} steps, ${n(counts.models)} models. Each row is one thing ${src.name} does, start to finish; under each step is the model it asks first.` : "Every pipeline of the app as a row of steps, with the models behind each step."}
        actions={<Segmented size="sm" value={days} onChange={setDays} options={DAYS} />} />
      <LoadState loading={loading} error={error} has={!!data} />
      {data && (
        <div className={cls("ins-block", loading && "ins-stale")}>
          {!data.live && <div className="notice notice-warn"><AlertIcon size={16} /><span>This is the map as the code ships it. Once the app's server runs a version with App insights, it writes its own here, with the models it is really set to use.</span></div>}
          <div className="ins-toolbar">
            <label className="ins-search"><Search size={15} /><input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a pipeline, a step or a model" aria-label="Find a pipeline, a step or a model" /></label>
            <nav className="ins-jump" aria-label="Parts of the app">
              {areas.map((a) => <a key={a.id} href={`#area-${a.id}`} onClick={(e) => { e.preventDefault(); document.getElementById(`area-${a.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" }); }}>{a.name}</a>)}
            </nav>
          </div>
          {areas.length === 0 && <p className="ins-none">Nothing matches “{q}”.</p>}
          {areas.map((a) => (
            <section key={a.id} id={`area-${a.id}`} className="ins-area">
              <header><h3>{a.name}</h3><p>{a.what}</p></header>
              {a.pipelines.map((p) => (
                <PipelineRow key={p.id} id={`${a.id}/${p.id}`} p={p} slots={slots} data={data} shared={shared} open={open} setOpen={setOpen} days={days} />
              ))}
            </section>
          ))}
          {data.offMap.length > 0 && (
            <Card title="Calls on no step" subtitle="These purposes made model calls in the window and are not on any step above. The map needs a step for each.">
              <ul className="ins-chips">{data.offMap.map((o) => <li key={o.purpose}><span className="mono">{o.purpose}</span> {n(o.calls)} calls</li>)}</ul>
            </Card>
          )}
        </div>
      )}
    </>
  );
}

function PipelineRow({ id, p, slots, data, shared, open, setOpen, days }: {
  id: string; p: Pipeline; slots: Map<string, Slot>; data: PipelinesPage; shared: Map<string, number>; open: string | null; setOpen: (k: string | null) => void; days: Days;
}) {
  const openStep = open?.startsWith(`${id}#`) ? p.steps.find((s) => `${id}#${s.id}` === open) : undefined;
  return (
    <article className="ins-pipe">
      <header><h4>{p.name}</h4><p>{p.what}</p></header>
      <ol className="ins-flow">
        {p.steps.map((s, i) => {
          const key = `${id}#${s.id}`;
          const mine = s.slots.map((x) => slots.get(x)).filter((x): x is Slot => !!x);
          // A count is shown on the step only when its calls are its own.
          const own = keysOf(s, data.use).every((k) => (shared.get(k) ?? 0) <= 1);
          const u = own ? useOf(s, data.use) : { calls: 0, failed: 0, usd: 0, tokensIn: 0, tokensOut: 0 };
          const bad = firstState(mine, data.models);
          const firsts = [...new Set(mine.map((x) => x.models[0]?.id).filter((x): x is string => !!x))];
          return (
            <li key={s.id} className={cls("ins-step", s.kind === "rules" && "is-rules", s.optional && "is-optional", open === key && "is-open", bad && `is-${bad}`)}>
              {i > 0 && <ChevronRight size={14} className="ins-arrow" />}
              <button type="button" aria-expanded={open === key} onClick={() => setOpen(open === key ? null : key)}>
                <span className="ins-step-kind">{bad && <Mark kind={bad === "gone" ? "failed" : "waiting"} />}{KIND[s.kind]}{s.optional ? " · sometimes" : ""}</span>
                <b>{s.name}</b>
                {firsts.length > 0 ? (
                  <span className="ins-step-models">
                    {firsts.slice(0, 2).map((m) => <span key={m} className="mono">{modelParts(m).name}</span>)}
                    {firsts.length > 2 && <span className="ins-more">+{firsts.length - 2} by how hard it is</span>}
                  </span>
                ) : <span className="ins-step-models"><span className="ins-more">rules only</span></span>}
                {u.calls > 0 && <span className="ins-step-use">{short(u.calls)} calls{u.failed > 0 && <em> · {short(u.failed)} not answered</em>}</span>}
              </button>
            </li>
          );
        })}
      </ol>
      {openStep && <StepDetail step={openStep} slots={slots} data={data} days={days} others={Math.max(0, ...keysOf(openStep, data.use).map((k) => (shared.get(k) ?? 1) - 1))} />}
    </article>
  );
}

function StepDetail({ step, slots, data, days, others }: { step: Step; slots: Map<string, Slot>; data: PipelinesPage; days: Days; others: number }) {
  const u = useOf(step, data.use);
  const mine = step.slots.map((x) => slots.get(x)).filter((x): x is Slot => !!x);
  return (
    <div className="ins-detail">
      <p className="ins-detail-what">{step.what}{step.when ? ` Only ${step.when.replace(/^[A-Z]/, (c) => c.toLowerCase())}.` : ""}</p>
      {mine.length === 0 && <p className="ins-none">No model takes part in this step.</p>}
      {mine.length > 1 && <p className="field-hint">Which of these it uses depends on how hard the ask is.</p>}
      <div className="ins-slots">
        {mine.map((s) => (
          <div key={s.id} className="ins-slot">
            <div className="ins-slot-head">
              <b>{s.label}</b>
              {s.from === "setting" && <Pill tone="info">Set on the server</Pill>}
              {s.from === "shipped" && <Pill>As its worker ships</Pill>}
              {s.setting && <span className="mono ins-setting">{s.setting}</span>}
            </div>
            <ol className={cls("ins-ladder", `is-${s.how}`)}>
              {s.models.map((m, i) => {
                const st = data.models[m.id];
                const left = st?.status === "retiring" && st.expiresOn ? daysUntil(st.expiresOn) : null;
                return (
                  <li key={m.id}>
                    <span className="ins-rung">{s.how === "ladder" ? i + 1 : "·"}</span>
                    <span className="mono">{m.id}</span>
                    <span className="ins-via">{VIA[m.via] ?? m.via}</span>
                    <StatusPill state={st} />
                    {left !== null && <span className="ins-more">{left <= 0 ? "today" : `in ${left} days`}</span>}
                  </li>
                );
              })}
            </ol>
            <p className="field-hint">{HOW[s.how]}</p>
          </div>
        ))}
      </div>
      {step.purposes.length > 0 && (
        <p className="ins-detail-use">
          {u.calls > 0
            ? <>In the last {days} days: <b>{n(u.calls)}</b> calls{u.failed > 0 ? <>, <b className="ins-bad">{n(u.failed)}</b> not answered</> : ""}{u.usd > 0 ? <>, {usd(u.usd)}</> : ""}{u.tokensIn + u.tokensOut > 0 ? <>, {short(u.tokensIn)} tokens in and {short(u.tokensOut)} out</> : ""}.</>
            : <>No calls in the last {days} days.</>}
          {u.calls > 0 && others > 0 && <> That is this step together with {others === 1 ? "one other step" : `${others} other steps`} recorded the same way: they cannot be told apart.</>}
          {" "}<span className="ins-more">Recorded as {step.purposes.map((p) => <span key={p} className="mono">{p}</span>).reduce<React.ReactNode[]>((a, x, i) => (i ? [...a, ", ", x] : [x]), [])}.</span>
        </p>
      )}
    </div>
  );
}
