// App insights' numbers: the overview, the pipelines, the models and the costs.
// What needs no database always runs (who may read them, what is said when
// something needs attention, how a purpose is filed). The rest runs when
// XM_TEST_PG names a Postgres the test may make databases on: it loads the
// small world of test/x0-fixture.sql afresh (its numbers hold on the day it is
// loaded) and checks each page against the facts in that file's header.
import { test } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import pg from "pg";
import { freshWorld } from "./x0World.ts";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "xm-stats-"));
process.env.DASHBOARD_SECRET = "test-secret-test-secret-test-secret-1234";
process.env.MAIL_DOMAIN = "mail.example.online";
process.env.DASHBOARD_URL = "http://localhost";
process.env.WEB_DIR = path.join(process.env.DATA_DIR, "no-web");

const { buildApp } = await import("../server/app.ts");
const { createOwner, login, COOKIE } = await import("../server/auth.ts");
const { addMember } = await import("../server/team.ts");
const { checkCatalog, catalogOf } = await import("../server/insights/catalog.ts");
const { alertsOf } = await import("../server/insights/overview.ts");
const { filer, monthStart, onMap, spanOf, listOf } = await import("../server/insights/use.ts");
type Manifest = import("../server/insights/types.ts").Manifest;
type Alert = import("../server/insights/types.ts").Alert;
type CatalogState = import("../server/insights/catalog.ts").CatalogState;
type CallTotal = import("../server/insights/use.ts").CallTotal;

const PASSWORD = "correct horse battery staple";
createOwner("owner@example.online", PASSWORD);
addMember({ email: "sam@example.online", password: PASSWORD, role: "team", canPeople: false });
addMember({ email: "pat@example.online", password: PASSWORD, role: "team", canPeople: true });
const app = await buildApp({ logger: false });
test.after(() => app.close());

const tokens = {
  owner: login("owner@example.online", PASSWORD, "127.0.0.1", "test")!.token,
  team: login("sam@example.online", PASSWORD, "127.0.0.1", "test")!.token,
  people: login("pat@example.online", PASSWORD, "127.0.0.1", "test")!.token,
};
const call = async (method: "GET" | "PUT" | "DELETE", url: string, body?: unknown, who: keyof typeof tokens | null = "owner") => {
  const r = await app.inject({ method, url, headers: { ...(who ? { cookie: `${COOKIE}=${tokens[who]}` } : {}), "x-xooteq": "1" }, ...(body ? { payload: body as object } : {}) });
  return { status: r.statusCode, body: r.json() as any };
};
const PAGES = ["overview", "pipelines", "models", "costs"] as const;
const page = async (name: (typeof PAGES)[number], days?: number | string, who: keyof typeof tokens = "owner") => {
  const r = await call("GET", `/api/insights/${name}${days === undefined ? "" : `?days=${days}`}`, undefined, who);
  assert.equal(r.status, 200, `${name}: ${JSON.stringify(r.body).slice(0, 300)}`);
  return r.body;
};

const SHIPPED = JSON.parse(fs.readFileSync(new URL("../server/insights/map.shipped.json", import.meta.url), "utf8")) as Manifest;
const DAY = 86_400_000;
const today = () => new Date().toISOString().slice(0, 10);
const sum = <T>(rows: T[], of: (x: T) => number) => rows.reduce((n, x) => n + of(x), 0);
/** Dollars as the fixture's header gives them, to four places. */
const d4 = (n: number) => Math.round(n * 1e4) / 1e4;
const d6 = (n: number) => Math.round(n * 1e6) / 1e6;

// ---- who may read them ------------------------------------------------------------------------

test("nobody reads the numbers without a login, and with nothing connected each page says so", async () => {
  for (const name of PAGES) {
    assert.equal((await call("GET", `/api/insights/${name}`, undefined, null)).status, 401, name);
    for (const who of ["owner", "team"] as const) {
      const r = await call("GET", `/api/insights/${name}?days=7`, undefined, who);
      assert.equal(r.status, 409, name);
      assert.deepEqual(r.body, { error: "Connect X0 Bot's database first." });
    }
  }
});

// ---- small things the pages stand on ----------------------------------------------------------

test("a window is whole UTC days ending today, and a month starts on its first", () => {
  const at = Date.UTC(2026, 11, 27, 8, 30);
  const w = spanOf(7, at);
  assert.deepEqual([w.days, w.first, w.today, w.list.length], [7, "2026-12-21", "2026-12-27", 7]);
  assert.equal(w.fromMs, Date.UTC(2026, 11, 21));
  assert.equal(monthStart(at), Date.UTC(2026, 11, 1));
  assert.equal(monthStart(at, 1), Date.UTC(2026, 10, 1));
  assert.equal(monthStart(Date.UTC(2027, 0, 3), 1), Date.UTC(2026, 11, 1));       // the month before January
  assert.deepEqual([listOf([]), listOf(["a"]), listOf(["a", "b"]), listOf(["a", "b", "c"]), listOf(["a", "b", "c", "d"], 2)], ["", "a", "a and b", "a, b and c", "a, b and 2 more"]);
});

/** A map small enough to read: one ladder with something behind its first model, one slot with a single model, a pool. */
const MAP: Manifest = {
  v: 1, app: "x0", name: "X0 Bot", version: "1.2.3", atMs: 0, usdInr: 88,
  areas: [{ id: "keyboard", name: "Keyboard", what: "", pipelines: [{ id: "k.d", name: "Dictation", what: "", steps: [
    { id: "write", name: "Write it up", what: "", kind: "text", slots: ["writer"], purposes: ["keybot", "Front.Diagram.*"] },
    { id: "say", name: "Say it", what: "", kind: "speech_out", slots: ["translate"], purposes: ["tts"] },
  ] }] }],
  slots: [
    { id: "writer", label: "The writer", how: "ladder", from: "default", models: [{ id: "openai/gpt-5.4-mini", via: "openrouter" }, { id: "anthropic/claude-haiku-5.5", via: "openrouter" }] },
    { id: "translate", label: "The app's translator", how: "ladder", from: "default", models: [{ id: "openai/gpt-5.4-mini", via: "openrouter" }] },
    { id: "tier:cheap", label: "Cheap tier", how: "ladder", from: "default", models: [{ id: "tencent/hy4-flash", via: "openrouter" }, { id: "anthropic/claude-haiku-5.5", via: "openrouter" }] },
  ],
  parts: [{ pattern: "^cinema\\.watch\\b", key: "f:watch", label: "Video checks" }, { pattern: "^cinema\\b", key: "f:cinema", label: "Cinema" }, { pattern: "^(", key: "f:broken", label: "Broken" }],
  prices: { sttUsdPerMinute: {}, ttsUsdPerMChars: 15, unlisted: { usdPerMIn: 3, usdPerMOut: 15 } },
  plans: { freeForAll: true, freeMonthUsd: 3, liteMonthUsd: 35, eliteMonthUsd: 450 },
  callLog: true,
};

test("a purpose is on the map by its name or under a step's '.*', whatever its case, and is filed by the first pattern that fits", () => {
  const known = onMap(MAP);
  assert.deepEqual(["keybot", "KeyBot", "tts", "front.diagram", "front.diagram.flow", "Front.Diagram.A.B"].map(known), [true, true, true, true, true, true]);
  assert.deepEqual(["keybot.more", "front.diagrams", "front", "experiment.new", ""].map(known), [false, false, false, false, false]);
  const file = filer(MAP);
  assert.deepEqual(file("cinema.watch.describe"), { key: "f:watch", label: "Video checks" });
  assert.deepEqual(file("Cinema.Plan"), { key: "f:cinema", label: "Cinema" });
  assert.deepEqual(file("stt"), { key: "f:other", label: "Other" });       // and a pattern that cannot be read files nothing
});

const state = (over: Partial<CatalogState>): CatalogState => ({ status: "live", expiresOn: null, name: null, goneSince: null, priceIn: null, priceOut: null, ...over });
const tries = (model: string, outcome: CallTotal["outcome"], status: number, calls: number): CallTotal =>
  ({ model, outcome, status, calls, fallbacks: 0, tokensIn: 0, tokensOut: 0, usd: 0, msTotal: 0, lastMs: 0 });

test("what needs attention is said in plain sentences, the most serious first", () => {
  const at = Date.UTC(2026, 11, 27, 8, 30);
  const alerts = alertsOf({
    map: { ...MAP, atMs: at - 3 * DAY - 3_600_000 }, mapLive: true, at,
    catalog: {
      "tencent/hy4-flash": state({ status: "gone", goneSince: Date.UTC(2026, 11, 22, 4) }),
      "openai/gpt-5.4-mini": state({ status: "retiring", expiresOn: "2027-01-16" }),
      "anthropic/claude-haiku-5.5": state({}),
    },
    week: [
      tries("tencent/hy4-flash", "gone", 404, 136), tries("tencent/hy4-flash", "ok", 0, 22),
      tries("anthropic/claude-haiku-5.5", "failed", 429, 18), tries("anthropic/claude-haiku-5.5", "timeout", 0, 4),
      tries("anthropic/claude-haiku-5.5", "ok", 0, 60), tries("anthropic/claude-haiku-5.5", "skipped", 0, 500),
      tries("openai/gpt-5.4-mini", "failed", 500, 9), tries("openai/gpt-5.4-mini", "ok", 0, 1),          // too few to call it failing
      tries("openai/gpt-6-luna", "timeout", 0, 12), tries("openai/gpt-6-luna", "ok", 0, 88),             // too small a share
    ],
    missing: ["insight_calls", "token_uses"],
  });
  assert.deepEqual(alerts.map((a: Alert) => `${a.level} ${a.kind} ${a.model ?? ""}`.trim()), [
    "error gone tencent/hy4-flash", "warn retiring openai/gpt-5.4-mini", "warn failing anthropic/claude-haiku-5.5", "warn quiet", "info setup",
  ]);
  const [gone, retiring, failing, quiet, setup] = alerts as [Alert, Alert, Alert, Alert, Alert];
  assert.equal(gone.title, "tencent/hy4-flash is no longer on the provider's list.");
  assert.equal(gone.detail, "It is named in Cheap tier. Calls there fall to the next model in line. It was first found missing on 22 December 2026. In the last 7 days 136 of its 158 tries got no answer.");
  assert.equal(gone.view, "models");
  assert.equal(retiring.title, "openai/gpt-5.4-mini will be taken off the provider's list on 16 January 2027.");
  assert.equal(retiring.detail, "That is in 20 days. It is named in The writer and The app's translator. Choose what replaces it before then.");
  // Skipped tries were never sent: they are no part of its tries.
  assert.equal(failing.title, "anthropic/claude-haiku-5.5 is failing: 22 of its 82 tries in the last 7 days got no answer.");
  assert.equal(failing.detail, "Mostly 429 from the provider, 18 times. It is named in The writer and Cheap tier.");
  assert.equal(quiet.title, "X0 Bot's server last published its map 3 days ago.");
  assert.match(quiet.detail, /every six hours while it runs, so the app's server may be down\. What is shown is as it was on 24 December 2026\./);
  assert.equal(setup.title, "X0 Bot's database is missing 2 tables this dashboard reads.");
  assert.equal(setup.detail, "Not there: insight_calls and token_uses. Their numbers read as zero until the app's database has them.");
  assert.equal(setup.view, "connect");
  for (const a of alerts as Alert[]) assert.doesNotMatch(a.title + a.detail, /—|undefined|NaN/);

  // The only model in a slot has nothing behind it; a map that is only the shipped copy is said as such, and no more.
  const alone = alertsOf({
    map: MAP, mapLive: false, at, week: [], missing: [],
    catalog: { "openai/gpt-5.4-mini": state({ status: "gone" }), "anthropic/claude-haiku-5.5": state({ status: "retiring", expiresOn: "2026-12-28" }) },
  }) as Alert[];
  assert.deepEqual(alone.map((a) => `${a.level} ${a.kind}`), ["error gone", "warn retiring", "info quiet"]);
  assert.equal(alone[0]!.detail, "It is named in The writer and The app's translator. Nothing is behind it in The app's translator, so calls there fail until another model is set. Elsewhere calls fall to the next model in line.");
  assert.match(alone[1]!.detail, /^That is tomorrow\./);
  assert.equal(alone[2]!.title, "The pipelines shown are the copy this dashboard ships with.");
  assert.match(alone[2]!.detail, /has not published its own map/);

  // A pool is picked from, so models in one that the provider does not list are said once for the pool, quietly: nothing fails.
  const pool = alertsOf({
    map: { ...MAP, atMs: at - 3_600_000, slots: [...MAP.slots, { id: "cinema:video", label: "Video models", how: "pool", from: "default", models: [{ id: "a/one", via: "openrouter" }, { id: "b/two", via: "openrouter" }, { id: "c/three", via: "openrouter" }] }] },
    mapLive: true, at, week: [], missing: [],
    catalog: { "a/one": state({ status: "gone" }), "b/two": state({ status: "gone" }), "c/three": state({}) },
  }) as Alert[];
  assert.deepEqual(pool.map((a) => `${a.level} ${a.kind}`), ["info gone"]);
  assert.equal(pool[0]!.title, "2 models of the 3 in Video models are not on the provider's list.");
  assert.equal(pool[0]!.detail, "a/one, b/two. The app picks from the ones that are there, so nothing fails. Take them off its list, or check the names.");
  assert.equal(pool[0]!.model, undefined);

  // A map published an hour ago, every model live, every table there: nothing to say.
  assert.deepEqual(alertsOf({ map: { ...MAP, atMs: at - 3_600_000 }, mapLive: true, at, week: [tries("openai/gpt-6-luna", "ok", 0, 5)], missing: [], catalog: { "openai/gpt-6-luna": state({}) } }), []);
});

// ---- against the small world ------------------------------------------------------------------

const PG = process.env.XM_TEST_PG;

/** One statement in a world, as the test's own login, outside the dashboard. */
async function sql(url: string, text: string, params: unknown[] = []): Promise<pg.QueryResult> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try { return await c.query(text, params); } finally { await c.end(); }
}

const LIST = JSON.parse(fs.readFileSync(new URL("./openrouter-models.json", import.meta.url), "utf8")) as
  { data: { id: string; name: string; pricing: { prompt: string; completion: string }; expiration_date: string | null }[] };
const GONE = "tencent/hy4-flash", RETIRING = "google/gemini-3.8-flash";
const retiresOn = () => new Date(Date.now() + 20 * DAY).toISOString().slice(0, 10);

/**
 * OpenRouter for this world: its list as the test file has it, with every other model the shipped map names added as
 * live (so only the two below are news), one model taken off, and one given a date twenty days out.
 */
const provider = (async () => {
  const have = new Set(LIST.data.map((m) => m.id));
  const rest = SHIPPED.slots.flatMap((s) => s.models).filter((m) => m.via === "openrouter" && !have.has(m.id))
    .map((m) => ({ id: m.id, name: m.id, pricing: { prompt: "0.000001", completion: "0.000002" }, expiration_date: null }));
  const data = [...LIST.data, ...rest].filter((m) => m.id !== GONE).map((m) => (m.id === RETIRING ? { ...m, expiration_date: retiresOn() } : m));
  return new Response(JSON.stringify({ data }), { status: 200, headers: { "content-type": "application/json" } });
}) as typeof fetch;

test("against the small world of the fixture", { skip: !PG && "XM_TEST_PG not set" }, async (t) => {
  const world = await freshWorld();
  t.after(async () => {
    await call("DELETE", "/api/insights/source");
    await world.drop();
  });
  const c = await call("PUT", "/api/insights/source", { url: world.url });
  assert.equal(c.status, 200, JSON.stringify(c.body));
  assert.deepEqual(c.body.missing, []);
  assert.equal(c.body.map.live, false);
  assert.equal((await checkCatalog(provider)).error, null);

  await t.test("the overview: people, asks and dollars as the world has them, one point a day", async () => {
    const o = await page("overview");       // 30 days unless asked
    // Farid's account is deleted: 59 people, 42 of them onboarded. Six pay; the sandbox, test and expired ones do not.
    assert.deepEqual(o.people, { total: 59, new7: 3, new30: 15, active1: 5, active7: 24, active30: 41, onboarded: 42, paying: 6 });
    // An ask is a turn of theirs in a chat or a use of the keyboard: 11 + 4 today, 252 + 145 in the 30 days. The deleted keyboard row is not one.
    assert.deepEqual(o.asks, { today: 15, window: 397 });
    // 12,944 paise of answers, 6,070 of Xode's jobs, 0.1625 dollars of calls: 2.3232 at 88 rupees.
    assert.equal(o.cost.window, d6(12944 / 8800 + 6070 / 8800 + 0.1625));
    assert.equal(d4(o.cost.window), 2.3232);
    assert.equal(o.cost.today, d6((74 + 310) / 8800));
    const month = new Date(monthStart(Date.now())).toISOString();
    const inMonth = (await sql(world.url, `select
      coalesce((select sum(paise) from public.you_spend where at >= $1), 0) / 8800.0
      + coalesce((select sum(spent_paise) from public.code_jobs where updated_at >= $1), 0) / 8800.0
      + coalesce((select sum(cost_usd) from public.plan_calls where ring_at_ms >= extract(epoch from $1::timestamptz) * 1000), 0) as usd`, [month])).rows[0].usd;
    assert.equal(o.cost.month, d6(Number(inMonth)));

    assert.equal(o.daily.length, 30);
    assert.deepEqual(o.daily.map((p: { day: string }) => p.day), spanOf(30).list);
    assert.equal(o.daily.at(-1).day, today());
    assert.deepEqual(Object.keys(o.daily[0]).sort(), ["active", "asks", "day", "joined", "usd"]);
    assert.equal(sum(o.daily, (p: any) => p.joined), 15);
    assert.equal(sum(o.daily, (p: any) => p.asks), 397);
    assert.ok(Math.abs(sum(o.daily, (p: any) => p.usd) - o.cost.window) < 1e-4);
    assert.deepEqual([o.daily.at(-1).joined, o.daily.at(-1).active, o.daily.at(-1).asks, o.daily.at(-1).usd], [0, 5, 15, o.cost.today]);
    for (const p of o.daily) assert.ok([p.joined, p.active, p.asks, p.usd].every((n: unknown) => typeof n === "number" && Number.isFinite(n) && n >= 0));

    // The parts add up to the whole, the busiest first; the keyboard's 145 rows are Keylessbord's.
    assert.equal(sum(o.parts, (p: any) => p.asks), 397);
    assert.ok(Math.abs(sum(o.parts, (p: any) => p.usd) - o.cost.window) < 1e-4);
    assert.equal(o.parts[0].key, "talk");
    assert.deepEqual(o.parts.map((p: any) => p.asks), [...o.parts.map((p: any) => p.asks)].sort((a: number, b: number) => b - a));
    const part = (key: string) => o.parts.find((p: any) => p.key === key);
    assert.deepEqual([part("keybot").label, part("keybot").asks], ["Keylessbord", 145]);
    assert.equal(part("bots").label, "Their own bots");
    // Xode's jobs are Xode's cost: its own answers on the meter, and the jobs' 6,070 paise.
    assert.ok(part("code").usd > 6070 / 8800);
    // Nudj carries its phone calls.
    assert.ok(part("plan").usd > 0.1625);
    assert.deepEqual(o.server, { mapLive: false, mapAtMs: null, version: SHIPPED.version });
    assert.ok(Math.abs(o.at - Date.now()) < 60_000);
  });

  await t.test("the overview says a model is gone, another is going, and that the map is the shipped copy", async () => {
    const { alerts } = await page("overview");
    assert.deepEqual(alerts.map((a: Alert) => `${a.level} ${a.kind} ${a.model ?? ""}`.trim()), [`error gone ${GONE}`, `warn retiring ${RETIRING}`, "info quiet"]);
    const [gone, retiring, quiet] = alerts as [Alert, Alert, Alert];
    assert.equal(gone.title, "tencent/hy4-flash is no longer on the provider's list.");
    // First in two ladders, with the next model taking its calls: 136 of the week's 158 tries were refused.
    assert.match(gone.detail, /^It is named in Cheap tier and Indian languages tier\. Calls there fall to the next model in line\. It was first found missing on \d+ \w+ \d{4}\. In the last 7 days 136 of its 158 tries got no answer\.$/);
    assert.match(retiring.title, /^google\/gemini-3\.8-flash will be taken off the provider's list on \d+ \w+ \d{4}\.$/);
    assert.match(retiring.detail, /^That is in 20 days\. It is named in .+\. Choose what replaces it before then\.$/);
    assert.equal(quiet.title, "The pipelines shown are the copy this dashboard ships with.");
    // The 429s were nine days ago and the timeouts are few: nothing is said to be failing this week.
    assert.ok(!alerts.some((a: Alert) => a.kind === "failing" || a.kind === "setup"));
  });

  await t.test("the overview by window: a day, a week, ninety days, and anything else is the next window up", async () => {
    const day = await page("overview", 1);
    assert.deepEqual([day.daily.length, day.asks.window, day.cost.window], [1, 15, day.cost.today]);
    const week = await page("overview", 7);
    assert.equal(week.daily.length, 7);
    assert.equal(week.asks.window, 65 + 38);
    assert.equal(week.cost.window, d6(4832 / 8800 + 970 / 8800 + 0.0612));
    assert.equal(sum(week.daily, (p: any) => p.joined), 3);
    // Everything this world ever did is inside ninety days.
    const all = await page("overview", 90);
    assert.equal(all.daily.length, 90);
    assert.equal(all.asks.window, 411 + 249);
    assert.equal(all.cost.window, d6(15190 / 8800 + 6770 / 8800 + 0.241));
    assert.deepEqual(Object.fromEntries(all.parts.map((p: any) => [p.label, p.asks])),
      { Talk: 338, Keylessbord: 249, Nudj: 20, "Their own bots": 13, Chamen: 12, Babbl: 10, Kutt: 9, Xode: 9, Meetings: 0 });
    // Fifty of the 51 who ever asked did it in Talk; the two bots people made have one person each.
    assert.equal(all.parts.find((p: any) => p.key === "bots").people, 2);
    // What does not depend on the window does not move with it.
    for (const o of [day, week, all]) assert.deepEqual([o.people, o.cost.today, o.asks.today], [all.people, all.cost.today, 15]);
    assert.equal((await page("overview", 14)).daily.length, 30);
    assert.equal((await page("overview", "soon")).daily.length, 30);
  });

  await t.test("the pipelines: the map, what each purpose did, each model's standing, and what ran off the map", async () => {
    const p = await page("pipelines");
    assert.deepEqual([p.live, p.days], [false, 30]);
    assert.deepEqual(p.map, SHIPPED);
    assert.deepEqual(Object.keys(p).sort(), ["days", "live", "map", "models", "offMap", "use"]);
    // The 429 burst was the keyboard's writer: 274 tries, 18 refused.
    assert.equal(p.use.keybot.calls, 274);
    assert.equal(p.use.keybot.failed, 18);
    assert.ok(p.use.keybot.usd > 0 && p.use.keybot.tokensIn > 0 && p.use.keybot.tokensOut > 0);
    // Ask: 62 in the log, 7 of them skipped and so no call at all; 5 refused with a 503.
    assert.deepEqual([p.use.ask.calls, p.use.ask.failed], [55, 5]);
    // 171 tries in the 30 days got no answer, and the log's dollars are all there.
    assert.equal(sum(Object.values(p.use), (u: any) => u.failed), 171);
    assert.equal(d6(sum(Object.values(p.use), (u: any) => u.usd)), 4.386939);
    // A purpose the call log never saw is still known from the token log: answered calls, no failures, no dollars.
    assert.equal(p.use["front.code_answer"].failed, 0);
    assert.equal(p.use["front.code_answer"].usd, 0);
    assert.ok(p.use["front.code_answer"].calls > 0 && p.use["front.code_answer"].tokensIn > 0);
    // The log's 22 purposes: 2,046 tries, less the 7 that were skipped.
    const logged = (await sql(world.url, "select distinct purpose from public.insight_calls")).rows.map((x: { purpose: string }) => x.purpose);
    assert.equal(logged.length, 22);
    assert.equal(sum(logged, (name: string) => p.use[name].calls), 2046 - 7);

    // 'experiment.new' is on no step. Nor is 'stt.live': the shipped map's live hearing steps name no purpose.
    assert.deepEqual(p.offMap, [{ purpose: "stt.live", calls: 103 }, { purpose: "experiment.new", calls: 12 }]);

    assert.deepEqual(p.models[GONE], { status: "gone", expiresOn: null });
    assert.deepEqual(p.models[RETIRING], { status: "retiring", expiresOn: retiresOn() });
    assert.deepEqual(p.models["anthropic/claude-haiku-5.5"], { status: "live", expiresOn: null });
    assert.deepEqual(p.models["nova-2"], { status: "unchecked", expiresOn: null });       // Deepgram's own: its list is not read
    assert.deepEqual(Object.keys(p.models).sort(), [...new Set(SHIPPED.slots.flatMap((s) => s.models.map((m) => m.id)))].sort());

    const week = await page("pipelines", 7);
    assert.equal(week.days, 7);
    assert.equal(sum(Object.values(week.use), (u: any) => u.failed), 144);
    assert.deepEqual(week.offMap.map((x: any) => x.purpose), ["stt.live", "experiment.new"]);
    assert.equal(week.offMap[1].calls, 12);
  });

  await t.test("the models: how each one's tries ended, day by day, and the latest failures", async () => {
    const m = await page("models");       // 7 days unless asked
    assert.deepEqual([m.days, m.callLog, m.since], [7, true, null]);
    assert.ok(m.catalog.checkedAt > 0);
    assert.equal(m.catalog.error, null);
    const of = (id: string, from = m) => from.models.find((x: any) => x.id === id);
    assert.equal(m.models.length, new Set(SHIPPED.slots.flatMap((s) => s.models.map((x) => x.id))).size);
    assert.ok(m.models.every((x: any) => x.configured));

    // Gone since day D-5: 22 answers on D-6, then 136 refusals with a 404 and not one answer.
    const hy4 = of(GONE);
    assert.equal(m.models[0].id, GONE);       // trouble first
    assert.deepEqual([hy4.status, hy4.via, hy4.configured, hy4.calls, hy4.ok, hy4.failed, hy4.failRate], ["gone", "openrouter", true, 158, 22, 136, 0.8608]);
    assert.ok(hy4.goneSince > 0);
    assert.deepEqual(hy4.byOutcome, { gone: 136, ok: 22 });
    assert.deepEqual(hy4.statuses, { "404": 136 });
    assert.deepEqual(hy4.usedBy, [{ slot: "tier:cheap", label: "Cheap tier", position: 0, how: "ladder" }, { slot: "tier:indic", label: "Indian languages tier", position: 0, how: "ladder" }]);
    assert.ok(hy4.steps.length > 5 && hy4.steps.every((s: string) => s.split(" · ").length === 3));
    assert.equal(new Set(hy4.steps).size, hy4.steps.length);
    assert.deepEqual(hy4.daily.map((p: any) => p.day), spanOf(7).list);
    assert.deepEqual(hy4.daily[0], { day: spanOf(7).first, ok: 22, failed: 0 });
    assert.deepEqual([sum(hy4.daily.slice(1), (p: any) => p.ok), sum(hy4.daily.slice(1), (p: any) => p.failed)], [0, 136]);
    assert.ok(hy4.daily.slice(1).every((p: any) => p.failed > 0));
    assert.ok(hy4.lastFailMs > Date.now() - DAY && hy4.avgMs > 0);
    // The next model in line answered every one of them, as a second choice.
    assert.equal(of("deepseek/deepseek-v4.1-flash-1017").fallbacks, 136);
    assert.equal(of("deepseek/deepseek-v4.1-flash-1017").failRate, 0);
    assert.deepEqual([of(RETIRING).status, of(RETIRING).expiresOn], ["retiring", retiresOn()]);
    assert.deepEqual([of("anthropic/claude-haiku-5.5").name, of("anthropic/claude-haiku-5.5").priceIn, of("anthropic/claude-haiku-5.5").priceOut], ["Anthropic: Claude Haiku 5.5", 0.1, 0.5]);
    // A model nobody called this week: on the map, nothing to say of its tries, and no days sent for it.
    const quiet = of("z-ai/glm-5.3-flash");
    assert.deepEqual([quiet.calls, quiet.failed, quiet.failRate, quiet.avgMs, quiet.lastFailMs, quiet.usd], [0, 0, null, null, null, 0]);
    assert.deepEqual(quiet.daily, []);
    assert.ok(m.models.every((x: any) => x.usedBy.every((u: any) => ["ladder", "pool", "together"].includes(u.how))));
    // The week: 586 tries, 144 with no answer (136 gone, 5 + 1 timeouts, 2 refused videos).
    assert.deepEqual([sum(m.models, (x: any) => x.calls), sum(m.models, (x: any) => x.failed)], [586, 144]);
    assert.deepEqual([of("anthropic/claude-sonnet-5.5").byOutcome.timeout, of("openai/gpt-6.1-sol").byOutcome.timeout, of("google/veo-3.1").statuses["400"]], [5, 1, 2]);

    // The latest failures, newest first: none of them an answer or a try the person stopped.
    assert.ok(m.failures.length > 0 && m.failures.length <= 100);
    assert.deepEqual(Object.keys(m.failures[0]).sort(), ["calls", "day", "door", "model", "outcome", "purpose", "status", "lastMs"].sort());
    assert.deepEqual([m.failures[0].day, m.failures[0].model, m.failures[0].outcome, m.failures[0].status], [today(), GONE, "gone", 404]);
    assert.ok(m.failures.every((f: any) => !["ok", "stopped"].includes(f.outcome)));
    assert.ok(m.failures.every((f: any, i: number) => i === 0 || f.lastMs <= m.failures[i - 1].lastMs));
    assert.equal(sum(m.failures, (f: any) => f.calls), 144);

    // What the app kept before the log: one Xode job this week ended for want of a model; cinema's own record.
    assert.deepEqual([m.other.jobsNoModel, m.other.asksNoModel, m.other.cinema.length], [1, 0, 5]);
    assert.deepEqual(m.other.cinema.find((x: any) => x.model === "google/veo-3.1"), { model: "google/veo-3.1", work: "take", checks: 60, passes: 49, refused: 5, updatedAt: m.other.cinema.find((x: any) => x.model === "google/veo-3.1").updatedAt });
    assert.match(m.other.cinema[0].updatedAt, /^\d{4}-\d\d-\d\dT/);

    // Thirty days: the 429 burst, the 503s and the skipped tries, every timeout.
    const month = await page("models", 30);
    assert.deepEqual([month.days, month.callLog, month.since], [30, true, null]);
    assert.equal(sum(month.models, (x: any) => x.failed), 171);
    assert.equal(sum(month.models, (x: any) => x.calls), 2046 - 7);
    const mini = of("openai/gpt-5.4-mini", month);
    assert.deepEqual([mini.byOutcome.failed, mini.statuses, mini.failed], [18, { "429": 18 }, 18]);
    assert.deepEqual(month.models.filter((x: any) => x.statuses["429"]).map((x: any) => x.id), ["openai/gpt-5.4-mini"]);       // the only 429 anywhere
    const luna = of("openai/gpt-6-luna", month);
    assert.deepEqual([luna.byOutcome, luna.calls, luna.failed, luna.statuses], [{ ok: 50, failed: 5, skipped: 7 }, 55, 5, { "503": 5 }]);
    assert.deepEqual([of("anthropic/claude-sonnet-5.5", month).byOutcome.timeout, of("anthropic/claude-sonnet-5.5", month).byOutcome.stopped], [6, 1]);
    assert.deepEqual([of("openai/gpt-6.1-sol", month).byOutcome.timeout, of("openai/gpt-6.1-sol", month).fallbacks], [1, 6]);
    assert.equal(of("anthropic/claude-haiku-5.5", month).fallbacks, 30);
    assert.deepEqual([of(GONE, month).byOutcome.stopped, of("google/gemini-3.1-flash-lite", month).byOutcome.invalid, of("deepseek/deepseek-v4.1-flash-1017", month).byOutcome.empty], [2, 2, 1]);
    assert.equal(d6(sum(month.models, (x: any) => x.usd)), 4.386939);
    assert.equal(month.failures.length, 46);       // every row that was not an answer or stopped: 36 gone, and 10 of the rest
    assert.equal(sum(month.failures, (f: any) => f.calls), 171 + 7);
    assert.deepEqual([month.other.jobsNoModel, month.other.asksNoModel], [2, 1]);

    // The log began 29 days ago: a longer window says since when.
    const long = await page("models", 90);
    assert.deepEqual([long.days, long.callLog, long.since], [90, true, spanOf(30).first]);
    assert.equal(of(GONE, long).daily.length, 90);
  });

  await t.test("the costs: by day and source, by part, by model, by task, by person, and who pays", async () => {
    const k = await page("costs");
    assert.deepEqual([k.days, k.usdInr, k.freeForAll], [30, 88, true]);
    assert.deepEqual(Object.keys(k).sort(), ["byModel", "byPart", "byTask", "daily", "days", "freeForAll", "notCounted", "paying", "speech", "topPeople", "totals", "usdInr"]);
    const o = await page("overview");
    assert.deepEqual([k.totals.today, k.totals.month, k.totals.window], [o.cost.today, o.cost.month, o.cost.window]);
    assert.equal(k.totals.window, 2.323182);
    assert.equal(k.totals.perActivePerson, d6(k.totals.window / 41));
    const months = (await sql(world.url, `select
      coalesce((select sum(paise) from public.you_spend where at >= $1 and at < $2), 0) / 8800.0
      + coalesce((select sum(spent_paise) from public.code_jobs where updated_at >= $1 and updated_at < $2), 0) / 8800.0
      + coalesce((select sum(cost_usd) from public.plan_calls where ring_at_ms >= extract(epoch from $1::timestamptz) * 1000
          and ring_at_ms < extract(epoch from $2::timestamptz) * 1000), 0) as usd`,
      [new Date(monthStart(Date.now(), 1)).toISOString(), new Date(monthStart(Date.now())).toISOString()])).rows[0].usd;
    assert.equal(k.totals.lastMonth, d6(Number(months)));

    // 1.4709 of answers, 0.6898 of Xode's jobs, 0.1625 of calls.
    assert.deepEqual(k.daily.map((p: any) => p.day), spanOf(30).list);
    assert.deepEqual([d4(sum(k.daily, (p: any) => p.answers)), d4(sum(k.daily, (p: any) => p.xode)), d4(sum(k.daily, (p: any) => p.calls))], [1.4709, 0.6898, 0.1625]);
    assert.deepEqual(k.daily.at(-1), { day: today(), answers: d6(74 / 8800), xode: d6(310 / 8800), calls: 0 });

    assert.ok(Math.abs(sum(k.byPart, (p: any) => p.usd) - k.totals.window) < 1e-4);
    assert.deepEqual(k.byPart.map((p: any) => p.usd), [...k.byPart.map((p: any) => p.usd)].sort((a: number, b: number) => b - a));
    assert.deepEqual(k.byPart.map((p: any) => [p.key, p.label, p.usd]), o.parts.filter((p: any) => p.usd > 0).sort((a: any, b: any) => b.usd - a.usd).map((p: any) => [p.key, p.label, p.usd]));
    assert.equal(k.byPart[0].label, "Kutt");       // Meera's films

    // The call log covers the 30 days: the provider's own charge by model, and by task as the app files purposes.
    assert.ok(k.byModel.length === 14 && k.byModel.every((x: any) => x.exact === true));
    assert.equal(d6(sum(k.byModel, (x: any) => x.usd)), 4.386939);
    assert.equal(sum(k.byModel, (x: any) => x.calls), 2046 - 7);
    assert.equal(k.byModel[0].model, "anthropic/claude-sonnet-5.5");
    assert.equal(k.byModel.find((x: any) => x.model === GONE).calls, 534 + 136 + 2);
    assert.ok(k.byTask.every((x: any) => x.exact === true));
    assert.equal(d6(sum(k.byTask, (x: any) => x.usd)), 4.386939);
    assert.equal(sum(k.byTask, (x: any) => x.calls), 2046 - 7);
    assert.deepEqual(k.byTask.find((x: any) => x.key === "f:keybot"), { key: "f:keybot", label: "Keylessbord", calls: 274, tokensIn: k.byTask.find((x: any) => x.key === "f:keybot").tokensIn, tokensOut: k.byTask.find((x: any) => x.key === "f:keybot").tokensOut, usd: k.byTask.find((x: any) => x.key === "f:keybot").usd, exact: true });
    assert.equal(k.byTask.find((x: any) => x.key === "f:other").label, "Other");       // speech, and 'experiment.new'

    // Meera cost most: 9,829 paise of the 30 days are hers.
    assert.equal(k.topPeople.length, 10);
    assert.deepEqual(k.topPeople[0], { id: "5416b3e6-d96c-c2ec-aa91-a799f2caff80", name: "Meera Iyer", email: "meera@example.com", usd: d6(9829 / 8800) });
    assert.equal(k.topPeople[1].name, "Vikram Nair");       // his own 130 paise and his jobs
    assert.deepEqual(k.topPeople.map((p: any) => p.usd), [...k.topPeople.map((p: any) => p.usd)].sort((a: number, b: number) => b - a));
    // 14 of Asha's paise were really used by u1, on her plan: they are u1's here.
    assert.equal(k.topPeople.find((p: any) => p.email === "asha@example.com").usd, d6((493 - 14) / 8800));

    assert.deepEqual(k.paying, [
      { source: "store", plan: "x0_elite_monthly", people: 2 }, { source: "store", plan: "x0_lite_monthly", people: 2 },       // Google Play's ":monthly" is no part of the plan
      { source: "razorpay", plan: "plan_FxEliteWorld", people: 1 }, { source: "razorpay", plan: "plan_FxLiteIN", people: 1 },
    ]);
    assert.equal(sum(k.paying, (p: any) => p.people), o.people.paying);
    assert.equal(k.notCounted.length, 6);
    for (const line of k.notCounted) assert.match(line, /^[A-Z][^—]+\.$/);
    assert.ok(k.speech.minutes > 0 && k.speech.requests > 0 && k.speech.usdEstimate > 0);
  });

  await t.test("the costs over ninety days: tokens at list price where the call log does not reach, and all the speech", async () => {
    const k = await page("costs", 90);
    assert.equal(k.totals.window, d6(15190 / 8800 + 6770 / 8800 + 0.241));
    assert.equal(k.totals.perActivePerson, d6(k.totals.window / 51));
    assert.equal(k.daily.length, 90);
    // By model the log still has the provider's charge for the days it has; by task it would only be part of the story.
    assert.ok(k.byModel.every((x: any) => x.exact === true));
    assert.ok(k.byTask.length > 0 && k.byTask.every((x: any) => x.exact === false));
    assert.equal(sum(k.byTask, (x: any) => x.calls), 779);
    // Xode's eight jobs are one line, not eight.
    assert.deepEqual(k.byTask.filter((x: any) => /job/.test(x.key)).map((x: any) => [x.key, x.label, x.calls]), [["jobs", "Xode jobs", 35]]);
    assert.deepEqual([k.byTask.find((x: any) => x.key === "f:talk").label, k.byTask.find((x: any) => x.key === "f:talk").calls], ["Talk", 251]);
    // Each model's tokens at its list price; one the list never had (the gone one) at the map's price for the unlisted.
    const used = (await sql(world.url, "select model, sum(tokens_in)::float8 as tin, sum(tokens_out)::float8 as tout from public.token_uses group by 1")).rows as { model: string; tin: number; tout: number }[];
    const listed = catalogOf(used.map((u) => u.model));
    assert.equal(listed[GONE]!.priceIn, null);
    const expected = sum(used, (u) => (u.tin * (listed[u.model]!.priceIn ?? 3) + u.tout * (listed[u.model]!.priceOut ?? 15)) / 1e6);
    assert.ok(Math.abs(sum(k.byTask, (x: any) => x.usd) - expected) < 1e-4, `${sum(k.byTask, (x: any) => x.usd)} against ${expected}`);
    // 738 seconds heard for Ask and 1,130.958 for dictation, in 228 requests; typing is not speech. Priced at the dearest
    // engine that hears a recording (0.003 dollars a minute), as an estimate.
    assert.deepEqual(k.speech, { minutes: 31.15, requests: 228, usdEstimate: d6(((738 + 1130.958) / 60) * 0.003) });
  });

  await t.test("a team member reads all four, and is told who cost most only if the People pages are open to them", async () => {
    for (const name of PAGES) {
      const mine = await page(name, 7, "team");
      const theirs = await page(name, 7, "owner");
      assert.deepEqual(Object.keys(mine).sort(), Object.keys(theirs).sort(), name);
    }
    const [sam, pat, own] = [await page("costs", 30, "team"), await page("costs", 30, "people"), await page("costs", 30, "owner")];
    assert.deepEqual(pat.topPeople, own.topPeople);
    assert.deepEqual(sam.topPeople, own.topPeople.map((p: any) => ({ ...p, name: null, email: null })));
    assert.doesNotMatch(JSON.stringify(sam), /@example\.com|Meera|Vikram/);
    assert.deepEqual({ ...sam, topPeople: 0 }, { ...own, topPeople: 0 });
    // Nothing a person wrote is in any of them.
    for (const name of PAGES) assert.doesNotMatch(JSON.stringify(await page(name, 90)), /NEVER-SHOWN|DELETED-|Jaipur/);
  });

  await t.test("a model that starts failing is said so, a model off the map is listed, and a quiet server is noticed", async () => {
    // Today: the writer's first choice is refused 30 times; two models the map does not name are called.
    await sql(world.url, `insert into public.insight_calls (day, door, purpose, model, outcome, status, calls, last_ms) values
      (current_date, 'writer', 'keybot', 'openai/gpt-5.4-mini', 'failed', 529, 30, $1),
      (current_date, 'brain', 'talk.reply', 'acme/new-model', 'ok', 0, 3, $1),
      (current_date, 'speech', 'stt', 'whisper-9', 'timeout', 0, 2, $1)`, [Date.now()]);
    // And the app's server published its own map three days ago, then went quiet.
    const published = { ...SHIPPED, version: "9.9.9", atMs: Date.now() - 3 * DAY - 60_000 };
    await sql(world.url, "insert into public.insight_manifest (app, body, at_ms) values ('x0', $1, $2)", [JSON.stringify(published), published.atMs]);

    const o = await page("overview");
    assert.deepEqual(o.server, { mapLive: true, mapAtMs: published.atMs, version: "9.9.9" });
    assert.deepEqual(o.alerts.map((a: Alert) => `${a.level} ${a.kind} ${a.model ?? ""}`.trim()),
      [`error gone ${GONE}`, `warn retiring ${RETIRING}`, "warn failing openai/gpt-5.4-mini", "warn quiet"]);
    const failing = o.alerts[2] as Alert;
    assert.equal(failing.title, "openai/gpt-5.4-mini is failing: 30 of its 94 tries in the last 7 days got no answer.");
    assert.match(failing.detail, /^Mostly 529 from the provider, 30 times\. It is named in /);
    assert.equal((o.alerts[3] as Alert).title, "X0 Bot's server last published its map 3 days ago.");
    assert.equal((await page("pipelines")).live, true);

    const m = await page("models");
    const of = (id: string) => m.models.find((x: any) => x.id === id);
    assert.deepEqual([of("acme/new-model").configured, of("acme/new-model").via, of("acme/new-model").calls, of("acme/new-model").usedBy, of("acme/new-model").steps], [false, "openrouter", 3, [], []]);
    assert.deepEqual([of("whisper-9").configured, of("whisper-9").via, of("whisper-9").status, of("whisper-9").failed, of("whisper-9").failRate], [false, "openai", "unchecked", 2, 1]);
    assert.equal(m.models.filter((x: any) => !x.configured).length, 2);
    assert.deepEqual([m.failures[0].lastMs >= m.failures[1].lastMs, m.failures.slice(0, 2).map((f: any) => f.model).sort()], [true, ["openai/gpt-5.4-mini", "whisper-9"]]);
  });
});

test("against a database that lacks the call log, and then the token log too", { skip: !PG && "XM_TEST_PG not set" }, async (t) => {
  const world = await freshWorld();
  t.after(async () => {
    await call("DELETE", "/api/insights/source");
    await world.drop();
  });
  await sql(world.url, "drop table public.insight_calls");
  const c = await call("PUT", "/api/insights/source", { url: world.url });
  assert.equal(c.status, 200, JSON.stringify(c.body));
  assert.deepEqual(c.body.missing, ["insight_calls"]);
  assert.equal((await checkCatalog(provider)).error, null);

  await t.test("without the call log the token log still tells which models answered, and nothing is said of failures", async () => {
    const m = await page("models", 30);
    assert.deepEqual([m.callLog, m.since, m.failures], [false, null, []]);
    // 478 answered calls in the 30 days, each a row of the token log.
    assert.equal(sum(m.models, (x: any) => x.calls), 478);
    assert.equal(sum(m.models, (x: any) => x.ok), 478);
    assert.ok(m.models.every((x: any) => x.failed === 0 && x.failRate === null && x.usd === 0 && x.avgMs === null && x.lastFailMs === null));
    const hy4 = m.models.find((x: any) => x.id === GONE);
    assert.ok(hy4.calls > 0 && hy4.tokensIn > 0 && hy4.tokensOut > 0);
    assert.deepEqual(hy4.byOutcome, { ok: hy4.calls });
    assert.equal(sum(hy4.daily, (p: any) => p.ok), hy4.calls);
    assert.deepEqual([hy4.daily.length, hy4.daily.at(-1).day, hy4.daily.at(-1).ok], [30, today(), 0]);       // the token log names the next model from D-5 on
    assert.deepEqual([m.other.jobsNoModel, m.other.asksNoModel], [2, 1]);       // the older signs are still there

    const p = await page("pipelines", 30);
    assert.equal(sum(Object.values(p.use), (u: any) => u.calls), 478);
    assert.ok(Object.values(p.use).every((u: any) => u.failed === 0 && u.usd === 0));
    assert.deepEqual(p.offMap, []);

    const k = await page("costs", 30);
    assert.equal(k.totals.window, 2.323182);       // the money comes from the meter, not the log
    assert.ok(k.byModel.length > 0 && k.byModel.every((x: any) => x.exact === false && x.usd > 0));
    assert.equal(sum(k.byModel, (x: any) => x.calls), 478);
    assert.ok(k.byTask.every((x: any) => x.exact === false));
    assert.ok(Math.abs(sum(k.byModel, (x: any) => x.usd) - sum(k.byTask, (x: any) => x.usd)) < 1e-4);
    // Haiku's tokens at its list price: 0.1 and 0.5 dollars a million.
    const haiku = k.byModel.find((x: any) => x.model === "anthropic/claude-haiku-5.5");
    assert.equal(haiku.usd, d6((haiku.tokensIn * 0.1 + haiku.tokensOut * 0.5) / 1e6));

    const o = await page("overview");
    assert.deepEqual(o.alerts.map((a: Alert) => `${a.level} ${a.kind}`), ["error gone", "warn retiring", "info quiet", "info setup"]);
    assert.equal(o.alerts[3].detail, "Not there: insight_calls. Their numbers read as zero until the app's database has them.");
    assert.doesNotMatch(o.alerts[0].detail, /tries/);       // nothing is known of its tries
  });

  await t.test("without either, and without the keyboard's history or the phone calls, every page still answers, with zeros", async () => {
    for (const table of ["token_uses", "cleanup_history", "plan_calls"]) await sql(world.url, `drop table public.${table} cascade`);
    // What the database has is looked up when it is connected.
    const again = await call("PUT", "/api/insights/source", { url: world.url });
    assert.deepEqual(again.body.missing, ["cleanup_history", "token_uses", "plan_calls", "insight_calls"]);

    const m = await page("models", 30);
    assert.deepEqual([m.callLog, m.since, m.failures], [false, null, []]);
    assert.ok(m.models.length > 0 && m.models.every((x: any) => x.configured && x.calls === 0 && x.ok === 0 && x.failed === 0 && x.failRate === null && x.usd === 0));
    assert.ok(m.models.every((x: any) => x.daily.length === 0));
    assert.equal(m.models.find((x: any) => x.id === GONE).status, "gone");       // the provider's list is read all the same

    const p = await page("pipelines", 30);
    assert.deepEqual([p.use, p.offMap], [{}, []]);
    assert.deepEqual(p.map, SHIPPED);

    const k = await page("costs", 30);
    assert.deepEqual([k.byModel, k.byTask], [[], []]);
    assert.equal(k.totals.window, d6(12944 / 8800 + 6070 / 8800));       // no phone calls to count
    assert.ok(k.daily.every((d: any) => d.calls === 0));

    const o = await page("overview");
    assert.deepEqual(o.asks, { today: 11, window: 252 });       // chats only
    assert.equal(o.people.total, 59);
    assert.equal(o.cost.window, k.totals.window);
    const setup = o.alerts.find((a: Alert) => a.kind === "setup") as Alert;
    assert.equal(setup.title, "X0 Bot's database is missing 4 tables this dashboard reads.");
    assert.equal(setup.detail, "Not there: cleanup_history, token_uses, plan_calls and insight_calls. Their numbers read as zero until the app's database has them.");
    // Where a number is promised there is a number, never nothing.
    for (const numbers of [o.people, o.cost, o.asks, ...o.daily, { ...k.totals, perActivePerson: 0 }, ...k.daily, k.speech]) {
      for (const [name, v] of Object.entries(numbers)) if (name !== "day") assert.ok(typeof v === "number" && Number.isFinite(v), name);
    }
  });

  await t.test("a database with none of the app's ledgers or chats at all reads as an app nobody has used", async () => {
    for (const table of ["bot_chat_turns", "you_spend", "code_jobs", "entitlements", "razorpay_subscriptions", "usage_events", "agent_runs", "cinema_model_record"]) {
      await sql(world.url, `drop table public.${table} cascade`);
    }
    assert.equal((await call("PUT", "/api/insights/source", { url: world.url })).status, 200);
    const o = await page("overview", 7);
    assert.deepEqual(o.people, { total: 59, new7: 3, new30: 15, active1: 0, active7: 0, active30: 0, onboarded: 42, paying: 0 });
    assert.deepEqual([o.asks, o.cost, o.parts], [{ today: 0, window: 0 }, { today: 0, month: 0, window: 0 }, []]);
    assert.deepEqual(o.daily.map((d: any) => [d.active, d.asks, d.usd]), spanOf(7).list.map(() => [0, 0, 0]));
    const k = await page("costs", 7);
    assert.deepEqual(k.totals, { today: 0, month: 0, lastMonth: 0, window: 0, perActivePerson: null });
    assert.deepEqual([k.byPart, k.topPeople, k.paying, k.speech], [[], [], [], { minutes: 0, requests: 0, usdEstimate: 0 }]);
    const m = await page("models", 7);
    assert.deepEqual(m.other, { jobsNoModel: 0, asksNoModel: 0, cinema: [] });
  });
});
