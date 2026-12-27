// One person: who they are, what they asked the app and what it answered (by
// day: today, yesterday, this week, then by month), everything the app keeps
// about them as counts, how much they use it and what that costs, and their
// plan and devices. Opening this page is written down (Connection, Who looked).
import { useCallback, useEffect, useMemo, useState } from "react";
import { get } from "../../api";
import { onNav } from "../../router";
import { cls, dayGroup } from "../../util";
import { Alert as AlertIcon, ChevronLeft, Copy, Lock, Search } from "../../icons";
import { Avatar, Button, Card, Pill, Spinner } from "../../ui";
import type { Holding, Interaction, PersonPage, Timeline } from "../../insights/types";
import type { Connected } from "./Insights";
import { LoadState } from "./Overview";
import { PlanPill, reachOf, whoOf } from "./People";
import { DayBars, Shares, Stat, partColor } from "./charts";
import { ago, dateText, n, plural, short, timeText, usd } from "./format";
import { useLoad } from "./load";

type Tab = "asked" | "keeps" | "use" | "account";
const TABS: { id: Tab; label: string }[] = [{ id: "asked", label: "What they asked" }, { id: "keeps", label: "What the app keeps" }, { id: "use", label: "Use and cost" }, { id: "account", label: "Account and devices" }];
const PROVIDER: Record<string, string> = { email: "Email", phone: "Phone", google: "Google", apple: "Apple", github: "GitHub", anonymous: "Guest" };
const DEVICE: Record<string, string> = { phone: "Phone", computer: "Computer", terminal: "Terminal" };

export function Person({ id, src }: { id: string; src: Connected }) {
  const { data, error, loading } = useLoad<PersonPage>(`/api/insights/people/${encodeURIComponent(id)}`);
  const [tab, setTab] = useState<Tab>("asked");
  const back = <div className="ins-backbar"><a href="/app/people" onClick={onNav("/app/people")}><ChevronLeft size={24} />People</a></div>;
  if (!data) return <>{back}<LoadState loading={loading} error={error} has={false} /></>;
  const p = data.person;
  const who = whoOf(p);
  return (
    <>
      {back}
      <header className="ins-person">
        <Avatar name={who} email={p.email ?? p.phone ?? p.id} size={56} />
        <div>
          <h2>{who}{p.username && p.name && <small>@{p.username}</small>}</h2>
          <p>
            {reachOf(p) && <span>{reachOf(p)}</span>}
            {p.provider && <Pill>{PROVIDER[p.provider] ?? p.provider}</Pill>}
            <PlanPill plan={data.plan.label} paying={data.plan.paying} />
            {p.onboarded === false && <Pill tone="warn">Not onboarded</Pill>}
            {p.deleteAt && <Pill tone="error" dot>Account to be deleted {dateText(p.deleteAt)}</Pill>}
          </p>
        </div>
        <button className="ins-id" data-tip="Copy their id" onClick={() => navigator.clipboard?.writeText(p.id)}><span className="mono">{p.id}</span><Copy size={13} /></button>
      </header>
      <div className="ins-stats">
        <Stat label="Asks, 30 days" value={n(data.usage.asks30)} note={`${n(data.usage.asksAll)} ever${data.usage.firstAskAt ? ` · first ${dateText(data.usage.firstAskAt)}` : ""}`} />
        <Stat label="Cost, 30 days" value={usd(data.usage.usd30)} note={`${usd(data.usage.usdMonth)} this month · ${usd(data.usage.usdAll)} ever`} />
        <Stat label="Joined" value={dateText(p.createdAt) || "Not known"} note={p.onboardedAt ? `Onboarded ${dateText(p.onboardedAt)}` : p.onboarded ? "Onboarded" : "Did not finish onboarding"} />
        <Stat label="Last active" value={p.lastActiveAt ? ago(p.lastActiveAt) : "Never"} note={p.lastActiveAt ? `${dateText(p.lastActiveAt)}, ${timeText(p.lastActiveAt)}` : undefined} />
      </div>
      <div className="tabs" role="tablist">
        {TABS.map((t) => <button key={t.id} role="tab" aria-selected={tab === t.id} className={cls("tab", tab === t.id && "is-active")} onClick={() => setTab(t.id)}>{t.label}</button>)}
      </div>
      {tab === "asked" && <Asked id={id} data={data} src={src} />}
      {tab === "keeps" && <Keeps holdings={data.holdings} name={src.name} />}
      {tab === "use" && <Use data={data} />}
      {tab === "account" && <AccountTab data={data} />}
    </>
  );
}

// ---- what they asked ---------------------------------------------------------------------------

function Asked({ id, data, src }: { id: string; data: PersonPage; src: Connected }) {
  const [surface, setSurface] = useState("");
  const [q, setQ] = useState("");
  const [items, setItems] = useState<Interaction[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(async (before: string | null) => {
    setBusy(true); setError("");
    try {
      const params = new URLSearchParams({ ...(surface ? { surface } : {}), ...(q ? { q } : {}), ...(before ? { before } : {}) });
      const t = await get<Timeline>(`/api/insights/people/${encodeURIComponent(id)}/timeline?${params}`);
      setItems((had) => (before && had ? [...had, ...t.items] : t.items));
      setNext(t.next);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }, [id, surface, q]);
  useEffect(() => { setItems(null); load(null); }, [load]);

  // By time: today, yesterday, this week, earlier this month, then month by month.
  const groups = useMemo(() => {
    const out: { name: string; items: Interaction[] }[] = [];
    for (const it of items ?? []) {
      const g = dayGroup(it.at);
      if (out.at(-1)?.name === g) out.at(-1)!.items.push(it);
      else out.push({ name: g, items: [it] });
    }
    return out;
  }, [items]);
  const hidden = data.surfaces.filter((s) => s.hidden && s.count > 0);
  const total = data.surfaces.filter((s) => !s.hidden).reduce((a, s) => a + s.count, 0);

  return (
    <>
      <div className="ins-toolbar">
        <div className="ins-filters" role="group" aria-label="Narrow to">
          <button className={cls("ins-filter", surface === "" && "is-on")} aria-pressed={surface === ""} onClick={() => setSurface("")}>Everything <small>{n(total)}</small></button>
          {data.surfaces.filter((s) => s.count > 0).map((s) => s.hidden ? (
            <span key={s.id} className="ins-filter is-locked" data-tip="The app tells people only they can see this">{<Lock size={12} />}{s.label} <small>{n(s.count)}</small></span>
          ) : (
            <button key={s.id} className={cls("ins-filter", surface === s.id && "is-on")} aria-pressed={surface === s.id} onClick={() => setSurface(s.id)}>{s.label} <small>{n(s.count)}</small></button>
          ))}
        </div>
        <span className="bar-fill" />
        <form className="ins-search" role="search" onSubmit={(e) => { e.preventDefault(); setQ(String(new FormData(e.currentTarget).get("q") ?? "").trim()); }}>
          <Search size={15} />
          <input className="input" name="q" defaultValue={q} placeholder="Find words" aria-label="Find words in what they asked" />
        </form>
      </div>
      {hidden.length > 0 && (
        <p className="ins-private-note"><Lock size={13} />{hidden.map((h) => `${n(h.count)} from ${h.label === "Keyboard" ? "the keyboard" : h.label.toLowerCase()}`).join(" and ")} {hidden.reduce((a, h) => a + h.count, 0) === 1 ? "is" : "are"} counted and not shown: {src.name} tells people only they can see {hidden.reduce((a, h) => a + h.count, 0) === 1 ? "it" : "them"}.</p>
      )}
      {error && <div className="notice notice-warn" role="alert"><AlertIcon size={16} /><span>{error}</span></div>}
      {!items ? <div className="center-pad"><Spinner /></div> : items.length === 0 ? (
        <p className="ins-none">{q ? `Nothing they asked has “${q}” in it.` : surface ? "Nothing of this kind." : "They have not asked anything that is shown here."}</p>
      ) : (
        <div className="ins-timeline">
          {groups.map((g) => (
            <section key={g.name} aria-label={g.name}>
              <h3 className="ins-when"><span>{g.name}</span><small>{plural(g.items.length, "ask")}</small></h3>
              {g.items.map((it) => <Item key={it.id} it={it} />)}
            </section>
          ))}
          {next && <div className="ins-more-row"><Button busy={busy} onClick={() => load(next)}>Show earlier</Button></div>}
        </div>
      )}
    </>
  );
}

/** The colour of the bot an ask went to: Talk's for Talk, a built-in bot's own, the one grey of the bots people make. */
function whereColor(it: Interaction): string | undefined {
  const l = it.label.toLowerCase();
  if (it.surface === "talk") return "var(--bot-talk)";
  if (it.surface.startsWith("xode") || l.startsWith("xode")) return "var(--bot-code)";
  if (it.surface === "cinema" || l.startsWith("kutt")) return "var(--bot-cinema)";
  if (it.surface === "keyboard") return "var(--bot-keybot)";
  if (it.surface === "meeting") return "var(--bot-meet)";
  if (it.surface === "bot") {
    const built = ({ nudj: "plan", nomaz: "travel", chamen: "oracle", babbl: "lingo", sribbu: "mail", keylessbord: "keybot", kutt: "cinema", xode: "code" } as Record<string, string>)[l];
    return built ? `var(--bot-${built})` : "var(--bot-bots)";
  }
  return undefined;
}

const LONG = 700;
/** A conversation named after its own first words says nothing the ask does not. */
const sameStart = (title: string, query: string | null) => !!query && query.toLowerCase().startsWith(title.replace(/[….]+$/, "").trim().toLowerCase());

function Words({ text, who, cut }: { text: string; who: "them" | "app"; cut: boolean }) {
  const [all, setAll] = useState(false);
  const long = text.length > LONG;
  return (
    <div className={cls("ins-words", `is-${who}`)}>
      <p>{long && !all ? `${text.slice(0, LONG).trimEnd()}…` : text}{cut && (all || !long) && <em> (cut here: it runs longer)</em>}</p>
      {long && <button className="ins-all" onClick={() => setAll(!all)}>{all ? "Show less" : "Show all of it"}</button>}
    </div>
  );
}

function Item({ it }: { it: Interaction }) {
  return (
    <article className="ins-item">
      <header>
        <time dateTime={it.at} title={new Date(it.at).toLocaleString()}>{dateText(it.at)}, {timeText(it.at)}</time>
        <span className="ins-item-where"><i style={{ background: whereColor(it) }} />{it.label}</span>
        {it.sessionTitle && !sameStart(it.sessionTitle, it.query) && <span className="ins-item-session">{it.sessionTitle}</span>}
        <span className="bar-fill" />
        {it.state && <Pill tone={/fail|error|refus/i.test(it.state) ? "error" : /done|ok|complete|sent/i.test(it.state) ? "ok" : "neutral"}>{it.state.replace(/_/g, " ")}</Pill>}
        {it.usd !== null && it.usd > 0 && <span className="ins-item-cost">{usd(it.usd)}</span>}
      </header>
      {it.query !== null && <Words who="them" text={it.query} cut={it.cut} />}
      {it.response !== null
        ? <><span className="ins-by">{it.query === null ? `${it.by ?? it.label} wrote first` : it.by ? `${it.by} answered` : "Answer"}</span><Words who="app" text={it.response} cut={it.cut} /></>
        : it.query !== null && <span className="ins-by is-none">No answer was kept.</span>}
    </article>
  );
}

// ---- what the app keeps ------------------------------------------------------------------------

const VIS: Record<Holding["visibility"], { label: string; tone: "ok" | "warn" | "neutral" }> = {
  shown: { label: "Open to the team", tone: "ok" }, private: { label: "Private to them", tone: "warn" }, never: { label: "Counted only", tone: "neutral" },
};

function Keeps({ holdings, name }: { holdings: Holding[]; name: string }) {
  const groups = useMemo(() => {
    const out = new Map<string, Holding[]>();
    for (const h of holdings) out.set(h.group, [...(out.get(h.group) ?? []), h]);
    return [...out.entries()];
  }, [holdings]);
  if (!holdings.length) return <p className="ins-none">{name} keeps nothing about this person beyond their account.</p>;
  return (
    <>
      <p className="ins-foot">Everything {name} keeps about this person, as counts. Only what is marked open to the team has its words on these pages.</p>
      <div className="ins-keeps">
        {groups.map(([group, list]) => (
          <Card key={group} title={group}>
            <ul className="ins-holdings">
              {list.map((h) => (
                <li key={h.key}>
                  <b>{n(h.count)}</b>
                  <span>{h.label}{h.lastAt && <small>latest {ago(h.lastAt)}</small>}</span>
                  <Pill tone={VIS[h.visibility].tone}>{h.visibility !== "shown" && <Lock size={11} />}{VIS[h.visibility].label}</Pill>
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
    </>
  );
}

// ---- use and cost ------------------------------------------------------------------------------

function Use({ data }: { data: PersonPage }) {
  const u = data.usage;
  return (
    <>
      <div className="ins-two">
        <Card title="Asks each day" subtitle="The last 30 days.">
          <DayBars label="Asks each day" days={u.daily.map((x) => ({ day: x.day, values: [x.asks] }))} series={[{ label: "Asks", tone: 1 }]} format={n} />
        </Card>
        <Card title="Cost each day" subtitle="The last 30 days.">
          <DayBars label="Cost each day" days={u.daily.map((x) => ({ day: x.day, values: [x.usd] }))} series={[{ label: "Cost", tone: 1 }]} format={usd} />
        </Card>
      </div>
      <div className="ins-two">
        <Card title="Which parts they use" subtitle="Asks in the last 30 days, and what each part cost.">
          <Shares format={n} rows={u.byPart.map((p) => ({ key: p.key, label: p.label, value: p.asks, color: partColor(p.key) ?? "var(--bot-bots)", note: p.usd ? usd(p.usd) : undefined }))} empty="Nothing in the last 30 days." />
        </Card>
        <Card title="Models that answered them" subtitle={`${short(u.tokensIn30)} tokens in and ${short(u.tokensOut30)} out, in the last 30 days.`}>
          <Shares format={short} rows={u.byModel.map((m) => ({ key: m.model, label: <span className="mono">{m.model}</span>, value: m.tokensIn + m.tokensOut, note: `${n(m.calls)} calls` }))} empty="No model calls in the last 30 days." />
        </Card>
      </div>
    </>
  );
}

// ---- account and devices -----------------------------------------------------------------------

function AccountTab({ data }: { data: PersonPage }) {
  const p = data.person;
  const facts: [string, React.ReactNode][] = [
    ["Name", p.name ?? "Not given"], ["Username", p.username ? `@${p.username}` : "None"], ["Email", p.email ?? "None"], ["Phone", p.phone ?? "None"],
    ["Signs in with", p.provider ? PROVIDER[p.provider] ?? p.provider : "Not known"], ["Gender", p.gender ?? "Not given"], ["Language", p.language ?? "Not set"],
    ["Joined", dateText(p.createdAt) || "Not known"], ["Finished onboarding", p.onboardedAt ? dateText(p.onboardedAt) : p.onboarded ? "Yes" : "No"],
    ["Agreed to AI models reading their words", p.aiConsentAt ? dateText(p.aiConsentAt) : "No record"],
    ["Keyboard keeps their history", p.keepsHistory === null ? "Not known" : p.keepsHistory ? "Yes" : "No, they turned it off"],
    ["GitHub", p.github ?? "Not connected"],
    ...(p.deleteAt ? [["Account deletion", `Asked for; due ${dateText(p.deleteAt)}`] as [string, React.ReactNode]] : []),
  ];
  return (
    <div className="ins-two">
      <Card title="Account">
        <dl className="ins-dl">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      </Card>
      <div>
        <Card title="Plan" subtitle={data.plan.source === "store" ? "Bought in the App Store or Google Play." : data.plan.source === "razorpay" ? "Paid through Razorpay." : "Not paying."}>
          <dl className="ins-dl">
            <div><dt>Plan</dt><dd><PlanPill plan={data.plan.label} paying={data.plan.paying} /></dd></div>
            {data.plan.product && <div><dt>Product</dt><dd className="mono">{data.plan.product}</dd></div>}
            {data.plan.status && <div><dt>State</dt><dd>{data.plan.status}</dd></div>}
            {data.plan.until && <div><dt>{data.plan.paying ? "Runs until" : "Ran until"}</dt><dd>{dateText(data.plan.until)}</dd></div>}
          </dl>
        </Card>
        <Card title="Devices" subtitle="Where they use the app.">
          {data.devices.length === 0 ? <p className="ins-none">No device on record.</p> : (
            <ul className="ins-plain ins-devices">
              {data.devices.map((d, i) => <li key={i}><b>{d.name || DEVICE[d.kind]}</b><small>{[DEVICE[d.kind], d.platform, d.version ? `version ${d.version}` : ""].filter(Boolean).join(" · ")}</small><span>{d.lastSeenAt ? ago(d.lastSeenAt) : ""}</span></li>)}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
