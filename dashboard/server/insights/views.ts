// Who looked at whom. Every opening of a person's page, of their timeline, and
// of words the app tells people only they can see is written down here, in the
// dashboard's own database, and owners can read the list (routes/insights.ts).
import type { Owner } from "../auth.ts";
import { db, now } from "../db.ts";
import type { ViewRow } from "./types.ts";

type What = ViewRow["what"];

/**
 * Notes one opening. A page and a private surface are noted every time; a
 * timeline, which is read a screenful at a time, once an hour per person per member.
 */
export function noteView(owner: Owner, person: string, personLabel: string, what: What): void {
  const t = now();
  if (what === "timeline" && db.prepare("SELECT 1 FROM insight_views WHERE owner_id = ? AND person = ? AND what = 'timeline' AND at > ? LIMIT 1")
    .get(owner.id, person, t - 3_600_000)) return;
  db.prepare("INSERT INTO insight_views (at, owner_id, owner_email, person, person_label, what) VALUES (?, ?, ?, ?, ?, ?)")
    .run(t, owner.id, owner.email, String(person).slice(0, 80), String(personLabel ?? "").slice(0, 160), what);
}

/** The latest openings, newest first. */
export function listViews(limit = 200): ViewRow[] {
  const n = Math.min(1000, Math.max(1, Math.trunc(Number(limit)) || 200));
  const rows = db.prepare("SELECT id, at, owner_email, person, person_label, what FROM insight_views ORDER BY at DESC, id DESC LIMIT ?").all(n) as
    { id: number; at: number; owner_email: string; person: string; person_label: string; what: What }[];
  return rows.map((r) => ({ id: r.id, at: r.at, by: r.owner_email, person: r.person, personLabel: r.person_label, what: r.what }));
}
