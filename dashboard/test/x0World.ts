// A fresh copy of the small world in test/x0-fixture.sql, for tests that count
// by day: the fixture hangs every time off now(), so its numbers hold on the
// day it was loaded, and a test loads its own. Needs XM_TEST_PG (a Postgres the
// test may make databases on) and psql on the path.
import { execFileSync } from "node:child_process";
import path from "node:path";
import pg from "pg";

const FIXTURE = path.join(import.meta.dirname, "x0-fixture.sql");
let made = 0;

async function admin<T>(base: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const u = new URL(base);
  u.pathname = "/postgres";
  const c = new pg.Client({ connectionString: u.toString() });
  await c.connect();
  try { return await fn(c); } finally { await c.end(); }
}

/** Makes a database, loads the world into it, and hands back its address and a way to drop it. */
export async function freshWorld(base: string = process.env.XM_TEST_PG!): Promise<{ url: string; name: string; drop: () => Promise<void> }> {
  const name = `x0w_${process.pid}_${Date.now().toString(36)}_${made++}`;
  await admin(base, (c) => c.query(`create database ${name}`));
  const u = new URL(base);
  u.pathname = `/${name}`;
  const url = u.toString();
  try {
    execFileSync("psql", [url, "-q", "-X", "-v", "ON_ERROR_STOP=1", "-f", FIXTURE], { stdio: ["ignore", "ignore", "pipe"] });
  } catch (e) {
    await admin(base, (c) => c.query(`drop database if exists ${name} with (force)`));
    throw new Error(`the fixture did not load: ${String((e as { stderr?: Buffer }).stderr ?? e).slice(0, 400)}`);
  }
  return { url, name, drop: () => admin(base, async (c) => { await c.query(`drop database if exists ${name} with (force)`); }) };
}
