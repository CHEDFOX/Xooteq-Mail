// Team: who may sign in to this dashboard. An owner sees everything, mail
// included. A team member sees App insights only, and the People pages only if
// an owner opens them for that member.
import { useState } from "react";
import { del, patch, post } from "../../api";
import { useApp } from "../../store";
import { Plus, Trash } from "../../icons";
import { Avatar, Button, Card, Field, Input, Modal, Pill, Segmented, Toggle } from "../../ui";
import { PageHead } from "../settings/Settings";
import type { Member, Role } from "../../insights/types";
import { ago } from "./format";
import { useLoad } from "./load";

export function Team() {
  const { me, toast } = useApp();
  const { data, reload } = useLoad<Member[]>("/api/team");
  const [adding, setAdding] = useState(false);
  const [pw, setPw] = useState<Member | null>(null);
  const change = async (m: Member, body: Partial<Pick<Member, "role" | "canPeople">>) => {
    try { await patch(`/api/team/${m.id}`, body); reload(); }
    catch (e) { toast({ text: (e as Error).message, tone: "error" }); }
  };
  const remove = async (m: Member) => {
    if (!confirm(`Remove ${m.email}? They are signed out everywhere and cannot sign in again.`)) return;
    try { await del(`/api/team/${m.id}`); toast({ text: `${m.email} removed.` }); reload(); }
    catch (e) { toast({ text: (e as Error).message, tone: "error" }); }
  };
  return (
    <>
      <PageHead title="Team" sub="Who may sign in here. An owner has everything, mail included. A team member has App insights only."
        actions={<Button variant="primary" icon={<Plus size={16} />} onClick={() => setAdding(true)}>Add someone</Button>} />
      <div className="ins-members">
        {(data ?? []).map((m) => {
          const self = m.id === me?.owner.id;
          return (
            <div key={m.id} className="ins-member">
              <Avatar name={m.name || m.email} email={m.email} size={36} />
              <div className="ins-member-who">
                <b>{m.name || m.email.split("@")[0]}{self && <Pill>You</Pill>}</b>
                <span>{m.email} · {m.lastSeen ? `here ${ago(m.lastSeen)}` : "not signed in"}</span>
              </div>
              <div className="ins-member-ctl">
                <Segmented size="sm" value={m.role} onChange={(role: Role) => change(m, { role })} options={[
                  { value: "owner", label: "Owner", title: "Everything, mail included" },
                  { value: "team", label: "Team", title: "App insights only" },
                ]} />
                <label className="ins-member-people" data-tip={m.role === "owner" ? "An owner always can" : "Who uses the app, and what they asked"}>
                  <Toggle checked={m.role === "owner" || m.canPeople} disabled={m.role === "owner"} onChange={(canPeople) => change(m, { canPeople })} label="People pages" />
                  <span>People pages</span>
                </label>
                <Button size="sm" variant="ghost" onClick={() => setPw(m)}>New password</Button>
                <Button size="sm" variant="ghost" aria-label={`Remove ${m.email}`} disabled={self} icon={<Trash size={15} />} onClick={() => remove(m)} />
              </div>
            </div>
          );
        })}
      </div>
      <Card title="What each can see">
        <div className="mode-key ins-roles">
          <div><b>Owner</b>The mailboxes, companies, sending, forms, AI replies, and all of App insights. Can add and remove people here.</div>
          <div><b>Team</b>App insights: the overview, pipelines, models and costs. No mail, no settings.</div>
          <div><b>Team, with People pages</b>Also who uses the app and what they asked it. Every look at a person is written down under Connection.</div>
        </div>
      </Card>
      {adding && <Add onClose={() => setAdding(false)} onDone={() => { setAdding(false); reload(); }} />}
      {pw && <Password member={pw} onClose={() => setPw(null)} />}
    </>
  );
}

function Add({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { toast } = useApp();
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>("team");
  const [canPeople, setCanPeople] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError("");
    try { await post("/api/team", { email, name, password, role, canPeople: role === "owner" || canPeople }); toast({ text: `${email} can sign in now.`, tone: "ok" }); onDone(); }
    catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title="Add someone" footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" busy={busy} type="submit" form="team-add">Add</Button></>}>
      <form id="team-add" className="form" onSubmit={save}>
        <div className="form-row">
          <Field label="Email"><Input type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
          <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        </div>
        <Field label="Password" hint="At least 10 characters. Tell it to them yourself; they can change it after signing in." error={error || undefined}>
          <Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={10} required />
        </Field>
        <Field label="Can see">
          <Segmented value={role} onChange={setRole} options={[{ value: "team", label: "App insights only" }, { value: "owner", label: "Everything, mail included" }]} />
        </Field>
        {role === "team" && (
          <label className="toggle-row">
            <Toggle checked={canPeople} onChange={setCanPeople} label="People pages" />
            <span><b>People pages</b><span className="field-hint">Who uses the app, and what each person asked it and was answered.</span></span>
          </label>
        )}
      </form>
    </Modal>
  );
}

function Password({ member, onClose }: { member: Member; onClose: () => void }) {
  const { toast } = useApp();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError("");
    try { await patch(`/api/team/${member.id}`, { password }); toast({ text: `New password set for ${member.email}. They are signed out everywhere.`, tone: "ok" }); onClose(); }
    catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={`A new password for ${member.email}`} width={440}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" busy={busy} type="submit" form="team-pw">Set password</Button></>}>
      <form id="team-pw" className="form" onSubmit={save}>
        <Field label="New password" hint="At least 10 characters. It signs them out everywhere." error={error || undefined}>
          <Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={10} required />
        </Field>
      </form>
    </Modal>
  );
}
