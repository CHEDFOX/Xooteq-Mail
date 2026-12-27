// Connection: which database App insights reads (the app's own Postgres, read
// only), what of people's words stays out of the dashboard, and the record of
// who opened whose pages. Owners only.
import { useEffect, useState } from "react";
import { del, get, put } from "../../api";
import { useApp } from "../../store";
import { Alert, Check, Lock } from "../../icons";
import { Button, Card, Field, Input, Pill, Toggle } from "../../ui";
import { PageHead } from "../settings/Settings";
import type { InsightSource, PrivateSurface, SavedConnection, ViewRow } from "../../insights/types";
import { ago, dateText, timeText } from "./format";
import { useLoad } from "./load";

const PRIVATE: { key: PrivateSurface; title: string; what: string }[] = [
  { key: "keyboard", title: "Keyboard writing", what: "What a person dictated or typed with the keyboard, and what it wrote for them. The app's history screen tells them: “Only you can see it.”" },
  { key: "requests", title: "Requests through connected apps", what: "What a person asked X0 to do in their connected apps, and Ask's short memory of recent asks. The privacy policy tells them: “Only you can see them.”" },
];

const NEVER = ["Messages between people in Spaces", "Notes and meeting transcripts", "The Book and what bots remember", "Calendar and plan items", "The text of files", "Health and birth details", "Anything from connected apps", "Phone numbers, tokens and keys"];

export function Connect({ src, error, onChange }: { src: InsightSource; error: string; onChange: (s: InsightSource) => void }) {
  const { toast } = useApp();
  const [editing, setEditing] = useState(false);
  if (!src.connected || editing) {
    return <Form saved={src.connected ? src : null} error={error} onCancel={src.connected ? () => setEditing(false) : undefined}
      onDone={(s) => { setEditing(false); onChange(s); toast({ text: "Connected.", tone: "ok" }); }} />;
  }
  const setShow = async (key: PrivateSurface, on: boolean) => {
    if (on && !confirm(`Show ${key === "keyboard" ? "keyboard writing" : "requests through connected apps"} to everyone who can open the People pages?\n\nThe app tells people only they can see this. Change what it tells them before you switch this on.`)) return;
    try { onChange(await put<InsightSource>("/api/insights/source", { show: { [key]: on } })); }
    catch (e) { toast({ text: (e as Error).message, tone: "error" }); }
  };
  const disconnect = async () => {
    if (!confirm(`Disconnect ${src.name}'s database? Nothing in the database changes; this dashboard forgets the connection.`)) return;
    try { await del("/api/insights/source"); onChange({ connected: false }); toast({ text: "Disconnected." }); }
    catch (e) { toast({ text: (e as Error).message, tone: "error" }); }
  };
  return (
    <>
      <PageHead title="Connection" sub={`Everything here is read from ${src.name}'s own database. This dashboard only reads: every query runs in a read-only transaction.`}
        actions={<><Button size="sm" variant="ghost" onClick={() => setEditing(true)}>Change</Button><Button size="sm" variant="ghost" onClick={disconnect}>Disconnect</Button></>} />
      <Card title="The database" subtitle={src.shared
        ? <>The same connection as {src.shared}'s Users tab, <span className="mono">{src.hint}</span>. Change it there and it changes here.</>
        : <>Connected {ago(src.updatedAt)} as <span className="mono">{src.hint}</span>.</>}>
        <div className="ins-facts">
          <div>
            <span className="mini-label">The app's map of itself</span>
            {src.map.live
              ? <p><Pill tone="ok" dot>From the app's server</Pill> Written {ago(src.map.atMs)}{src.map.version ? `, version ${src.map.version}` : ""}. Pipelines and models show what that server is set to use right now.</p>
              : <p><Pill tone="warn" dot>The copy this dashboard ships with</Pill> The app's server has not written its own yet. It does once it runs a version with App insights and its database has the tables for it. Until then the pipelines and models are the defaults in the code.</p>}
          </div>
          <div>
            <span className="mini-label">Tables</span>
            {src.missing.length === 0
              ? <p><Pill tone="ok" dot>All there</Pill> Every table these pages read is in the database.</p>
              : <p><Pill tone="warn" dot>{src.missing.length} missing</Pill> Not in this database yet, so their numbers read as zero: <span className="mono">{src.missing.join(", ")}</span>.</p>}
          </div>
        </div>
      </Card>

      <Card title="Private writing" subtitle="The People pages show what a person asked the app and what it answered. Two kinds of what people write, the app itself tells them nobody else can see. Each has its switch here: off, it is counted and its words are not shown.">
        <div className="ins-private">
          {PRIVATE.map((p) => (
            <label key={p.key} className="toggle-row">
              <Toggle checked={src.show[p.key]} onChange={(on) => setShow(p.key, on)} label={`Show ${p.title}`} />
              <span><b>{p.title}</b><span className="field-hint">{p.what} {src.show[p.key] ? "Its words are shown on the People pages." : "Counted, and its words are not shown."}</span></span>
            </label>
          ))}
        </div>
        <div className="ins-never">
          <span className="mini-label"><Lock size={12} /> Never shown, whatever is switched on</span>
          <p>{NEVER.join(" · ")}. They are counted on a person's page and nothing here reads their content.</p>
        </div>
      </Card>

      <Views />
    </>
  );
}

function Form({ saved, error, onDone, onCancel }: { saved: Extract<InsightSource, { connected: true }> | null; error: string; onDone: (s: InsightSource) => void; onCancel?: () => void }) {
  const [url, setUrl] = useState("");
  const [reuse, setReuse] = useState("");
  const [name, setName] = useState(saved?.name ?? "X0 Bot");
  const [busy, setBusy] = useState(false);
  const [bad, setBad] = useState("");
  const [others, setOthers] = useState<SavedConnection[]>([]);
  useEffect(() => { get<SavedConnection[]>("/api/insights/source/saved").then(setOthers).catch(() => {}); }, []);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setBad("");
    try { onDone(await put<InsightSource>("/api/insights/source", { ...(url.trim() ? { url } : reuse ? { reuse } : {}), name: name.trim() || undefined })); }
    catch (err) { setBad((err as Error).message); }
    finally { setBusy(false); }
  };
  return (
    <>
      <PageHead title={saved ? "Change the connection" : "Connect the app"} sub="App insights reads the app's own Postgres database: its pipelines and models, what each model call cost and how it ended, and the people who use it."
        actions={onCancel && <Button variant="ghost" onClick={onCancel}>Cancel</Button>} />
      {error && <div className="notice notice-warn" role="alert"><Alert size={16} /><span>{error}</span></div>}
      <Card title="The database" subtitle="Only reads, each in a read-only transaction with a time limit. The connection string is stored encrypted and never shown again.">
        <form className="form" onSubmit={save}>
          {others.length > 0 && (
            <Field label="Use a connection already saved here" hint="The database connected for a Users tab. It is shared, not copied: change it under that Users tab and it changes here.">
              <select className="input select ins-wide" value={reuse} onChange={(e) => { setReuse(e.target.value); if (e.target.value) setUrl(""); }}>
                <option value="">Paste a connection string instead</option>
                {others.map((o) => <option key={o.key} value={o.key}>{o.label} · {o.hint}</option>)}
              </select>
            </Field>
          )}
          {!reuse && (
            <Field label="Connection string" error={bad || undefined}
              hint={saved ? <>Leave empty to keep <span className="mono">{saved.hint}</span>.</> : <>Supabase: the project's <b>Connect</b> button, then <b>Session pooler</b>, with the database password filled in. It has to be the <span className="mono">postgres</span> login: a restricted one reads nothing through the database's row security.</>}>
              <Input type="password" autoComplete="off" spellCheck={false} value={url} onChange={(e) => setUrl(e.target.value)}
                placeholder="postgresql://postgres.abcd:password@aws-0-ap-south-1.pooler.supabase.com:5432/postgres" />
            </Field>
          )}
          {reuse && bad && <p className="field-error" role="alert">{bad}</p>}
          <Field label="What to call the app" hint="Shown at the top of these pages.">
            <Input className="ins-narrow" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
          </Field>
          <div className="form-foot">
            <span className="form-note"><Check size={13} /> Nothing is written to the app's database, ever.</span>
            <Button variant="primary" type="submit" busy={busy} disabled={!url.trim() && !reuse && !saved}>{saved ? "Save" : "Connect"}</Button>
          </div>
        </form>
      </Card>
    </>
  );
}

const WHAT: Record<ViewRow["what"], string> = { profile: "opened their page", timeline: "read what they asked", private: "read their private writing" };

function Views() {
  const { data } = useLoad<ViewRow[]>("/api/insights/views?limit=100");
  return (
    <Card title="Who looked" subtitle="Each time someone opens a person's page or reads what they asked, it is written down here.">
      {!data ? null : data.length === 0 ? <p className="ins-none">Nobody has opened a person's page yet.</p> : (
        <ul className="ins-views">
          {data.map((v) => (
            <li key={v.id}>
              <span><b>{v.by}</b> {WHAT[v.what]}: <a href={`/app/people/${encodeURIComponent(v.person)}`}>{v.personLabel || v.person}</a></span>
              <time title={new Date(v.at).toLocaleString()}>{dateText(new Date(v.at).toISOString())}, {timeText(new Date(v.at).toISOString())}</time>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
