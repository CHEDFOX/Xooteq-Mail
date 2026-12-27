// Reading somebody else's Postgres, and only reading: the Users tabs
// (appUsers.ts) and App insights (insights/source.ts) both come through here.
// A connection string is read the libpq way, a pool is kept per saved
// connection, every query runs inside a READ ONLY transaction with a statement
// timeout, and the database's refusals are said so someone can act on them.
import pg from "pg";

/** The error a caller wants thrown: its own class, so the HTTP layer answers with its status. */
export type ErrorClass<E extends Error = Error> = new (message: string, status?: number) => E;

/**
 * pg's own reading of sslmode treats "require" as verify-full, which refuses
 * Supabase's pooler certificate; libpq means "encrypt, don't verify". So the
 * mode is read here and handed to pg as an explicit ssl option: verify-ca and
 * verify-full verify, disable is plain, anything else encrypts, and a local or
 * private host with no mode says nothing is plain (a database on the same box).
 */
export function connectionOptions(url: string, Err: ErrorClass): pg.PoolConfig {
  let u: URL;
  try { u = new URL(url.trim()); } catch { throw new Err("That isn't a connection string. It starts with postgresql://"); }
  if (u.protocol !== "postgres:" && u.protocol !== "postgresql:") throw new Err("Only Postgres databases can be connected (postgresql://…).");
  if (!u.hostname) throw new Err("The connection string has no host.");
  const mode = u.searchParams.get("sslmode");
  u.searchParams.delete("sslmode");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  const local = host === "localhost" || host === "::1" || !host.includes(".") ||
    /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);
  const ssl = mode === "disable" ? false
    : mode === "verify-full" || mode === "verify-ca" ? { rejectUnauthorized: true }
    : !mode && local ? false
    : { rejectUnauthorized: false };
  return { connectionString: u.toString(), ssl, connectionTimeoutMillis: 10_000, application_name: "xooteq-mail", max: 3, idleTimeoutMillis: 30_000, allowExitOnIdle: true };
}

/** user@host:port/database — which database, without the password. */
export function hintOf(url: string): string {
  try {
    const u = new URL(url.trim());
    return `${decodeURIComponent(u.username || "?")}@${u.hostname}${u.port ? `:${u.port}` : ""}${u.pathname && u.pathname !== "/" ? u.pathname : ""}`;
  } catch { return "?"; }
}

/** What to say when a table or column a query names is not there (the database's own words are handed in). */
export type GoneSaid = (msg: string) => string;
const mappedGone: GoneSaid = (msg) => `The database no longer has what was mapped (${msg}). Map the table again.`;

/** The database's refusal, said so someone can act on it. An error the caller threw itself passes through as it is. */
export function friendly<E extends Error>(e: unknown, phase: "connect" | "read", Err: ErrorClass<E>, gone: GoneSaid = mappedGone): E {
  if (e instanceof Err) return e;
  const err = e as { code?: string; message?: string };
  const code = err.code ?? "";
  const msg = err.message ?? String(e);
  const status = phase === "connect" ? 400 : 502;
  if (code === "28P01" || code === "28000") return new Err("The database refused the username or password.", status);
  if (code === "3D000") return new Err("That database doesn't exist on the server.", status);
  if (code === "42501") return new Err(`This database user isn't allowed to read that (${msg}).`, status);
  if (code === "42P01" || code === "42703") return new Err(gone(msg), status);
  if (code === "57014") return new Err("The database took too long to answer.", 504);
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return new Err("That host name doesn't resolve. Check the host in the connection string.", status);
  if (code === "ECONNREFUSED") return new Err("Nothing is listening at that host and port.", status);
  if (code === "ETIMEDOUT" || /timeout/i.test(msg)) return new Err("The database didn't answer in time. Is the host reachable from this server?", status);
  if (/does not support SSL/i.test(msg)) return new Err("The server doesn't speak SSL. Add ?sslmode=disable to the connection string.", status);
  if (/certificate/i.test(msg)) return new Err(`The server's certificate didn't verify (${msg}). Use sslmode=require to encrypt without verifying.`, status);
  return new Err(`The database said: ${msg}`, status);
}

// One pool per saved connection, by the key its owner gives it. The version is
// anything that changes when the connection string does: a new one closes the old pool.
const pools = new Map<string, { pool: pg.Pool; version: number | string }>();

export function poolFor(key: string, url: string, version: number | string, Err: ErrorClass, extra: Partial<pg.PoolConfig> = {}): pg.Pool {
  const had = pools.get(key);
  if (had && had.version === version) return had.pool;
  if (had) void had.pool.end().catch(() => {});
  const pool = new pg.Pool({ ...connectionOptions(url, Err), ...extra });
  pool.on("error", () => { /* an idle connection dropped; the next read opens another */ });
  pools.set(key, { pool, version });
  return pool;
}

export function dropPool(key: string): void {
  const had = pools.get(key);
  if (had) void had.pool.end().catch(() => {});
  pools.delete(key);
}

/** fn inside a READ ONLY transaction with a 15-second statement limit. */
export async function readOnly<T, E extends Error>(pool: pg.Pool, fn: (c: pg.PoolClient) => Promise<T>, Err: ErrorClass<E>, gone?: GoneSaid): Promise<T> {
  let c: pg.PoolClient;
  try { c = await pool.connect(); } catch (e) { throw friendly(e, "connect", Err, gone); }
  try {
    await c.query("BEGIN READ ONLY");
    await c.query("SET LOCAL statement_timeout = 15000");
    const out = await fn(c);
    await c.query("COMMIT");
    return out;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw friendly(e, "read", Err, gone);
  } finally {
    c.release();
  }
}

/** A throwaway pool for a connection string that isn't saved yet. */
export async function withUrl<T>(url: string, fn: (pool: pg.Pool) => Promise<T>, Err: ErrorClass): Promise<T> {
  const pool = new pg.Pool({ ...connectionOptions(url, Err), max: 1 });
  pool.on("error", () => {});
  try { return await fn(pool); } finally { await pool.end().catch(() => {}); }
}
