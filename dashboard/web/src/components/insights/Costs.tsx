// Costs: what the app costs us at its providers. The total by day (answers,
// Xode's jobs, phone calls), then where it goes: by part of the app, by model,
// by what the calls were for, and by person. And what these numbers leave out.
import { useState } from "react";
import { href, onNav } from "../../router";
import { useApp } from "../../store";
import { Info } from "../../icons";
import { Card, Pill, Segmented } from "../../ui";
import { PageHead } from "../settings/Settings";
import type { CostsPage } from "../../insights/types";
import type { Connected } from "./Insights";
import { DAYS, LoadState, type Days } from "./Overview";
import { cls } from "../../util";
import { DayBars, Shares, Stat, partColor, type Series } from "./charts";
import { inr, n, plural, short, usd } from "./format";
import { useLoad } from "./load";

const SERIES: Series[] = [{ label: "Answers", tone: 1 }, { label: "Xode jobs", tone: 2 }, { label: "Phone calls", tone: 3 }];

export function Costs({ src }: { src: Connected }) {
  const { me } = useApp();
  const people = me?.owner.role !== "team" || !!me?.owner.canPeople;
  const [days, setDays] = useState<Days>("30");
  const { data, error, loading } = useLoad<CostsPage>(`/api/insights/costs?days=${days}`);
  const d = data;
  const change = d && d.totals.lastMonth > 0 ? (d.totals.month - d.totals.lastMonth) / d.totals.lastMonth : null;
  const exactModels = !!d && d.byModel.length > 0 && d.byModel.every((m) => m.exact);
  return (
    <>
      <PageHead title="Costs" sub={`What ${src.name} costs us at its providers, as the app's own meter counted it.`}
        actions={<Segmented size="sm" value={days} onChange={setDays} options={DAYS} />} />
      <LoadState loading={loading} error={error} has={!!d} />
      {d && (
        <div className={cls("ins-block", loading && "ins-stale")}>
          <div className="ins-stats">
            <Stat label="Today" value={usd(d.totals.today)} note={inr(d.totals.today, d.usdInr)} />
            <Stat label="This month" value={usd(d.totals.month)} note={`${inr(d.totals.month, d.usdInr)} · last month ${usd(d.totals.lastMonth)}${change !== null && Math.abs(change) < 9.99 ? ` (${change >= 0 ? "+" : ""}${Math.round(change * 100)}%)` : ""}`} />
            <Stat label={`Last ${days} days`} value={usd(d.totals.window)} note={inr(d.totals.window, d.usdInr)} />
            <Stat label="For each active person" value={d.totals.perActivePerson === null ? "" : usd(d.totals.perActivePerson)} note={`Over the last ${days} days`} />
          </div>
          <Card title="Cost each day" subtitle="Answers are everything on the meter: Talk, the bots, the keyboard, cinema, meetings. Xode's jobs are counted on the day a job last moved.">
            <DayBars label="Cost each day, by kind" height={190} days={d.daily.map((x) => ({ day: x.day, values: [x.answers, x.xode, x.calls] }))} series={SERIES} format={usd} />
          </Card>
          <div className="ins-two">
            <Card title="By part of the app" subtitle="Which part spent it.">
              <Shares format={usd} rows={d.byPart.map((p) => ({ key: p.key, label: p.label, value: p.usd, color: partColor(p.key) }))} empty="Nothing was spent in these days." />
            </Card>
            <Card title="By model" subtitle={d.byModel.length === 0 ? "No model calls in these days." : exactModels ? "The provider's own charge for each model, from the call log." : "Tokens at the provider's list price: an estimate until the call log covers these days."}
              actions={d.byModel.length > 0 ? <Pill tone={exactModels ? "ok" : "warn"}>{exactModels ? "Exact" : "Estimate"}</Pill> : undefined}>
              <Shares format={usd} rows={d.byModel.slice(0, 12).map((m) => ({ key: m.model, label: <span className="mono">{m.model}</span>, value: m.usd, note: `${short(m.calls)} calls · ${short(m.tokensIn)} in, ${short(m.tokensOut)} out` }))} empty="No model calls in these days." />
              {exactModels && <p className="field-hint ins-gap">This can add up to more than the meter's total: it has every call, also those of parts the meter does not charge for.</p>}
            </Card>
          </div>
          <Card title="By what the calls were for" subtitle="The app files every model call under the part it was for.">
            {d.byTask.length === 0 ? <p className="ins-none">No model calls in these days.</p> : (
              <div className="ins-table ins-tasks" role="table" aria-label="Cost by what the calls were for">
                <div className="ins-tr is-head" role="row"><span role="columnheader">For</span><span role="columnheader" className="is-num">Calls</span><span role="columnheader" className="is-num">Tokens in</span><span role="columnheader" className="is-num">Tokens out</span><span role="columnheader" className="is-num">Cost</span></div>
                {d.byTask.map((t) => (
                  <div key={t.key} className="ins-tr" role="row">
                    <span role="cell">{t.label}</span><span role="cell" className="is-num">{n(t.calls)}</span><span role="cell" className="is-num">{short(t.tokensIn)}</span>
                    <span role="cell" className="is-num">{short(t.tokensOut)}</span><span role="cell" className="is-num">{usd(t.usd)}{!t.exact && <small> est.</small>}</span>
                  </div>
                ))}
              </div>
            )}
          </Card>
          <div className="ins-two">
            <Card title="Who costs most" subtitle={people ? `The ten people the app spent most on in the last ${days} days.` : `The ten people the app spent most on in the last ${days} days, without their names: the People pages are not open to your login.`}>
              <Shares format={usd} empty="Nobody cost anything in these days." rows={d.topPeople.map((p) => {
                const to = { page: "app" as const, view: "people", id: p.id };
                return { key: p.id, label: p.name || p.email || (people ? "No name" : <span className="mono">{p.id.slice(0, 8)}</span>), note: p.name ? p.email ?? undefined : undefined, value: p.usd, ...(people ? { href: href(to), onClick: onNav(to) } : {}) };
              })} />
            </Card>
            <Card title="Who pays" subtitle="People on a paid plan right now. The app keeps no amounts, so these are counts.">
              {d.freeForAll && <div className="ins-note"><Info size={15} /><span>The app is free for everyone right now: nobody is asked to pay.</span></div>}
              {d.paying.length === 0 ? <p className="ins-none">Nobody is on a paid plan.</p> : (
                <ul className="ins-plain ins-pay">{d.paying.map((p) => <li key={`${p.source}:${p.plan}`}><span className="mono">{p.plan}</span><small>{p.source === "store" ? "App Store or Google Play" : "Razorpay"}</small><b>{plural(p.people, "person", "people")}</b></li>)}</ul>
              )}
              <div className="ins-speech">
                <span className="mini-label">Speech heard</span>
                <p><b>{n(d.speech.minutes)}</b> minutes in {n(d.speech.requests)} requests, about {usd(d.speech.usdEstimate)} at list price. It is already inside “Answers” above.</p>
              </div>
            </Card>
          </div>
          <Card title="What these numbers leave out">
            <ul className="ins-left-out">{d.notCounted.map((s) => <li key={s}>{s}</li>)}</ul>
            <p className="field-hint">The meter counts in paise and these pages turn it back into dollars at {d.usdInr} rupees a dollar, the rate the app counts with.</p>
          </Card>
        </div>
      )}
    </>
  );
}
