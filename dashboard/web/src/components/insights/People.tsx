// People: everyone who uses the app, in one table. Find someone, narrow to who
// is active, new, paying or gone quiet, sort by what matters, and open a
// person to see what the app keeps about them and what they asked it.
import { useState } from "react";
import { href, onNav } from "../../router";
import { cls } from "../../util";
import { Search, Users } from "../../icons";
import { Avatar, Button, Card, Empty, Pill, Segmented } from "../../ui";
import { PageHead } from "../settings/Settings";
import type { PeopleFilter, PeoplePage, PeopleSort, PersonRow } from "../../insights/types";
import type { Connected } from "./Insights";
import { LoadState } from "./Overview";
import { Stat } from "./charts";
import { ago, dateText, n, pct, usd } from "./format";
import { useLoad } from "./load";

const PROVIDER: Record<string, string> = { email: "Email", phone: "Phone", google: "Google", apple: "Apple", github: "GitHub", anonymous: "Guest" };
const phoneText = (p: string) => (/^\d{8,15}$/.test(p) ? `+${p}` : p);
export const whoOf = (p: Pick<PersonRow, "name" | "username" | "email" | "phone">) => p.name || (p.username ? `@${p.username}` : null) || p.email || (p.phone ? phoneText(p.phone) : null) || "No name";
export const reachOf = (p: Pick<PersonRow, "email" | "phone">) => p.email || (p.phone ? phoneText(p.phone) : "");

/** The plan as a chip: filled when they pay, an outline when they do not. */
export function PlanPill({ plan, paying }: { plan: string; paying: boolean }) {
  return <span className={cls("pill", paying && "is-filled")}>{plan}</span>;
}

export function People({ src }: { src: Connected }) {
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<PeopleSort>("active");
  const [filter, setFilter] = useState<PeopleFilter>("all");
  const [page, setPage] = useState(1);
  const params = new URLSearchParams({ sort, filter, page: String(page), ...(q ? { q } : {}) });
  const { data, error, loading } = useLoad<PeoplePage>(`/api/insights/people?${params}`);
  const d = data;
  return (
    <>
      <PageHead title="People" sub={`Everyone who uses ${src.name}. Open a person to see what the app keeps about them and what they asked it.`} />
      {d && (
        <div className="ins-stats">
          <Stat label="People" value={n(d.counts.total)} />
          <Stat label="Joined, last 30 days" value={n(d.counts.new30)} />
          <Stat label="Seen, last 7 days" value={n(d.counts.active7)} note={`${pct(d.counts.active7, d.counts.total)} of everyone: signed in, opened it or asked`} />
          <Stat label="On a paid plan" value={n(d.counts.paying)} />
        </div>
      )}
      <div className="ins-toolbar">
        <form className="ins-search" role="search" onSubmit={(e) => { e.preventDefault(); setQ(String(new FormData(e.currentTarget).get("q") ?? "").trim()); setPage(1); }}>
          <Search size={15} />
          <input className="input" name="q" defaultValue={q} placeholder="Name, username, email or phone" aria-label="Find a person" />
          {q && <Button size="sm" variant="ghost" onClick={(e) => { (e.currentTarget.form?.elements.namedItem("q") as HTMLInputElement).value = ""; setQ(""); setPage(1); }}>Clear</Button>}
        </form>
        <span className="bar-fill" />
        <Segmented size="sm" value={filter} onChange={(v) => { setFilter(v); setPage(1); }} options={[
          { value: "all", label: "Everyone" }, { value: "active7", label: "Seen this week" }, { value: "new30", label: "New" },
          { value: "paying", label: "Paying" }, { value: "quiet", label: "Gone quiet", title: "Nothing in 30 days" },
        ]} />
        <select className="input select" value={sort} onChange={(e) => { setSort(e.target.value as PeopleSort); setPage(1); }} aria-label="Sort by">
          <option value="active">Last active</option><option value="joined">Newest</option><option value="asks">Asks most</option>
          <option value="cost">Costs most</option><option value="name">Name</option>
        </select>
      </div>
      <LoadState loading={loading} error={error} has={!!d} />
      {d && (d.people.length === 0 ? (
        <Card><Empty icon={<Users size={22} />} title={q ? "Nobody matches" : "Nobody here"}>{q ? `No name, username, email or phone has “${q}” in it.` : "No one fits this filter."}</Empty></Card>
      ) : (
        <>
          <div className={cls("ins-table ins-people", loading && "ins-stale")} role="table" aria-label="People">
            <div className="ins-tr is-head" role="row">
              <span role="columnheader">Person</span><span role="columnheader">Signs in with</span><span role="columnheader">Plan</span>
              <span role="columnheader" className="is-num">Asks, 30 days</span><span role="columnheader" className="is-num">Cost, 30 days</span>
              <span role="columnheader">Joined</span><span role="columnheader" className="is-num">Last active</span>
            </div>
            {d.people.map((p) => {
              const to = { page: "app" as const, view: "people", id: p.id };
              const who = whoOf(p);
              return (
                <a key={p.id} role="row" className="ins-tr" href={href(to)} onClick={onNav(to)}>
                  <span role="cell" className="ins-who"><Avatar name={who} email={p.email ?? p.phone ?? p.id} size={36} /><span><b className={p.name ? undefined : "is-none"}>{who}</b>{p.username && p.name && <small>@{p.username}</small>}</span></span>
                  <span role="cell" className="ins-reach"><span className="ins-clip">{reachOf(p)}</span>{p.provider && <Pill>{PROVIDER[p.provider] ?? p.provider}</Pill>}</span>
                  <span role="cell"><PlanPill plan={p.plan} paying={p.paying} /></span>
                  <span role="cell" className="is-num">{p.asks30 ? n(p.asks30) : ""}</span>
                  <span role="cell" className="is-num">{p.usd30 ? usd(p.usd30) : ""}</span>
                  <span role="cell" className="ins-dim">{dateText(p.createdAt)}</span>
                  <span role="cell" className="is-num ins-dim">{p.lastActiveAt ? ago(p.lastActiveAt) : "never"}</span>
                </a>
              );
            })}
          </div>
          <div className="send-pages">
            <Button size="sm" disabled={d.page <= 1} onClick={() => setPage(d.page - 1)}>Earlier</Button>
            <span>Page {d.page} of {d.totalPages} · {n(d.total)} {d.total === 1 ? "person" : "people"}</span>
            <Button size="sm" disabled={d.page >= d.totalPages} onClick={() => setPage(d.page + 1)}>Later</Button>
          </div>
        </>
      ))}
    </>
  );
}
