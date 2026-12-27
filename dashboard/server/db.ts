// The dashboard's own records, in one SQLite file under DATA_DIR. Mail itself
// lives in Stalwart; this keeps what Stalwart has no place for: the logins, the
// companies as the dashboard shows them, each address's folder, auto-reply and
// AI mode, the rules, the AI providers and company profiles, the AI log, and
// what App insights keeps of its own.
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { config } from "./config.ts";

fs.mkdirSync(config.dataDir, { recursive: true });
export const db = new DatabaseSync(path.join(config.dataDir, "xooteq-mail.db"));
db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");

// Each migration runs once, in order; add new ones at the end, never edit old ones.
const migrations: string[] = [
  `CREATE TABLE owners (
     id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL DEFAULT '',
     pw_hash TEXT NOT NULL, created_at INTEGER NOT NULL);
   CREATE TABLE sessions (
     token_hash TEXT PRIMARY KEY, owner_id INTEGER NOT NULL REFERENCES owners(id) ON DELETE CASCADE,
     created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, last_seen INTEGER NOT NULL,
     ip TEXT, agent TEXT);
   CREATE TABLE companies (
     id TEXT PRIMARY KEY, name TEXT NOT NULL, domain TEXT NOT NULL UNIQUE, local TEXT NOT NULL,
     account_id TEXT NOT NULL, color TEXT NOT NULL, signature TEXT NOT NULL DEFAULT '',
     position INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
   CREATE TABLE addresses (
     id INTEGER PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
     local TEXT NOT NULL, label TEXT NOT NULL, is_primary INTEGER NOT NULL DEFAULT 0,
     auto_reply TEXT, ai_mode TEXT NOT NULL DEFAULT 'off', created_at INTEGER NOT NULL,
     UNIQUE(company_id, local));
   CREATE TABLE rules (
     id INTEGER PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
     name TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, match TEXT NOT NULL DEFAULT 'all',
     conditions TEXT NOT NULL, actions TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL);
   CREATE TABLE ai_providers (
     id INTEGER PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, base_url TEXT,
     model TEXT NOT NULL, key_enc TEXT NOT NULL, created_at INTEGER NOT NULL);
   CREATE TABLE ai_profiles (
     company_id TEXT PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
     provider_id INTEGER REFERENCES ai_providers(id) ON DELETE SET NULL, profile TEXT NOT NULL);
   CREATE TABLE ai_runs (
     id INTEGER PRIMARY KEY, company_id TEXT NOT NULL, address TEXT, message_id TEXT,
     email_id TEXT, thread_id TEXT, sender TEXT, subject TEXT, mode TEXT, status TEXT NOT NULL,
     reason TEXT, draft_id TEXT, created_at INTEGER NOT NULL);
   CREATE INDEX ai_runs_company ON ai_runs(company_id, created_at);
   CREATE UNIQUE INDEX ai_runs_once ON ai_runs(company_id, message_id) WHERE message_id IS NOT NULL;`,
  // AI replies in send mode wait here (status 'scheduled') until send_at, so they can be stopped.
  `ALTER TABLE ai_runs ADD COLUMN send_at INTEGER;
   CREATE INDEX ai_runs_due ON ai_runs(status, send_at);`,
  // The name each address sends as ("Tailzu Support"); empty means the company's name.
  `ALTER TABLE addresses ADD COLUMN display_name TEXT NOT NULL DEFAULT '';`,
  // Each sending app's own user database (its Users tab): the connection string
  // sealed like the AI keys, Supabase's auth.users or a mapped table.
  `CREATE TABLE app_user_sources (
     app_id TEXT PRIMARY KEY, url_enc TEXT NOT NULL, url_hint TEXT NOT NULL, kind TEXT NOT NULL,
     mapping TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);`,
  // A site's contact form, plugged into one of a company's addresses (forms.ts).
  // The row is the whole form; the forms service's sites.json is written from it.
  `CREATE TABLE forms (
     id INTEGER PRIMARY KEY,
     company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
     address_id INTEGER NOT NULL REFERENCES addresses(id) ON DELETE CASCADE,
     name TEXT NOT NULL, key TEXT NOT NULL UNIQUE,
     app_id TEXT NOT NULL, app_name TEXT NOT NULL DEFAULT '',
     key_enc TEXT NOT NULL, key_hint TEXT NOT NULL,
     subject TEXT NOT NULL DEFAULT '', origins TEXT NOT NULL DEFAULT '[]',
     redirect TEXT NOT NULL DEFAULT '', autoreply TEXT,
     per_minute INTEGER NOT NULL DEFAULT 5, per_day INTEGER NOT NULL DEFAULT 200,
     admin_token TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
     created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
   CREATE INDEX forms_company ON forms(company_id);`,
  // A phone app, a desktop app or a server sends no site address, so a form one
  // of them posts to says so: the service's allow_no_origin.
  `ALTER TABLE forms ADD COLUMN allow_no_origin INTEGER NOT NULL DEFAULT 0;`,
  // The phone app signs in as a device: a session of its own, named, listed and
  // revocable on its own, and where to push its notifications (push.ts).
  `ALTER TABLE sessions ADD COLUMN kind TEXT NOT NULL DEFAULT 'web';
   ALTER TABLE sessions ADD COLUMN label TEXT NOT NULL DEFAULT '';
   CREATE TABLE push_devices (
     id INTEGER PRIMARY KEY,
     owner_id INTEGER NOT NULL REFERENCES owners(id) ON DELETE CASCADE,
     token TEXT NOT NULL UNIQUE, platform TEXT NOT NULL DEFAULT '', label TEXT NOT NULL DEFAULT '',
     session_hash TEXT, created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL);
   CREATE INDEX push_devices_owner ON push_devices(owner_id);`,
  // App insights (insights/). A login is an owner (everything) or a team member
  // (App insights only), who may or may not open the People pages. One app's
  // database is connected, its string sealed like the others. The provider's
  // model list as it was last read (when, and what went wrong, are in meta under
  // insight_catalog_at and insight_catalog_error). And every time someone opened
  // a person's pages: who, whom, what, when.
  `ALTER TABLE owners ADD COLUMN role TEXT NOT NULL DEFAULT 'owner';
   ALTER TABLE owners ADD COLUMN can_people INTEGER NOT NULL DEFAULT 1;
   CREATE TABLE insight_app (
     id TEXT PRIMARY KEY, name TEXT NOT NULL, url_enc TEXT NOT NULL, url_hint TEXT NOT NULL,
     show TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
   CREATE TABLE insight_catalog (
     provider TEXT NOT NULL, model TEXT NOT NULL, name TEXT, status TEXT NOT NULL, expires_on TEXT,
     price_in REAL, price_out REAL, first_seen INTEGER NOT NULL, last_seen INTEGER, gone_since INTEGER,
     PRIMARY KEY (provider, model));
   CREATE TABLE insight_views (
     id INTEGER PRIMARY KEY, at INTEGER NOT NULL, owner_id INTEGER NOT NULL, owner_email TEXT NOT NULL,
     person TEXT NOT NULL, person_label TEXT NOT NULL DEFAULT '', what TEXT NOT NULL);
   CREATE INDEX insight_views_at ON insight_views(at);
   CREATE INDEX insight_views_once ON insight_views(owner_id, person, what, at);`,
  // App insights may share the connection saved under a Users tab instead of keeping a copy of its own: the key of that
  // connection (app_user_sources.app_id). The database is then changed in one place.
  `ALTER TABLE insight_app ADD COLUMN link TEXT;`,
];

db.exec("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)");
const done = Number((db.prepare("SELECT value FROM meta WHERE key = 'schema'").get() as { value?: string } | undefined)?.value ?? 0);
for (let i = done; i < migrations.length; i++) {
  db.exec("BEGIN");
  try {
    db.exec(migrations[i]);
    db.prepare("INSERT INTO meta (key, value) VALUES ('schema', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(i + 1));
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

export const now = () => Date.now();

/** Runs fn in a transaction. */
export function tx<T>(fn: () => T): T {
  db.exec("BEGIN");
  try {
    const out = fn();
    db.exec("COMMIT");
    return out;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

export function json<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback;
  try { return JSON.parse(s) as T; } catch { return fallback; }
}
