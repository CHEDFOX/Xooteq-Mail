// App insights: everything about the app (X0 Bot) for the team, read from the
// app's own database, and drawn in the app's own look. In a window: the app's
// sidebar (its mark, the pages) beside the page, narrowing to its icons as the
// window does. On a phone: the page, with the pages in a floating pill at the
// foot as the app has its tabs, and the rest behind the button at the top.
import { useCallback, useEffect, useRef, useState } from "react";
import { get, post } from "../../api";
import { go, href, onNav, type Route } from "../../router";
import { useApp } from "../../store";
import { cls } from "../../util";
import { Chart, Chip, Coin, Database, Flow, LogOut, Mail, Monitor, Moon, More, Shield, Sun, User, Users } from "../../icons";
import { Card, Empty, Menu } from "../../ui";
import { Account } from "../settings/Settings";
import type { InsightSource } from "../../insights/types";
import { Connect } from "./Connect";
import { Team } from "./Team";
import { Overview, Waiting } from "./Overview";
import { Pipelines } from "./Pipelines";
import { Models } from "./Models";
import { Costs } from "./Costs";
import { People } from "./People";
import { Person } from "./Person";
import { X0Mark } from "./charts";
import "./insights.css";

type AppRoute = Extract<Route, { page: "app" }>;
export type Connected = Extract<InsightSource, { connected: true }>;

type Place = { view: string; label: string; icon: (p: { size?: number; strokeWidth?: number }) => React.ReactNode };
const PAGES: Place[] = [
  { view: "overview", label: "Overview", icon: Chart },
  { view: "pipelines", label: "Pipelines", icon: Flow },
  { view: "models", label: "Models", icon: Chip },
  { view: "costs", label: "Costs", icon: Coin },
];
const PEOPLE: Place = { view: "people", label: "People", icon: Users };

export function Insights({ route }: { route: AppRoute }) {
  const { me, theme, setTheme, refreshMe } = useApp();
  const owner = me?.owner.role !== "team";
  const people = owner || !!me?.owner.canPeople;
  const [src, setSrc] = useState<InsightSource | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => {
    setError("");
    return get<InsightSource>("/api/insights/source").then((s) => { setSrc(s); if (!s.connected && s.note) setError(s.note); })
      .catch((e) => { setError((e as Error).message); setSrc({ connected: false }); });
  }, []);
  useEffect(() => { load(); }, [load]);

  // A page opens at its top, as a place in the app does.
  const scroller = useRef<HTMLDivElement>(null);
  const v = route.view;
  useEffect(() => { scroller.current?.scrollTo({ top: 0 }); }, [v, route.id]);

  const name = src?.connected ? src.name : "X0 Bot";
  const tabs = people ? [...PAGES, PEOPLE] : PAGES;
  const side = (p: Place, small = false) => {
    const r: Route = { page: "app", view: p.view };
    return (
      <a key={p.view} href={href(r)} onClick={onNav(r)} className={cls("ins-nav", small && "is-small", v === p.view && "is-active")} aria-current={v === p.view ? "page" : undefined} data-tip={p.label}>
        <p.icon size={20} /><span>{p.label}</span>
      </a>
    );
  };

  let page: React.ReactNode;
  if (!src) page = <Waiting />;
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

  const signOut = async () => { await post("/api/auth/logout"); await refreshMe(); go("/login", true); };

  return (
    <div className="ins">
      <aside className="ins-side" aria-label="App insights">
        <div className="ins-brand"><X0Mark size={28} /><b>{name}</b></div>
        {PAGES.map((p) => side(p))}
        {people && <div className="ins-rule" />}
        {people && side(PEOPLE, true)}
        <div className="ins-grow" />
        {owner && side({ view: "team", label: "Team", icon: Shield }, true)}
        {owner && side({ view: "connect", label: "Connection", icon: Database }, true)}
        {!owner && side({ view: "account", label: "Your account", icon: User }, true)}
      </aside>

      <header className="ins-top">
        <X0Mark size={28} />
        <b>{name}</b>
        <Menu align="end" trigger={(open) => <button className="icon-btn" onClick={open} aria-label="More"><More size={22} /></button>} items={[
          ...(owner ? [
            { label: "Team", icon: <Shield size={18} />, onSelect: () => go("/app/team") },
            { label: "Connection", icon: <Database size={18} />, onSelect: () => go("/app/connect") },
            { label: "Back to mail", icon: <Mail size={18} />, onSelect: () => go("/") },
          ] : [{ label: "Your account", icon: <User size={18} />, onSelect: () => go("/app/account") }]),
          "sep" as const,
          { label: "Light", icon: <Sun size={18} />, onSelect: () => setTheme("light"), hint: theme === "light" ? "✓" : undefined },
          { label: "Dark", icon: <Moon size={18} />, onSelect: () => setTheme("dark"), hint: theme === "dark" ? "✓" : undefined },
          { label: "As the device", icon: <Monitor size={18} />, onSelect: () => setTheme("system"), hint: theme === "system" ? "✓" : undefined },
          "sep" as const,
          { label: "Sign out", icon: <LogOut size={18} />, onSelect: signOut },
        ]} />
      </header>

      <div className="ins-page" ref={scroller}>
        <div className="ins-view" key={`${v}/${route.id ?? ""}`}>{page}</div>
      </div>

      <nav className="ins-tabbar" aria-label="Pages">
        <div>
          {tabs.map((p) => {
            const r: Route = { page: "app", view: p.view };
            return <a key={p.view} href={href(r)} onClick={onNav(r)} className={cls(v === p.view && "is-active")} aria-label={p.label} aria-current={v === p.view ? "page" : undefined}><p.icon size={26} strokeWidth={1.25} /></a>;
          })}
        </div>
      </nav>
    </div>
  );
}
