// Who may sign in to the dashboard. An owner has everything; a team member has
// App insights only, and its People pages only when an owner says so. Owners
// add, change and remove logins here (routes/team.ts, and `cli.ts add-member`
// from the server's shell). There is always at least one owner.
import { db, now, tx } from "./db.ts";
import { hashPassword } from "./crypto.ts";
import { setPassword } from "./auth.ts";
import type { Member, Role } from "./insights/types.ts";

/** Something asked for that can't be done; the HTTP layer answers 400 with the sentence. */
export class TeamError extends Error {
  statusCode = 400;
}

type Row = { id: number; email: string; name: string; role: string; can_people: number; created_at: number; last_seen: number | null };

// Last seen comes from their sessions, which move forward once a day while in use.
const SELECT = `SELECT o.id, o.email, o.name, o.role, o.can_people, o.created_at,
    (SELECT max(s.last_seen) FROM sessions s WHERE s.owner_id = o.id) AS last_seen FROM owners o`;

const memberFrom = (r: Row): Member => {
  const role: Role = r.role === "team" ? "team" : "owner";
  return { id: r.id, email: r.email, name: r.name, role, canPeople: role === "owner" || !!r.can_people, createdAt: r.created_at, lastSeen: r.last_seen ?? null };
};

const roleOf = (v: unknown): Role => {
  if (v !== "owner" && v !== "team") throw new TeamError("Pick what they are: an owner, or a team member.");
  return v;
};
const nameOf = (v: unknown): string => String(v ?? "").trim().slice(0, 80);
const owners = (): number => (db.prepare("SELECT count(*) AS n FROM owners WHERE role = 'owner'").get() as { n: number }).n;

/** Everyone with a login: owners first, then by when they were added. */
export function listMembers(): Member[] {
  return (db.prepare(`${SELECT} ORDER BY (o.role = 'owner') DESC, o.created_at, o.id`).all() as Row[]).map(memberFrom);
}

export function getMember(id: number): Member | null {
  const r = db.prepare(`${SELECT} WHERE o.id = ?`).get(id) as Row | undefined;
  return r ? memberFrom(r) : null;
}

export function addMember(input: { email?: unknown; name?: unknown; password?: unknown; role?: unknown; canPeople?: unknown }): Member {
  const email = String(input.email ?? "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new TeamError("That is not an email address.");
  const password = String(input.password ?? "");
  if (password.length < 10) throw new TeamError("Use a password of at least 10 characters.");
  const role = roleOf(input.role ?? "team");
  if (db.prepare("SELECT 1 FROM owners WHERE email = ?").get(email)) throw new TeamError("Someone already signs in with that email.");
  const r = db.prepare("INSERT INTO owners (email, name, pw_hash, created_at, role, can_people) VALUES (?, ?, ?, ?, ?, ?)")
    .run(email, nameOf(input.name), hashPassword(password), now(), role, role === "owner" || input.canPeople === true ? 1 : 0);
  return getMember(Number(r.lastInsertRowid))!;
}

/** Changes one login; null when there is no such member. A new password signs them out everywhere. */
export function changeMember(id: number, input: { name?: unknown; role?: unknown; canPeople?: unknown; password?: unknown }): Member | null {
  const had = getMember(id);
  if (!had) return null;
  const role = input.role === undefined ? had.role : roleOf(input.role);
  if (input.canPeople !== undefined && typeof input.canPeople !== "boolean") throw new TeamError("Say yes or no to the People pages.");
  if (input.password !== undefined && String(input.password).length < 10) throw new TeamError("Use a password of at least 10 characters.");
  tx(() => {
    if (had.role === "owner" && role === "team" && owners() <= 1) throw new TeamError("This is the only owner. Make someone else an owner first.");
    // Someone who stops being an owner sees the People pages only if that is said in the same breath.
    const canPeople = role === "owner" ? true
      : input.canPeople !== undefined ? input.canPeople === true
      : had.role === "owner" ? false : had.canPeople;
    db.prepare("UPDATE owners SET name = ?, role = ?, can_people = ? WHERE id = ?")
      .run(input.name === undefined ? had.name : nameOf(input.name), role, canPeople ? 1 : 0, id);
    // A team member's phone is not told about mail.
    if (role === "team") db.prepare("DELETE FROM push_devices WHERE owner_id = ?").run(id);
    if (input.password !== undefined) setPassword(id, String(input.password));
  });
  return getMember(id);
}

/** Removes a login and signs it out everywhere; false when there is no such member. */
export function removeMember(id: number, by: number): boolean {
  if (id === by) throw new TeamError("You can't remove your own login.");
  return tx(() => {
    const had = getMember(id);
    if (!had) return false;
    if (had.role === "owner" && owners() <= 1) throw new TeamError("This is the only owner. Make someone else an owner first.");
    // Their sessions and their phones go with them (the tables point back here).
    db.prepare("DELETE FROM owners WHERE id = ?").run(id);
    return true;
  });
}
