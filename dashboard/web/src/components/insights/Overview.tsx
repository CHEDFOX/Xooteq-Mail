// Overview: the app at a glance. What needs a look first, then the people, what
// they asked and what it cost, day by day, and which parts of the app are used.
import { useState } from "react";
import { href, onNav } from "../../router";
import { cls } from "../../util";
import { Alert as AlertIcon, Check, ChevronRight } from "../../icons";
import { Card, Segmented } from "../../ui";
import { PageHead } from "../settings/Settings";
import type { Alert, Overview as OverviewData } from "../../insights/types";
import type { Connected } from "./Insights";
import { DayBars, Mark, Shares, Stat, partColor, type MarkKind } from "./charts";
import { ago, n, pct, plural, usd } from "./format";
import { useLoad } from "./load";

export type Days = "7" | "30" | "90";
export const DAYS: { value: Days; label: string }[] = [{ value: "7", label: "7 days" }, { value: "30", label: "30 days" }, { value: "90", label: "90 days" }];

/** An alert's mark, by what it is: gone is an X, failing needs a look, retiring is on its way out, the rest is only said. */
const MARK: Record<Alert["kind"], MarkKind> = { gone: "failed", failing: "needs", retiring: "waiting", quiet: "done", setup: "done" };

export function Alerts({ alerts }: { alerts: Alert[] }) {
  if (!alerts.length) return null;
  return (
    <ul className="ins-alerts">
      {alerts.map((a, i) => {
        const to = a.view ? { page: "app" as const, view: a.view } : null;
        const body = (
          <>
            <Mark kind={a.level === "info" ? "done" : MARK[a.kind]} />
            <span><b>{a.title}</b><span>{a.detail}</span></span>
            {to && <ChevronRight size={16} />}
          </>
        );
        return <li key={i} className={`ins-alert is-${a.level}`}>{to ? <a href={href(to)} onClick={onNav(to)}>{body}</a> : <div>{body}</div>}</li>;
      })}
    </ul>
  );
}

export function LoadState({ loading, error, has }: { loading: boolean; error: string; has: boolean }) {
  if (error) return <div className="notice notice-warn" role="alert"><AlertIcon size={16} /><span>{error}</span></div>;
  if (loading && !has) return <Waiting />;
  return null;
}

/** The shape of a page while its numbers are on their way. */
export function Waiting() {
  return <div className="ins-wait" aria-label="Loading" role="status"><div><i /><i /><i /><i /></div><i /><i /></div>;
}

export function Overview({ src }: { src: Connected }) {
  const [days, setDays] = useState<Days>("30");
  const { data, error, loading } = useLoad<OverviewData>(`/api/insights/overview?days=${days}`);
  const d = data;
  return (
    <>
      <PageHead title="Overview" sub={`How ${src.name} is doing: who is using it, what they ask, what it costs, and anything that needs a look.`}
        actions={<Segmented size="sm" value={days} onChange={setDays} options={DAYS} />} />
      <LoadState loading={loading} error={error} has={!!d} />
      {d && (
        <div className={cls("ins-block", loading && "ins-stale")}>
          {d.alerts.length > 0
            ? <Alerts alerts={d.alerts} />
            : <div className="ins-allclear"><Check size={16} />Every model on the map is being served, and nothing is failing.</div>}
          <div className="ins-stats">
            <Stat label="People" value={n(d.people.total)} note={`${plural(d.people.new30, "new one")} in 30 days`} />
            <Stat label="Active, last 7 days" value={n(d.people.active7)} note={`${pct(d.people.active7, d.people.total)} of everyone · ${n(d.people.active1)} in the last day`} />
            <Stat label={`Asks, ${days} days`} value={n(d.asks.window)} note={`${n(d.asks.today)} today`} />
            <Stat label={`Cost, ${days} days`} value={usd(d.cost.window)} note={`${usd(d.cost.today)} today · ${usd(d.cost.month)} this month`} />
            <Stat label="On a paid plan" value={n(d.people.paying)} note={`${pct(d.people.paying, d.people.total)} of everyone`} />
          </div>
          <div className="ins-two">
            <Card title="People active each day" subtitle="Anyone who asked or wrote something that day.">
              <DayBars label="People active each day" days={d.daily.map((x) => ({ day: x.day, values: [x.active] }))} series={[{ label: "Active", tone: 1 }]} format={n} />
            </Card>
            <Card title="Asks each day" subtitle="Everything asked of Talk, a bot or the keyboard.">
              <DayBars label="Asks each day" days={d.daily.map((x) => ({ day: x.day, values: [x.asks] }))} series={[{ label: "Asks", tone: 1 }]} format={n} />
            </Card>
            <Card title="Cost each day" subtitle="What the providers charged, as the app's meter counted it.">
              <DayBars label="Cost each day" days={d.daily.map((x) => ({ day: x.day, values: [x.usd] }))} series={[{ label: "Cost", tone: 1 }]} format={usd} />
            </Card>
            <Card title="New people each day" subtitle={`${n(d.people.onboarded)} of ${n(d.people.total)} finished onboarding.`}>
              <DayBars label="New people each day" days={d.daily.map((x) => ({ day: x.day, values: [x.joined] }))} series={[{ label: "Joined", tone: 1 }]} format={n} />
            </Card>
          </div>
          <Card title="Where it is used" subtitle={`Each part of the app in the last ${days} days: how much was asked of it, by how many people, and what it cost.`}>
            <Shares format={n} rows={d.parts.map((p) => ({ key: p.key, label: p.label, value: p.asks, color: partColor(p.key), note: `${plural(p.people, "person", "people")} · ${usd(p.usd)}` }))} empty="Nothing was asked in these days." />
          </Card>
          <p className="ins-foot">
            {d.server.mapLive ? <>The app's server last wrote its map {ago(d.server.mapAtMs)}{d.server.version ? ` (version ${d.server.version})` : ""}.</> : <>Pipelines and models are the copy this dashboard ships with, until the app's server writes its own.</>}
            {" "}Days are UTC days.
          </p>
        </div>
      )}
    </>
  );
}
