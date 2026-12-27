// App insights' footing: the connection to X0 Bot's database, the map, the
// provider's model list, and the record of who looked at whom. The parts that
// need no database always run. The rest run against a real Postgres when
// XM_TEST_PG names one (postgresql://user@host:port) that holds "x0", a
// database with X0 Bot's real schema and no data, beside the Users tab's
// fixtures ("sb", "sb2", "plain": test/users-fixture.sql). A throwaway copy of
// x0 is made for what has to be written, and dropped afterwards.
import { test } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import pg from "pg";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "xm-insights-"));
process.env.DASHBOARD_SECRET = "test-secret-test-secret-test-secret-1234";
process.env.MAIL_DOMAIN = "mail.example.online";
process.env.DASHBOARD_URL = "http://localhost";
process.env.WEB_DIR = path.join(process.env.DATA_DIR, "no-web");

const { buildApp } = await import("../server/app.ts");
const { db } = await import("../server/db.ts");
const { createOwner, login, COOKIE } = await import("../server/auth.ts");
const { addMember } = await import("../server/team.ts");
const { clampDays, dayList, reading, InsightError } = await import("../server/insights/source.ts");
const { refreshCatalog, checkCatalog, catalogOf, catalogInfo, CATALOG_URL } = await import("../server/insights/catalog.ts");
const { noteView, listViews } = await import("../server/insights/views.ts");

const PASSWORD = "correct horse battery staple";
const owner = createOwner("owner@example.online", PASSWORD);
addMember({ email: "sam@example.online", password: PASSWORD, role: "team", canPeople: false });
const app = await buildApp({ logger: false });
test.after(() => app.close());

const tokens = {
  owner: login("owner@example.online", PASSWORD, "127.0.0.1", "test")!.token,
  team: login("sam@example.online", PASSWORD, "127.0.0.1", "test")!.token,
};
const call = async (method: "GET" | "POST" | "PUT" | "DELETE", url: string, body?: unknown, who: keyof typeof tokens = "owner") => {
  const r = await app.inject({ method, url, headers: { cookie: `${COOKIE}=${tokens[who]}`, "x-xooteq": "1" }, ...(body ? { payload: body as object } : {}) });
  return { status: r.statusCode, body: r.json() as any };
};

// ---- windows of days --------------------------------------------------------------------------

test("a window is 1, 7, 30 or 90 days, whatever was asked", () => {
  assert.deepEqual(["1", "7", "30", "90"].map((v) => clampDays(v)), [1, 7, 30, 90]);
  assert.equal(clampDays(undefined), 30);
  assert.equal(clampDays("", 7), 7);
  assert.equal(clampDays("soon", 7), 7);
  assert.equal(clampDays(null), 30);
  assert.equal(clampDays("14"), 30);       // the next window up
  assert.equal(clampDays(2), 7);
  assert.equal(clampDays("365"), 90);
  assert.equal(clampDays("-3"), 1);
  assert.equal(clampDays("x", 45), 90);
});

test("the days of a window are UTC days, oldest first, ending today", () => {
  const at = Date.UTC(2026, 11, 27, 0, 30);       // half past midnight UTC on 27 December
  assert.deepEqual(dayList(3, at), ["2026-12-25", "2026-12-26", "2026-12-27"]);
  assert.deepEqual(dayList(1, at), ["2026-12-27"]);
  assert.deepEqual(dayList(3, Date.UTC(2027, 0, 1, 23, 59)), ["2026-12-30", "2026-12-31", "2027-01-01"]);
  const days = dayList(90);
  assert.equal(days.length, 90);
  assert.equal(days.at(-1), new Date().toISOString().slice(0, 10));
  assert.equal(new Set(days).size, 90);
});

// ---- nothing connected ------------------------------------------------------------------------

test("before a database is connected, the source says so and every reader answers 409", async () => {
  assert.deepEqual((await call("GET", "/api/insights/source")).body, { connected: false });
  assert.deepEqual((await call("GET", "/api/insights/source", undefined, "team")).body, { connected: false });
  await assert.rejects(reading(async () => 1), (e: unknown) => e instanceof InsightError && e.status === 409 && e.message === "Connect X0 Bot's database first.");
  const r = await call("POST", "/api/insights/catalog/refresh", {}, "team");
  assert.equal(r.status, 409);
  assert.equal(r.body.error, "Connect X0 Bot's database first.");
  const nothing = await call("PUT", "/api/insights/source", { name: "Nothing yet" });
  assert.equal(nothing.status, 400);
  assert.match(nothing.body.error, /Paste the connection string/);
  assert.deepEqual((await call("GET", "/api/insights/source/saved")).body, []);
});

test("the map this dashboard ships with is a version 1 map", () => {
  const shipped = JSON.parse(fs.readFileSync(new URL("../server/insights/map.shipped.json", import.meta.url), "utf8"));
  assert.equal(shipped.v, 1);
  assert.ok(Array.isArray(shipped.areas) && Array.isArray(shipped.slots) && Array.isArray(shipped.parts));
  assert.ok(shipped.usdInr > 0);
});

// ---- the provider's list ----------------------------------------------------------------------

const LIST = JSON.parse(fs.readFileSync(new URL("./openrouter-models.json", import.meta.url), "utf8")) as
  { data: { id: string; name: string; pricing: { prompt: string; completion: string }; expiration_date: string | null }[] };

/** OpenRouter, as far as the catalog can tell: the list with some models taken off, or an answer that is no list. */
function provider(opts: { without?: string[]; status?: number; body?: unknown; fail?: Error } = {}) {
  const asked: { url: string; headers: Record<string, string> }[] = [];
  const impl = (async (url: unknown, init?: { headers?: Record<string, string> }) => {
    asked.push({ url: String(url), headers: init?.headers ?? {} });
    if (opts.fail) throw opts.fail;
    const body = opts.body ?? { data: LIST.data.filter((m) => !opts.without?.includes(m.id)) };
    return new Response(JSON.stringify(body), { status: opts.status ?? 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { impl, asked };
}

const or = (id: string) => ({ id, via: "openrouter" as const });
const rowOf = (model: string) => db.prepare("SELECT * FROM insight_catalog WHERE model = ?").get(model) as Record<string, unknown> | undefined;

test("the list files each of the app's models as live, retiring or gone, with its name and price", async () => {
  assert.deepEqual(catalogInfo(), { checkedAt: null, error: null });
  assert.equal(catalogOf(["anthropic/claude-haiku-5.5"])["anthropic/claude-haiku-5.5"]!.status, "unchecked");   // never looked up yet

  const models = [
    or("anthropic/claude-haiku-5.5"), or("google/gemini-3.7-flash"), or("google/gemini-2.5-flash"),
    or("anthropic/claude-sonnet-5.5:nitro"), or("google/veo-3.1"), or("openrouter/auto"),
    { id: "gpt-4o-mini-transcribe", via: "openai" as const }, { id: "nova-3", via: "deepgram" as const },
  ];
  const p = provider();
  const before = Date.now();
  const out = await refreshCatalog(models, p.impl, ["openai/gpt-6-luna", "whisper-large-v3", "anthropic/claude-haiku-5.5"]);
  assert.equal(out.error, null);
  assert.ok(out.checkedAt! >= before);
  assert.deepEqual(catalogInfo(), out);

  // One request: every kind of model, no key, a plain name for itself.
  assert.equal(p.asked.length, 1);
  assert.equal(p.asked[0]!.url, CATALOG_URL);
  assert.equal(p.asked[0]!.url, "https://openrouter.ai/api/v1/models?output_modalities=all");
  assert.equal(p.asked[0]!.headers["user-agent"], "xooteq-mail");
  assert.ok(!Object.keys(p.asked[0]!.headers).some((h) => /authorization/i.test(h)));

  const c = catalogOf([...models, "openai/gpt-6-luna", "whisper-large-v3"]);
  assert.deepEqual(c["anthropic/claude-haiku-5.5"], { status: "live", expiresOn: null, name: "Anthropic: Claude Haiku 5.5", goneSince: null, priceIn: 0.1, priceOut: 0.5 });
  assert.deepEqual(c["google/gemini-3.7-flash"], { status: "retiring", expiresOn: "2027-01-28", name: LIST.data.find((m) => m.id === "google/gemini-3.7-flash")!.name, goneSince: null, priceIn: 0.75, priceOut: 3.75 });
  // Not on the list: gone, since now.
  assert.equal(c["google/gemini-2.5-flash"]!.status, "gone");
  assert.ok(c["google/gemini-2.5-flash"]!.goneSince! >= before);
  assert.equal(c["google/gemini-2.5-flash"]!.name, null);
  // A routing suffix is not part of the model's name on the list.
  assert.equal(c["anthropic/claude-sonnet-5.5:nitro"]!.status, "live");
  assert.equal(c["anthropic/claude-sonnet-5.5:nitro"]!.priceOut, 10);
  // A video model is on the list too.
  assert.equal(c["google/veo-3.1"]!.status, "live");
  // The list's "-1" is no price.
  assert.deepEqual([c["openrouter/auto"]!.status, c["openrouter/auto"]!.priceIn], ["live", null]);
  // Other providers' lists are not read.
  assert.equal(c["gpt-4o-mini-transcribe"]!.status, "unchecked");
  assert.equal(c["nova-3"]!.status, "unchecked");
  assert.equal(rowOf("gpt-4o-mini-transcribe"), undefined);
  // A model only seen in calls: priced when the list has it, left alone when it does not.
  assert.deepEqual([c["openai/gpt-6-luna"]!.status, c["openai/gpt-6-luna"]!.priceIn, c["openai/gpt-6-luna"]!.priceOut], ["live", 0.1, 0.5]);
  assert.equal(c["whisper-large-v3"]!.status, "unchecked");
  assert.equal(rowOf("whisper-large-v3"), undefined);
  assert.equal(rowOf("anthropic/claude-opus-5.6"), undefined);       // on the list, not the app's: not kept
});

test("a model that goes is gone since the first time it was missing, and comes back clean", async () => {
  const models = [or("anthropic/claude-haiku-5.5"), or("google/gemini-3.7-flash")];
  const first = rowOf("anthropic/claude-haiku-5.5")!.first_seen;

  await refreshCatalog(models, provider({ without: ["anthropic/claude-haiku-5.5", "openai/gpt-6-luna"] }).impl, ["openai/gpt-6-luna"]);
  const gone = catalogOf(["anthropic/claude-haiku-5.5", "openai/gpt-6-luna", "google/gemini-3.7-flash"]);
  assert.equal(gone["anthropic/claude-haiku-5.5"]!.status, "gone");
  const since = gone["anthropic/claude-haiku-5.5"]!.goneSince!;
  assert.ok(since > 0);
  // What was known of it is kept.
  assert.equal(gone["anthropic/claude-haiku-5.5"]!.name, "Anthropic: Claude Haiku 5.5");
  assert.equal(gone["anthropic/claude-haiku-5.5"]!.priceIn, 0.1);
  assert.equal(gone["openai/gpt-6-luna"]!.status, "gone");            // it was on the list before, so this is news
  assert.equal(gone["google/gemini-3.7-flash"]!.status, "retiring");

  // Still missing a while later: the first time stays.
  db.prepare("UPDATE insight_catalog SET gone_since = ? WHERE model = 'anthropic/claude-haiku-5.5'").run(since - 5 * 86_400_000);
  await refreshCatalog(models, provider({ without: ["anthropic/claude-haiku-5.5"] }).impl);
  assert.equal(catalogOf(["anthropic/claude-haiku-5.5"])["anthropic/claude-haiku-5.5"]!.goneSince, since - 5 * 86_400_000);

  // Back on the list.
  await refreshCatalog(models, provider().impl);
  const back = catalogOf(["anthropic/claude-haiku-5.5"])["anthropic/claude-haiku-5.5"]!;
  assert.deepEqual([back.status, back.goneSince], ["live", null]);
  assert.equal(rowOf("anthropic/claude-haiku-5.5")!.first_seen, first);
});

test("a read of the list that fails changes nothing but the error it leaves", async () => {
  const models = [or("anthropic/claude-haiku-5.5"), or("google/gemini-3.7-flash")];
  const good = catalogInfo();
  const rows = () => JSON.stringify(db.prepare("SELECT * FROM insight_catalog ORDER BY model").all());
  const kept = rows();

  for (const [p, said] of [
    [provider({ status: 503, body: { error: "down" } }), /couldn't be read \(it answered 503\)/],
    [provider({ fail: new TypeError("fetch failed") }), /couldn't be reached \(fetch failed\)/],
    [provider({ fail: Object.assign(new Error("aborted"), { name: "TimeoutError" }) }), /didn't answer in time/],
    [provider({ body: { data: [] } }), /came back empty/],
    [provider({ body: "<html>" }), /came back empty/],
  ] as const) {
    const out = await refreshCatalog(models, p.impl);
    assert.match(out.error!, said);
    assert.equal(out.checkedAt, good.checkedAt);       // when it was last read through
    assert.equal(rows(), kept);
  }
  // The next good read clears the error.
  const out = await refreshCatalog(models, provider().impl);
  assert.equal(out.error, null);
  assert.ok(out.checkedAt! >= good.checkedAt!);
});

// ---- who looked at whom -----------------------------------------------------------------------

test("every opening of a person's pages is written down; a timeline once an hour", async () => {
  const sam = { id: 7, email: "sam@example.online", name: "Sam", role: "team" as const, canPeople: true };
  noteView(owner, "u-1", "Asha Rao", "profile");
  noteView(owner, "u-1", "Asha Rao", "profile");
  noteView(owner, "u-1", "Asha Rao", "timeline");
  noteView(owner, "u-1", "Asha Rao", "timeline");       // the next screenful of the same timeline
  noteView(owner, "u-2", "user2@example.com", "timeline");
  noteView(sam, "u-1", "Asha Rao", "timeline");
  noteView(owner, "u-1", "Asha Rao", "private");
  noteView(owner, "u-1", "Asha Rao", "private");
  const all = listViews();
  assert.deepEqual(all.map((v) => `${v.by} ${v.person} ${v.what}`).sort(), [
    "owner@example.online u-1 private", "owner@example.online u-1 private",
    "owner@example.online u-1 profile", "owner@example.online u-1 profile",
    "owner@example.online u-1 timeline", "owner@example.online u-2 timeline",
    "sam@example.online u-1 timeline",
  ]);
  assert.deepEqual(Object.keys(all[0]!).sort(), ["at", "by", "id", "person", "personLabel", "what"]);
  assert.equal(all[0]!.personLabel, "Asha Rao");
  assert.equal(all[0]!.what, "private");               // newest first

  // An hour on, the same timeline is an opening again.
  db.prepare("UPDATE insight_views SET at = at - 3600001 WHERE what = 'timeline'").run();
  noteView(owner, "u-1", "Asha Rao", "timeline");
  assert.equal(listViews().filter((v) => v.what === "timeline" && v.person === "u-1" && v.by === "owner@example.online").length, 2);

  // Owners read the list; a team member does not.
  const r = await call("GET", "/api/insights/views?limit=3");
  assert.equal(r.status, 200);
  assert.equal(r.body.length, 3);
  assert.equal((await call("GET", "/api/insights/views", undefined, "team")).status, 403);
  assert.equal(listViews(2).length, 2);
});

// ---- against a real Postgres ------------------------------------------------------------------

const PG = process.env.XM_TEST_PG;
const url = (dbName: string, user?: string) => {
  const u = new URL(PG!);
  if (user) { u.username = user; u.password = ""; }
  u.pathname = `/${dbName}`;
  return u.toString();
};

/** user@host:port, as a connection's hint starts. */
const host = () => { const u = new URL(PG!); return `${u.username}@${u.hostname}${u.port ? `:${u.port}` : ""}`; };

/** One statement as the test's own login, outside the dashboard. */
async function sql(dbName: string, text: string, params: unknown[] = []): Promise<pg.QueryResult> {
  const c = new pg.Client({ connectionString: url(dbName) });
  await c.connect();
  try { return await c.query(text, params); } finally { await c.end(); }
}

/** A copy of x0 to write in. Postgres copies a database only while nobody else is in it, so this waits its turn. */
async function copyOfX0(name: string): Promise<void> {
  for (let tries = 0; ; tries++) {
    try { await sql("postgres", `create database ${name} template x0`); return; } catch (e) {
      if ((e as { code?: string }).code !== "55006" || tries >= 120) throw e;
      await new Promise((r) => setTimeout(r, 250));
    }
  }
}

test("against a real Postgres", { skip: !PG && "XM_TEST_PG not set" }, async (t) => {
  const COPY = `xm_insights_${process.pid}_${Date.now().toString(36)}`;
  await copyOfX0(COPY);
  t.after(async () => {
    await call("DELETE", "/api/insights/source");
    await sql("postgres", `drop database if exists ${COPY} with (force)`);
  });
  // The copy is an older X0 Bot: no keyboard history, no call log, and a map table with nothing in it yet.
  await sql(COPY, "drop table if exists public.cleanup_history cascade");
  await sql(COPY, "drop table if exists public.insight_calls cascade");
  await sql(COPY, "create table if not exists public.insight_manifest (app text primary key, body jsonb not null, at_ms bigint not null)");
  await sql(COPY, "delete from public.insight_manifest");
  const shipped = JSON.parse(fs.readFileSync(new URL("../server/insights/map.shipped.json", import.meta.url), "utf8")) as { version: string; atMs: number; usdInr: number };
  const src = "/api/insights/source";

  await t.test("a database that is not X0 Bot's is refused, and so is a login that would read nothing", async () => {
    const plain = await call("PUT", src, { url: url("plain") });
    assert.equal(plain.status, 400);
    assert.equal(plain.body.error, "That database doesn't look like X0 Bot's: it has no auth.users and no public.profiles.");
    const sb2 = await call("PUT", src, { url: url("sb2") });
    assert.equal(sb2.status, 400);
    assert.equal(sb2.body.error, "That database doesn't look like X0 Bot's: it has no public.profiles.");
    // "reader" is an ordinary login: X0 Bot's tables are behind row security it cannot see past.
    const walled = await call("PUT", src, { url: url(COPY, "reader") });
    assert.equal(walled.status, 400);
    assert.match(walled.body.error, /The login "reader" can't see past the database's row security, so every page here would read as empty\. Use the postgres login/);
    const dead = await call("PUT", src, { url: "postgresql://u:p@127.0.0.1:1/x" });
    assert.equal(dead.status, 400);
    assert.match(dead.body.error, /Nothing is listening/);
    const junk = await call("PUT", src, { url: "mysql://u:p@h/x" });
    assert.equal(junk.status, 400);
    assert.match(junk.body.error, /Only Postgres/);
    assert.deepEqual((await call("GET", src)).body, { connected: false });
  });

  await t.test("X0 Bot's own database connects: named, hinted without its password, sealed at rest", async () => {
    const c = await call("PUT", src, { url: url("x0") });
    assert.equal(c.status, 200, JSON.stringify(c.body));
    assert.equal(c.body.connected, true);
    assert.equal(c.body.name, "X0 Bot");
    assert.equal(c.body.hint, `${host()}/x0`);
    // Both kinds of private writing are shown from the start, as the owner decided; each has its switch.
    assert.deepEqual(c.body.show, { keyboard: true, requests: true });
    assert.equal(c.body.shared, null);       // a pasted string is this connection's own
    assert.deepEqual(Object.keys(c.body).sort(), ["connected", "hint", "map", "missing", "name", "shared", "show", "updatedAt"]);
    assert.deepEqual(Object.keys(c.body.map).sort(), ["atMs", "live", "version"]);
    // The real schema has every table the dashboard reads (the two the app's server adds may not be there yet).
    assert.deepEqual(c.body.missing.filter((m: string) => !["insight_manifest", "insight_calls"].includes(m)), []);
    assert.doesNotMatch(JSON.stringify(c.body), /postgresql:\/\//);
    const row = db.prepare("SELECT url_enc FROM insight_app WHERE id = 'x0'").get() as { url_enc: string };
    assert.doesNotMatch(row.url_enc, /postgres/);
    // Let go of x0 at once: nobody can copy it while a connection is open.
    assert.deepEqual((await call("DELETE", src)).body, { ok: true });
    assert.deepEqual((await call("GET", src)).body, { connected: false });
  });

  await t.test("an older database connects too: the tables it lacks are listed, and the shipped map is shown", async () => {
    const c = await call("PUT", src, { url: url(COPY), name: "  X0 Bot (copy)  " });
    assert.equal(c.status, 200, JSON.stringify(c.body));
    assert.equal(c.body.name, "X0 Bot (copy)");
    assert.deepEqual(c.body.missing, ["cleanup_history", "insight_calls"]);
    assert.deepEqual(c.body.map, { live: false, atMs: shipped.atMs > 0 ? shipped.atMs : null, version: shipped.version || null });
    // Anyone signed in may see what is connected; only an owner connects, lists the saved ones, or disconnects.
    assert.deepEqual((await call("GET", src, undefined, "team")).body, c.body);
    assert.equal((await call("PUT", src, { url: url(COPY) }, "team")).status, 403);
    assert.equal((await call("GET", `${src}/saved`, undefined, "team")).status, 403);
    assert.equal((await call("DELETE", src, undefined, "team")).status, 403);
  });

  await t.test("a reader gets numbers as numbers, days as text, the tables that are there, and cannot write", async () => {
    const out = await reading(async (r) => ({
      row: (await r.q<{ n: number; x: number; d: string; t: Date; s: string }>(
        "select 1700000000123::bigint as n, 1.25::numeric as x, date '2026-12-27' as d, now() as t, $1::text as s", ["hello"]))[0]!,
      count: (await r.q<{ n: number }>("select count(*) as n from public.profiles"))[0]!.n,
      has: [r.has("profiles"), r.has("cleanup_history"), r.has("users"), r.col("profiles", "full_name"), r.col("profiles", "nope"), r.col("nope", "id")],
      mapLive: r.mapLive, usdInr: r.usdInr, show: r.show, app: r.map.app,
    }));
    assert.deepEqual([out.row.n, out.row.x, out.row.d, out.row.s], [1700000000123, 1.25, "2026-12-27", "hello"]);
    assert.ok(out.row.t instanceof Date);
    assert.equal(out.count, 0);
    assert.deepEqual(out.has, [true, false, false, true, false, false]);     // auth.users is not a public table
    assert.deepEqual([out.mapLive, out.usdInr, out.app], [false, shipped.usdInr, "x0"]);
    assert.deepEqual(out.show, { keyboard: true, requests: true });

    await assert.rejects(reading((r) => r.q("create table public.xm_was_here (id int)")), /read-only transaction/);
    await assert.rejects(reading((r) => r.q("delete from public.profiles")), /read-only transaction/);
    assert.equal((await sql(COPY, "select to_regclass('public.xm_was_here') as t")).rows[0].t, null);
    // A table this database lacks, read without asking first, is said for what it is.
    await assert.rejects(reading((r) => r.q("select 1 from public.cleanup_history")),
      (e: unknown) => e instanceof InsightError && e.status === 502 && /X0 Bot's database doesn't have what this page reads/.test(e.message));
    // What a reader throws itself comes through untouched.
    await assert.rejects(reading(async () => { throw new InsightError("No such person.", 404); }),
      (e: unknown) => e instanceof InsightError && e.status === 404 && e.message === "No such person.");
  });

  await t.test("the map the app's server published is used once it is there, and only a version 1 map", async () => {
    const live = {
      v: 1, app: "x0", name: "X0 Bot", version: "9.9.9", atMs: 1_798_000_000_000, usdInr: 83,
      areas: [{ id: "writing", name: "Writing", what: "The keyboard.", pipelines: [] }],
      slots: [{ id: "tier:cheap", label: "Cheap", how: "ladder", from: "default",
        models: [{ id: "anthropic/claude-haiku-5.5", via: "openrouter" }, { id: "google/gemini-2.5-flash", via: "openrouter" }, { id: "nova-3", via: "deepgram" }] }],
      parts: [], prices: { sttUsdPerMinute: {}, ttsUsdPerMChars: 15, unlisted: { usdPerMIn: 3, usdPerMOut: 15 } },
      plans: { freeForAll: true, freeMonthUsd: 3, liteMonthUsd: 35, eliteMonthUsd: 450 }, callLog: true,
    };
    await sql(COPY, "insert into public.insight_manifest (app, body, at_ms) values ('x0', $1, $2)", [JSON.stringify(live), live.atMs]);
    const s = (await call("GET", src)).body;
    assert.deepEqual(s.map, { live: true, atMs: 1_798_000_000_000, version: "9.9.9" });
    const got = await reading(async (r) => ({ live: r.mapLive, usdInr: r.usdInr, areas: r.map.areas.map((a) => a.id), callLog: r.map.callLog }));
    assert.deepEqual(got, { live: true, usdInr: 83, areas: ["writing"], callLog: true });

    // The provider's list is checked for the models this map names, and priced for the ones the app called.
    const uid = "00000000-0000-4000-8000-000000000001";
    await sql(COPY, "insert into auth.users (id, email, created_at) values ($1, 'one@example.com', now())", [uid]);
    await sql(COPY, `insert into public.token_uses (id, user_id, at_ms, task_key, request_id, model)
      values (gen_random_uuid(), $1, $2, 'talk', 'r1', 'deepseek/deepseek-chat'), (gen_random_uuid(), $1, $3, 'talk', 'r2', 'openai/gpt-5.4-mini')`,
      [uid, Date.now() - 3_600_000, Date.now() - 200 * 86_400_000]);
    const checked = await checkCatalog(provider().impl);
    assert.equal(checked.error, null);
    const c = catalogOf(["anthropic/claude-haiku-5.5", "google/gemini-2.5-flash", "nova-3", "deepseek/deepseek-chat", "openai/gpt-5.4-mini"]);
    assert.deepEqual(Object.values(c).map((x) => x.status), ["live", "gone", "unchecked", "live", "unchecked"]);   // the last was called too long ago
    assert.equal(c["deepseek/deepseek-chat"]!.priceIn, 0.2574);

    // Another app's map, or a later version this dashboard cannot read: the shipped copy again.
    await sql(COPY, "update public.insight_manifest set body = $1", [JSON.stringify({ ...live, v: 2 })]);
    assert.equal((await call("GET", src)).body.map.live, false);
    await sql(COPY, "update public.insight_manifest set body = $1", [JSON.stringify({ v: 1, app: "x0" })]);
    assert.equal((await call("GET", src)).body.map.live, false);
    await sql(COPY, "update public.insight_manifest set body = $1", [JSON.stringify({ ...live, usdInr: 0 })]);
    assert.deepEqual(await reading(async (r) => [r.mapLive, r.usdInr]), [true, 88]);
    await sql(COPY, "update public.insight_manifest set body = $1", [JSON.stringify(live)]);
  });

  await t.test("the name and what is shown change without the connection string, and only an owner changes them", async () => {
    const before = (await call("GET", src)).body;
    assert.deepEqual((await call("PUT", src, { show: { keyboard: false, requests: false } })).body.show, { keyboard: false, requests: false });
    const c = await call("PUT", src, { name: "X0", show: { keyboard: true, requests: "yes", other: true } });
    assert.equal(c.status, 200, JSON.stringify(c.body));
    assert.equal(c.body.name, "X0");
    assert.deepEqual(c.body.show, { keyboard: true, requests: false });
    assert.equal(c.body.hint, before.hint);
    assert.ok(c.body.updatedAt >= before.updatedAt);
    assert.deepEqual(await reading(async (r) => r.show), { keyboard: true, requests: false });
    const d = await call("PUT", src, { show: { requests: true } });
    assert.deepEqual(d.body.show, { keyboard: true, requests: true });       // one switch leaves the other
    assert.equal(d.body.name, "X0");
    assert.equal((await call("PUT", src, { show: { keyboard: false } }, "team")).status, 403);
    assert.deepEqual((await call("PUT", src, { show: { keyboard: false, requests: false } })).body.show, { keyboard: false, requests: false });
  });

  await t.test("what the database has is looked up once per connection, and again when it is connected again", async () => {
    await sql(COPY, "create table public.cleanup_history (id bigint primary key)");
    assert.deepEqual((await call("GET", src)).body.missing, ["cleanup_history", "insight_calls"]);     // as it was when connected
    const again = await call("PUT", src, { url: url(COPY) });
    assert.deepEqual(again.body.missing, ["insight_calls"]);
    assert.equal(again.body.name, "X0");                  // connecting again keeps the name and the switches
    assert.equal(again.body.map.live, true);
  });

  await t.test("a connection saved under a Users tab is reused by its key, labelled by its company or app", async () => {
    db.prepare(`INSERT INTO companies (id, name, domain, local, account_id, color, created_at)
      VALUES ('tailzu', 'Tailzu', 'tailzu.space', 'hello', 'acc1', '#119977', 0)`).run();
    db.prepare("INSERT INTO addresses (id, company_id, local, label, created_at) VALUES (1, 'tailzu', 'hello', 'Hello', 0)").run();
    db.prepare(`INSERT INTO forms (company_id, address_id, name, key, app_id, app_name, key_enc, key_hint, admin_token, created_at, updated_at)
      VALUES ('tailzu', 1, 'Contact', 'k1', 'x0bot', 'X0 Bot app', 'x', 'x', 't', 0, 0)`).run();
    assert.equal((await call("PUT", "/api/sending/apps/x0bot/users/source", { url: url("sb"), kind: "supabase" })).status, 200);
    assert.equal((await call("PUT", "/api/sending/apps/other/users/source", { url: url("sb2"), kind: "supabase" })).status, 200);
    assert.equal((await call("PUT", "/api/companies/tailzu/users/source", { url: url(COPY), kind: "supabase" })).status, 200);

    const saved = await call("GET", `${src}/saved`);
    assert.equal(saved.status, 200);
    assert.deepEqual([...saved.body].sort((a: { key: string }, b: { key: string }) => a.key.localeCompare(b.key)), [
      { key: "company:tailzu", label: "Tailzu", hint: `${host()}/${COPY}` },
      { key: "other", label: "other", hint: `${host()}/sb2` },
      { key: "x0bot", label: "X0 Bot app", hint: `${host()}/sb` },
    ]);
    assert.doesNotMatch(JSON.stringify(saved.body), /postgresql:\/\//);

    // "sb" is shaped like a Supabase project with a profiles table, and has little else of X0 Bot's.
    const c = await call("PUT", src, { reuse: "x0bot" });
    assert.equal(c.status, 200, JSON.stringify(c.body));
    assert.equal(c.body.hint, `${host()}/sb`);
    // Shared, not copied: the string stays under its Users tab, and this connection only names it.
    assert.equal(c.body.shared, "X0 Bot app");
    assert.deepEqual({ ...(db.prepare("SELECT url_enc, link FROM insight_app").get() as object) }, { url_enc: "", link: "x0bot" });
    assert.ok(!c.body.missing.includes("profiles"));
    for (const table of ["bot_chat_turns", "token_uses", "you_spend", "code_jobs", "insight_manifest"]) assert.ok(c.body.missing.includes(table), table);
    assert.equal(c.body.map.live, false);
    assert.equal((await reading(async (r) => (await r.q<{ n: number }>("select count(*) as n from public.profiles"))[0]!.n)) > 0, true);

    // The checks are the same as for a pasted string, and a key that is not saved is said so.
    const refused = await call("PUT", src, { reuse: "other" });
    assert.equal(refused.status, 400);
    assert.match(refused.body.error, /it has no public\.profiles/);
    const none = await call("PUT", src, { reuse: "nobody" });
    assert.equal(none.status, 404);
    assert.match(none.body.error, /isn't there any more/);
    assert.equal((await call("GET", src)).body.hint, `${host()}/sb`);       // the failed tries left the connection alone
    assert.equal((await call("PUT", src, { reuse: "company:tailzu" })).body.hint, `${host()}/${COPY}`);
  });

  await t.test("disconnecting forgets the database and leaves the Users tabs their own connections", async () => {
    assert.deepEqual((await call("DELETE", src)).body, { ok: true });
    assert.deepEqual((await call("GET", src)).body, { connected: false });
    assert.equal(db.prepare("SELECT 1 FROM insight_app").get(), undefined);
    await assert.rejects(reading(async () => 1), /Connect X0 Bot's database first/);
    assert.equal((await call("GET", `${src}/saved`)).body.length, 3);
    for (const at of ["/api/sending/apps/x0bot/users/source", "/api/sending/apps/other/users/source", "/api/companies/tailzu/users/source"]) {
      assert.equal((await call("DELETE", at)).status, 200);
    }
  });

  await t.test("with nothing connected here, a Users tab's connection to the app's database is taken up by itself and shared", async () => {
    // Disconnected on purpose a moment ago: nothing is taken up, whatever a Users tab has.
    assert.equal((await call("PUT", "/api/companies/tailzu/users/source", { url: url(COPY), kind: "supabase" })).status, 200);
    assert.deepEqual((await call("GET", src)).body, { connected: false });
    // A dashboard where App insights was never disconnected by hand.
    db.prepare("DELETE FROM meta WHERE key = 'insight_left'").run();
    // "other" is no database of X0 Bot's and is passed over; the company's is, and is taken. A team member's visit does it too.
    assert.equal((await call("PUT", "/api/sending/apps/other/users/source", { url: url("sb2"), kind: "supabase" })).status, 200);
    const got = await call("GET", src, undefined, "team");
    assert.equal(got.status, 200, JSON.stringify(got.body));
    assert.deepEqual([got.body.connected, got.body.name, got.body.hint, got.body.shared], [true, "X0 Bot", `${host()}/${COPY}`, "Tailzu"]);
    assert.deepEqual(got.body.show, { keyboard: true, requests: true });
    assert.deepEqual({ ...(db.prepare("SELECT url_enc, link FROM insight_app").get() as object) }, { url_enc: "", link: "company:tailzu" });
    assert.equal(await reading(async (r) => r.has("bot_chat_turns")), true);

    // The database is changed in one place: a new connection under that Users tab, and App insights reads the new one.
    assert.equal((await call("PUT", "/api/companies/tailzu/users/source", { url: url("x0"), kind: "supabase" })).status, 200);
    assert.equal((await call("GET", src)).body.hint, `${host()}/x0`);
    assert.equal(await reading(async (r) => (await r.q<{ d: string }>("select current_database() as d"))[0]!.d), "x0");

    // The Users tab's connection removed: this one goes with it, and the one that is left is not the app's.
    assert.equal((await call("DELETE", "/api/companies/tailzu/users/source")).status, 200);
    const left = await call("GET", src);
    assert.equal(left.body.connected, false);
    assert.match(left.body.note, /^The connection saved for other's Users tab was tried and can't be used here\. That database doesn't look like X0 Bot's: it has no public\.profiles\.$/);
    assert.equal(db.prepare("SELECT 1 FROM insight_app").get(), undefined);
    await assert.rejects(reading(async () => 1), /Connect X0 Bot's database first/);
    assert.equal((await call("DELETE", "/api/sending/apps/other/users/source")).status, 200);
    assert.deepEqual((await call("GET", src)).body, { connected: false });       // nothing saved, nothing to say
  });
});
