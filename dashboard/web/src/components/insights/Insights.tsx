// App insights: everything about the app (X0 Bot) for the team, read from the
// app's own database. A side list on the left, the page on the right, like
// Settings: how it is doing, its pipelines and their models, each model's
// failures and retirements, what it costs, and the people who use it.
import { useCallback, useEffect, useState } from "react";
import { get } from "../../api";
import { href, onNav, type Route } from "../../router";
import { useApp } from "../../store";
import { cls } from "../../util";
import { Chart, ChevronLeft, Chip, Coin, Database, Flow, Shield, User, Users } from "../../icons";
import { Card, Empty, Spinner } from "../../ui";
import { Account } from "../settings/Settings";
import type { InsightSource } from "../../insights/types";
import { Connect } from "./Connect";
import { Team } from "./Team";
import { Overview } from "./Overview";
import { Pipelines } from "./Pipelines";
import { Models } from "./Models";
import { Costs } from "./Costs";
import { People } from "./People";
import { Person } from "./Person";
import "./insights.css";

type AppRoute = Extract<Route, { page: "app" }>;
export type Connected = Extract<InsightSource, { connected: true }>;

export function Insights({ route }: { route: AppRoute }) {
  const { me } = useApp();
  const owner = me?.owner.role !== "team";
  const people = owner || !!me?.owner.canPeople;
  const [src, setSrc] = useState<InsightSource | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => {
    setError("");
    return get<InsightSource>("/api/insights/source").then(setSrc).catch((e) => { setError((e as Error).message); setSrc({ connected: false }); });
  }, []);
  useEffect(() => { load(); }, [load]);

  const v = route.view;
  const name = src?.connected ? src.name : "The app";
  const link = (view: string, label: string, icon: React.ReactNode) => {
    const r: Route = { page: "app", view };
    return <a href={href(r)} onClick={onNav(r)} className={cls("set-nav-item", v === view && "is-active")} aria-current={v === view ? "page" : undefined}>{icon}<span>{label}</span></a>;
  };

  let page: React.ReactNode;
  if (!src) page = <div className="center-pad"><Spinner /></div>;
  else if (v === "account") page = <Account />;
  else if (v === "team" && owner) page = <Team />;
  else if (v === "connect" && owner) page = <Connect src={src} error={error} onChange={(s) => { setSrc(s); setError(""); }} />;
  else if (!src.connected) {
    page = owner ? <Connect src={src} error={error} onChange={(s) => { setSrc(s); setError(""); }} /> : (
      <Card><Empty icon={<Database size={22} />} title="Nothing to show yet">An owner of this dashboard has to connect the app's database first. Then its pipelines, models, costs and people appear here.</Empty></Card>
    );
  }
  else if (v === "pipelines") page = <Pipelines src={src} />;
  else if (v === "models") page = <Models src={src} />;
  else if (v === "costs") page = <Costs src={src} />;
  else if (v === "people" && !people) page = <Card><Empty icon={<Shield size={22} />} title="The People pages are not open to your login">An owner of this dashboard can open them for you under Team.</Empty></Card>;
  else if (v === "people" && route.id) page = <Person key={route.id} id={route.id} src={src} />;
  else if (v === "people") page = <People src={src} />;
  else page = <Overview src={src} />;

  return (
    <div className="settings ins">
      <aside className="set-nav" aria-label="App insights">
        {owner && <a className="set-back" href="/" onClick={onNav("/")}><ChevronLeft size={16} />Back to mail</a>}
        <h1 className="set-title">{name}</h1>
        <div className="set-group">The app</div>
        {link("overview", "Overview", <Chart size={16} />)}
        {link("pipelines", "Pipelines", <Flow size={16} />)}
        {link("models", "Models", <Chip size={16} />)}
        {link("costs", "Costs", <Coin size={16} />)}
        {people && <div className="set-group">Who uses it</div>}
        {people && link("people", "People", <Users size={16} />)}
        <div className="set-group">This dashboard</div>
        {owner && link("team", "Team", <Shield size={16} />)}
        {owner && link("connect", "Connection", <Database size={16} />)}
        {!owner && link("account", "Your account", <User size={16} />)}
      </aside>
      <div className="set-page ins-page">{page}</div>
    </div>
  );
}
