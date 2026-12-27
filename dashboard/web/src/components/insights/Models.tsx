// Models: every model the app is set to use. Whether its provider still serves
// it (live, retiring on a date, or gone), and how its calls ended: answered,
// refused, timed out, fallen back from. Trouble is listed first.
import { Fragment, useMemo, useState } from "react";
import { post } from "../../api";
import { useApp } from "../../store";
import { cls } from "../../util";
import { Alert as AlertIcon, Check, ChevronDown, Refresh } from "../../icons";
import { Button, Card, Segmented } from "../../ui";
import { PageHead } from "../settings/Settings";
import type { ModelRow, ModelsPage, Outcome } from "../../insights/types";
import type { Connected } from "./Insights";
import { LoadState } from "./Overview";
import { StatusPill } from "./Pipelines";
import { Mark, Stat, Strip } from "./charts";
import { ago, dayText, daysUntil, modelParts, ms, n, pct, rate, short, usd } from "./format";
import { useLoad } from "./load";

type Days = "1" | "7" | "30" | "90";
type Show = "all" | "used" | "trouble";

const OUTCOME: Record<Outcome, string> = {
  ok: "Answered", failed: "Refused by the provider", timeout: "Timed out", empty: "Answered with nothing", gone: "Not served any more",
  invalid: "Answered in the wrong shape", stopped: "Stopped by the person", skipped: "Not asked: it was failing",
};
const DOOR: Record<string, string> = { brain: "The brain", ask: "Ask", writer: "The writer", reader: "A reader", speech: "Speech", media: "Cinema" };
const STATUS: Record<string, string> = { "400": "bad request", "401": "key refused", "402": "out of credit", "403": "forbidden", "404": "not found", "408": "timed out", "429": "too many requests", "500": "provider error", "502": "provider error", "503": "provider busy", "529": "provider overloaded" };

/** Whether a model's calls are failing enough to say so: at least ten unanswered, and one in five. */
const failing = (m: ModelRow) => m.failed >= 10 && (m.failRate ?? 0) >= 0.2;
/** Not on the provider's list, and named only where the app picks from a list: the app leaves it out by itself and nothing fails. */
const leftOut = (m: ModelRow) => m.status === "gone" && m.usedBy.length > 0 && m.usedBy.every((u) => u.how === "pool");
const isGone = (m: ModelRow) => m.configured && m.status === "gone" && !leftOut(m);
const trouble = (m: ModelRow) => isGone(m) || (m.configured && m.status === "retiring") || failing(m);
const weight = (m: ModelRow) => (isGone(m) ? 4 : failing(m) ? 3 : m.configured && m.status === "retiring" ? 2 : m.configured && leftOut(m) ? -1 : 0);

export function Models({ src }: { src: Connected }) {
  const { toast } = useApp();
  const [days, setDays] = useState<Days>("7");
  const [show, setShow] = useState<Show>("all");
  const [open, setOpen] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const { data, error, loading, reload } = useLoad<ModelsPage>(`/api/insights/models?days=${days}`);
  const rows = useMemo(() => {
    const all = [...(data?.models ?? [])].sort((a, b) => weight(b) - weight(a) || b.calls - a.calls || Number(b.configured) - Number(a.configured) || a.id.localeCompare(b.id));
    return show === "trouble" ? all.filter(trouble) : show === "used" ? all.filter((m) => m.calls > 0) : all;
  }, [data, show]);
  const check = async () => {
    setChecking(true);
    try {
      const r = await post<{ error: string | null }>("/api/insights/catalog/refresh");
      toast(r.error ? { text: `The provider's list could not be read: ${r.error}`, tone: "error" } : { text: "Checked against the provider's list.", tone: "ok" });
      reload();
    } catch (e) { toast({ text: (e as Error).message, tone: "error" }); }
    finally { setChecking(false); }
  };
  const d = data;
  const on = d?.models.filter((m) => m.configured) ?? [];
  const gone = on.filter(isGone);
  const out = on.filter(leftOut);
  const outBySlot = new Map<string, ModelRow[]>();
  for (const m of out) for (const u of m.usedBy) outBySlot.set(u.label, [...(outBySlot.get(u.label) ?? []), m]);
  const retiring = on.filter((m) => m.status === "retiring");
  const bad = d?.models.filter(failing) ?? [];
  const calls = d?.models.reduce((a, m) => a + m.calls, 0) ?? 0;
  const failed = d?.models.reduce((a, m) => a + m.failed, 0) ?? 0;
  const span = days === "1" ? "the last day" : `the last ${days} days`;

  return (
    <>
      <PageHead title="Models" sub={`Every model ${src.name} is set to use: whether its provider still serves it, and how its calls ended.`}
        actions={<>
          <Segmented size="sm" value={days} onChange={setDays} options={[{ value: "1", label: "1 day" }, { value: "7", label: "7 days" }, { value: "30", label: "30 days" }, { value: "90", label: "90 days" }]} />
          <Button size="sm" icon={<Refresh size={14} />} busy={checking} onClick={check} data-tip="Read the provider's list of models again">Check now</Button>
        </>} />
      <LoadState loading={loading} error={error} has={!!d} />
      {d && (
        <div className={cls("ins-block", loading && "ins-stale")}>
          {!d.callLog && <div className="notice notice-warn"><AlertIcon size={16} /><span>The app is not keeping its call log yet, so only answered calls are known here and failures are not. It starts once the app's server runs a version with App insights and its database has the table for it.</span></div>}
          {d.callLog && d.since && <p className="ins-foot">The call log starts on {dayText(d.since, true)}: failures before that day were not counted.</p>}
          {d.catalog.error && <div className="notice notice-warn"><AlertIcon size={16} /><span>The provider's list could not be read ({d.catalog.error}). What is shown is from {d.catalog.checkedAt ? ago(d.catalog.checkedAt) : "before"}.</span></div>}
          <div className="ins-stats">
            <Stat label="Gone" value={n(gone.length)} tone={gone.length ? "bad" : undefined} note={gone.length ? "Set to be used, and not served any more" : "Every model set to be used is served"} />
            <Stat label="Retiring" value={n(retiring.length)} tone={retiring.length ? "warn" : undefined} note={retiring.length ? `Next: ${dayText([...retiring].sort((a, b) => (a.expiresOn ?? "").localeCompare(b.expiresOn ?? ""))[0]!.expiresOn ?? "")}` : "None has a date to go"} />
            <Stat label="Failing" value={n(bad.length)} tone={bad.length ? "warn" : undefined} note="One call in five or more not answered" />
            <Stat label={`Calls, ${days === "1" ? "1 day" : `${days} days`}`} value={short(calls)} note={d.callLog ? `${n(failed)} not answered (${pct(failed, calls)})` : "Answered calls only"} />
          </div>

          {(gone.length > 0 || retiring.length > 0 || bad.length > 0 || out.length > 0) && (
            <Card title="Needs a look" subtitle="Models that are gone, on their way out, or failing.">
              <ul className="ins-trouble">
                {[...gone, ...bad.filter((m) => !gone.includes(m)), ...retiring.filter((m) => !bad.includes(m))].map((m) => <TroubleRow key={m.id} m={m} span={span} />)}
                {[...outBySlot].map(([label, list]) => (
                  <li key={label} className="ins-trouble-row is-info">
                    <Mark kind="done" />
                    <div>
                      <b>{list.length} of the {label.toLowerCase()} {list.length === 1 ? "is" : "are"} not on the provider's list</b>
                      <p><span className="mono">{list.map((m) => m.id).join(", ")}</span>. The app picks from the ones that are there, so nothing fails. Take {list.length === 1 ? "it" : "them"} off its list, or check the {list.length === 1 ? "name" : "names"}.</p>
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <section className="ins-area">
          <div className="ins-toolbar">
            <h3 className="ins-h">All models</h3>
            <span className="bar-fill" />
            <Segmented size="sm" value={show} onChange={setShow} options={[{ value: "all", label: `All ${d.models.length}` }, { value: "used", label: "Called" }, { value: "trouble", label: "Trouble" }]} />
          </div>
          <div className="ins-table ins-models" role="table" aria-label="Models">
            <div className="ins-tr is-head" role="row">
              <span role="columnheader">Model</span><span role="columnheader">Status</span><span role="columnheader" className="is-num">Calls</span>
              <span role="columnheader" className="is-num">Not answered</span><span role="columnheader" className="is-num">As 2nd choice</span>
              <span role="columnheader" className="is-num">Time</span><span role="columnheader" className="is-num">Cost</span><span role="columnheader">Day by day</span>
            </div>
            {rows.length === 0 && <p className="ins-none">No model here.</p>}
            {rows.map((m) => {
              const p = modelParts(m.id);
              return (
                <Fragment key={m.id}>
                  <button type="button" role="row" className={cls("ins-tr", open === m.id && "is-open", !m.configured && "is-off")} aria-expanded={open === m.id} onClick={() => setOpen(open === m.id ? null : m.id)}>
                    <span role="cell" className="ins-model">
                      <b className="mono">{p.name}</b>
                      <small>{p.maker || m.via}{m.usedBy.length ? ` · ${m.usedBy[0]!.label}${m.usedBy.length > 1 ? ` and ${m.usedBy.length - 1} more` : ""}` : " · not on the map"}</small>
                    </span>
                    <span role="cell">{!m.configured ? <span className="ins-status is-quiet">Seen in calls</span> : leftOut(m) ? <span className="ins-status is-quiet">Not offered</span> : <StatusPill state={m} />}</span>
                    <span role="cell" className="is-num">{m.calls ? short(m.calls) : ""}</span>
                    <span role="cell" className={cls("is-num", failing(m) && "ins-bad")}>{m.failed ? <>{n(m.failed)} <small>{rate(m.failRate)}</small></> : m.calls && d.callLog ? <Check size={14} className="ins-good" /> : null}</span>
                    <span role="cell" className="is-num">{m.fallbacks ? n(m.fallbacks) : ""}</span>
                    <span role="cell" className="is-num">{ms(m.avgMs)}</span>
                    <span role="cell" className="is-num">{m.usd ? usd(m.usd) : ""}</span>
                    <span role="cell" className="ins-strip-cell">{m.calls > 0 && <Strip days={m.daily} label={`${m.id}, day by day`} />}<ChevronDown size={14} className="ins-chev" /></span>
                  </button>
                  {open === m.id && <ModelDetail m={m} />}
                </Fragment>
              );
            })}
          </div>
          </section>

          <Card title="Latest failures" subtitle="Each line is one day, one purpose and one way of failing.">
            {d.failures.length === 0 ? <p className="ins-none">{d.callLog ? `No call failed in ${span}.` : "Failures are not being counted yet."}</p> : (
              <div className="ins-table ins-fails" role="table" aria-label="Latest failures">
                <div className="ins-tr is-head" role="row"><span role="columnheader">Day</span><span role="columnheader">Model</span><span role="columnheader">For</span><span role="columnheader">What happened</span><span role="columnheader" className="is-num">Times</span><span role="columnheader" className="is-num">Last</span></div>
                {d.failures.slice(0, 40).map((f, i) => (
                  <div key={i} className="ins-tr" role="row">
                    <span role="cell">{dayText(f.day)}</span>
                    <span role="cell" className="mono ins-clip">{f.model}</span>
                    <span role="cell" className="ins-clip"><span className="mono">{f.purpose}</span> <small>{DOOR[f.door] ?? f.door}</small></span>
                    <span role="cell">{OUTCOME[f.outcome] ?? f.outcome}{f.status ? <small> · {f.status}{STATUS[String(f.status)] ? `, ${STATUS[String(f.status)]}` : ""}</small> : null}</span>
                    <span role="cell" className="is-num">{n(f.calls)}</span>
                    <span role="cell" className="is-num">{ago(f.lastMs)}</span>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card title="Other signs" subtitle="What the app already kept about model trouble, apart from the call log.">
            <div className="ins-facts">
              <div><span className="mini-label">Xode jobs that found no model</span><p><b>{n(d.other.jobsNoModel)}</b> in {span} ended because no model could be reached.</p></div>
              <div><span className="mini-label">Asks that found no model</span><p><b>{n(d.other.asksNoModel)}</b> in {span} ended with no model reachable.</p></div>
            </div>
            {d.other.cinema.length > 0 && (
              <>
                <span className="mini-label ins-gap">Cinema's own record of its picture and video models</span>
                <div className="ins-table ins-cinema" role="table" aria-label="Cinema's model record">
                  <div className="ins-tr is-head" role="row"><span role="columnheader">Model</span><span role="columnheader">For</span><span role="columnheader" className="is-num">Checked</span><span role="columnheader" className="is-num">Passed</span><span role="columnheader" className="is-num">Refused</span></div>
                  {d.other.cinema.map((c) => (
                    <div key={`${c.model}:${c.work}`} className="ins-tr" role="row">
                      <span role="cell" className="mono ins-clip">{c.model}</span><span role="cell">{c.work === "take" ? "Video takes" : c.work === "still" ? "Storyboard stills" : "Pictures"}</span>
                      <span role="cell" className="is-num">{n(c.checks)}</span><span role="cell" className="is-num">{n(c.passes)} <small>{pct(c.passes, c.checks)}</small></span><span role="cell" className="is-num">{n(c.refused)}</span>
                    </div>
                  ))}
                </div>
              </>
            )}
          </Card>
          <p className="ins-foot">The provider's list was last read {d.catalog.checkedAt ? ago(d.catalog.checkedAt) : "never"}. It is read once a day, and when you press Check now. Models served by OpenAI, Groq, Deepgram, Sarvam and Recall directly are not on it and read “Not checked”.</p>
        </div>
      )}
    </>
  );
}

function TroubleRow({ m, span }: { m: ModelRow; span: string }) {
  const first = m.usedBy.filter((u) => u.position === 0);
  const where = m.usedBy.map((u) => u.label).join(", ");
  const left = m.expiresOn ? daysUntil(m.expiresOn) : null;
  const top = Object.entries(m.statuses).sort((a, b) => b[1] - a[1])[0];
  return (
    <li className={cls("ins-trouble-row", m.status === "gone" || failing(m) ? "is-error" : "is-warn")}>
      <Mark kind={m.status === "gone" ? "failed" : failing(m) ? "needs" : "waiting"} />
      <div>
        <b className="mono">{m.id}</b>
        {m.status === "gone" && <p>Its provider does not serve it any more{m.goneSince ? ` (first seen missing ${ago(m.goneSince)})` : ""}. {first.length ? `It is the first choice for ${first.map((u) => u.label).join(", ")}, so every call there starts with a miss and falls to the next model.` : `It is a fallback in ${where}.`}</p>}
        {m.status === "retiring" && <p>Its provider takes it off on {m.expiresOn ? dayText(m.expiresOn, true) : "a date not given"}{left !== null ? ` (${left <= 0 ? "today" : `${left} days from now`})` : ""}. Used by {where}.</p>}
        {failing(m) && <p>{n(m.failed)} of {n(m.calls)} calls were not answered in {span} ({rate(m.failRate)}){top ? `, mostly ${top[0]}${STATUS[top[0]] ? ` (${STATUS[top[0]]})` : ""}` : ""}.{m.lastFailMs ? ` The last was ${ago(m.lastFailMs)}.` : ""}</p>}
      </div>
    </li>
  );
}

function ModelDetail({ m }: { m: ModelRow }) {
  const outcomes = (Object.entries(m.byOutcome) as [Outcome, number][]).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const statuses = Object.entries(m.statuses).sort((a, b) => b[1] - a[1]);
  return (
    <div className="ins-detail ins-model-detail" role="row">
      <div className="ins-facts">
        <div>
          <span className="mini-label">Where it is named</span>
          {m.usedBy.length === 0 ? <p>On no slot of the map. It was only seen in calls.</p> : (
            <ul className="ins-plain">{m.usedBy.map((u) => <li key={u.slot}>{u.label} <small>{u.position === 0 ? "first choice" : `choice ${u.position + 1}`}</small></li>)}</ul>
          )}
        </div>
        <div>
          <span className="mini-label">How its calls ended</span>
          {outcomes.length === 0 ? <p>No calls in this window.</p> : (
            <ul className="ins-plain">{outcomes.map(([k, v]) => <li key={k}>{OUTCOME[k]} <small>{n(v)}</small></li>)}</ul>
          )}
          {statuses.length > 0 && <p className="field-hint">The provider's answers: {statuses.map(([s, v]) => `${s}${STATUS[s] ? ` ${STATUS[s]}` : ""} × ${n(v)}`).join(", ")}.</p>}
        </div>
        <div>
          <span className="mini-label">Price and use</span>
          <ul className="ins-plain">
            <li>{m.priceIn !== null && m.priceOut !== null ? <>${m.priceIn} in, ${m.priceOut} out <small>a million tokens, list price</small></> : <>No list price known</>}</li>
            <li>{short(m.tokensIn)} tokens in, {short(m.tokensOut)} out</li>
            {m.name && <li>{m.name}</li>}
          </ul>
        </div>
      </div>
      {m.steps.length > 0 && (
        <>
          <span className="mini-label ins-gap">Steps that can reach it</span>
          <ul className="ins-chips">{m.steps.slice(0, 40).map((s) => <li key={s}>{s}</li>)}{m.steps.length > 40 && <li>and {m.steps.length - 40} more</li>}</ul>
        </>
      )}
    </div>
  );
}
