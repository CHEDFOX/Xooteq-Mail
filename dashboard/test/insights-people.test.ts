// App insights' People pages: the list of everyone who uses the app, one
// person's page, and their timeline. What the list of kinds promises is
// checked without a database. The rest runs against a fresh copy of the small
// world in test/x0-fixture.sql (its header is THE FACTS asserted here) when
// XM_TEST_PG names a Postgres the test may make databases on. Most of it is
// about what must NOT come back: words the app tells people only they can
// see, words that are never shown, and rows a person deleted.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import pg from "pg";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "xm-people-"));
process.env.DASHBOARD_SECRET = "test-secret-test-secret-test-secret-1234";
process.env.MAIL_DOMAIN = "mail.example.online";
process.env.DASHBOARD_URL = "http://localhost";
process.env.WEB_DIR = path.join(process.env.DATA_DIR, "no-web");

const { buildApp } = await import("../server/app.ts");
const { db } = await import("../server/db.ts");
const { createOwner, login, COOKIE } = await import("../server/auth.ts");
const { addMember } = await import("../server/team.ts");
const { GROUPS, KINDS, PRIVATE_OFF, SURFACES, kindsOf, switchOf } = await import("../server/insights/surfaces.ts");
const { freshWorld } = await import("./x0World.ts");

type Interaction = import("../server/insights/types.ts").Interaction;
type PersonPage = import("../server/insights/types.ts").PersonPage;
type PersonRow = import("../server/insights/types.ts").PersonRow;
type PeoplePage = import("../server/insights/types.ts").PeoplePage;
type Timeline = import("../server/insights/types.ts").Timeline;
type ViewRow = import("../server/insights/types.ts").ViewRow;

const PASSWORD = "correct horse battery staple";
createOwner("owner@example.online", PASSWORD);
addMember({ email: "sam@example.online", password: PASSWORD, role: "team", canPeople: false });
addMember({ email: "priya@example.online", password: PASSWORD, role: "team", canPeople: true });
const app = await buildApp({ logger: false });
test.after(() => app.close());

const tokens = {
  owner: login("owner@example.online", PASSWORD, "127.0.0.1", "test")!.token,
  sam: login("sam@example.online", PASSWORD, "127.0.0.1", "test")!.token,
  priya: login("priya@example.online", PASSWORD, "127.0.0.1", "test")!.token,
};
type Who = keyof typeof tokens;
const call = async (method: "GET" | "PUT" | "DELETE", url: string, body?: unknown, who: Who = "owner") => {
  const r = await app.inject({ method, url, headers: { cookie: `${COOKIE}=${tokens[who]}`, "x-xooteq": "1" }, ...(body ? { payload: body as object } : {}) });
  return { status: r.statusCode, body: r.json() as any, text: r.body };
};

const PEOPLE = "/api/insights/people";

// ---- what the list of kinds promises (no database) --------------------------------------------

test("every kind of thing kept is shown, private or never, and only what may be read has a place in the timeline", () => {
  assert.equal(new Set(KINDS.map((k) => k.key)).size, KINDS.length);
  for (const k of KINDS) {
    assert.ok(GROUPS.includes(k.group), `${k.key} is in no group`);
    if (k.visibility === "never") assert.equal(k.surfaces, undefined, `${k.key} is never shown and has a surface`);
    if (k.visibility === "private") {
      assert.ok(k.show === "keyboard" || k.show === "requests", `${k.key} is private with no switch`);
      assert.ok(k.surfaces?.length, `${k.key} is private and in no surface`);
    } else {
      assert.equal(k.show, undefined);
    }
    for (const s of k.surfaces ?? []) assert.ok(SURFACES.some((x) => x.id === s), `${k.key} names the surface ${s}, which is not one`);
  }
  // Every surface has something behind it, and is all private or not at all.
  for (const s of SURFACES) {
    const kinds = kindsOf(s.id);
    assert.ok(kinds.length > 0, `nothing feeds ${s.id}`);
    assert.equal(new Set(kinds.map((k) => k.visibility)).size, 1, `${s.id} mixes what is private with what is not`);
  }
  assert.deepEqual(SURFACES.map((s) => s.id), ["talk", "bot", "xode.chat", "xode.job", "cinema", "errand", "routine", "computer", "research", "discover", "meeting", "keyboard", "requests"]);
  assert.deepEqual(SURFACES.filter((s) => switchOf(s.id)).map((s) => [s.id, switchOf(s.id)]), [["keyboard", "keyboard"], ["requests", "requests"]]);
  assert.deepEqual(KINDS.filter((k) => k.visibility === "private").map((k) => k.table).sort(), ["assistant_tasks", "cleanup_history", "person_context"]);

  // What the app promises nobody else reads: counted, and never more.
  const never = KINDS.filter((k) => k.visibility === "never").map((k) => k.table);
  for (const table of ["notes", "room_meetings", "book_entries", "bot_facts", "bot_threads", "media_items", "calendar_events", "calendar_tasks", "plan_calls",
    "plan_captures", "thread_messages", "space_members", "connector_connections", "oracle_people", "lingo_items", "wall_friends", "artifacts"]) {
    assert.ok(never.includes(table), `${table} is not marked never`);
  }
  // No reader names one of those tables: the person's page counts them through the list alone, and the timeline not at all.
  for (const file of ["timeline.ts", "person.ts", "people.ts"]) {
    const code = fs.readFileSync(new URL(`../server/insights/${file}`, import.meta.url), "utf8");
    for (const table of never) assert.ok(!new RegExp(`\\b${table}\\b`).test(code), `${file} names ${table}`);
  }
  // The timeline reads the three private tables' words in one place each, behind the list's say-so.
  const timeline = fs.readFileSync(new URL("../server/insights/timeline.ts", import.meta.url), "utf8");
  for (const column of ["approval", "tokens_enc", "transcript", "sky"]) assert.ok(!new RegExp(`\\b${column}\\b`).test(timeline), `timeline.ts names ${column}`);
});

test("before a database is connected the People pages say so", async () => {
  for (const url of [PEOPLE, `${PEOPLE}/67b5b1e7-6dc3-708f-dbe2-752121351b6c`, `${PEOPLE}/67b5b1e7-6dc3-708f-dbe2-752121351b6c/timeline`,
    `${PEOPLE}/not-an-id`, `${PEOPLE}/not-an-id/timeline?surface=keyboard&before=x`]) {
    const r = await call("GET", url);
    assert.equal(r.status, 409, url);
    assert.equal(r.body.error, "Connect X0 Bot's database first.");
  }
  assert.equal((db.prepare("SELECT count(*) AS n FROM insight_views").get() as { n: number }).n, 0);
});

// ---- against the fixture world ----------------------------------------------------------------

const PG = process.env.XM_TEST_PG;

/** A row's id, from its label, as the fixture names rows. */
const uid = (label: string): string => {
  const h = crypto.createHash("md5").update(label).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};
const who = (key: string) => uid(`person:${key}`);
/** The meter's paise as the dollars the pages show (88 rupees a dollar, the shipped map's rate). */
const usd = (paise: number) => Math.round((paise / 100 / 88) * 1e6) / 1e6;
const near = (a: number, b: number, by = 1e-6) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);
const DAY = 86_400_000;

test("against the fixture world", { skip: !PG && "XM_TEST_PG not set" }, async (t) => {
  const world = await freshWorld();
  const pgc = new pg.Client({ connectionString: world.url });
  await pgc.connect();
  t.after(async () => {
    await call("DELETE", "/api/insights/source");
    await pgc.end().catch(() => {});
    await world.drop();
  });
  const sql = async <T = Record<string, any>>(text: string, params: unknown[] = []): Promise<T[]> => (await pgc.query(text, params)).rows as T[];

  const show = async (keyboard: boolean, requests: boolean) => {
    const r = await call("PUT", "/api/insights/source", { show: { keyboard, requests } });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(r.body.show, { keyboard, requests });
  };
  const connected = await call("PUT", "/api/insights/source", { url: world.url });
  assert.equal(connected.status, 200, connected.text);
  // Private writing is shown from the start; these tests begin with it hidden and switch it on where they mean to.
  assert.deepEqual(connected.body.show, { keyboard: true, requests: true });
  await show(false, false);

  const list = async (query = "", as: Who = "owner"): Promise<PeoplePage> => {
    const r = await call("GET", `${PEOPLE}${query ? `?${query}` : ""}`, undefined, as);
    assert.equal(r.status, 200, r.text);
    return r.body;
  };
  /** Every page of a list, in order. */
  const everyone = async (query = ""): Promise<PersonRow[]> => {
    const first = await list(query);
    const out = [...first.people];
    for (let p = 2; p <= first.totalPages; p++) out.push(...(await list(`${query}${query ? "&" : ""}page=${p}`)).people);
    assert.equal(out.length, first.total);
    assert.equal(new Set(out.map((x) => x.id)).size, out.length, "someone is on two pages");
    return out;
  };
  const person = async (key: string): Promise<PersonPage> => {
    const r = await call("GET", `${PEOPLE}/${who(key)}`);
    assert.equal(r.status, 200, r.text);
    return r.body;
  };
  const page = async (key: string, query = ""): Promise<Timeline> => {
    const r = await call("GET", `${PEOPLE}/${who(key)}/timeline${query ? `?${query}` : ""}`);
    assert.equal(r.status, 200, r.text);
    return r.body;
  };
  /** A person's whole timeline, a screenful at a time, with what each screenful was. */
  const walk = async (key: string, query = ""): Promise<{ items: Interaction[]; pages: number[]; text: string }> => {
    const items: Interaction[] = [];
    const pages: number[] = [];
    let text = "";
    let before: string | null = null;
    for (let i = 0; i < 60; i++) {
      const q: string = [query, before ? `before=${encodeURIComponent(before)}` : ""].filter(Boolean).join("&");
      const r = await call("GET", `${PEOPLE}/${who(key)}/timeline${q ? `?${q}` : ""}`);
      assert.equal(r.status, 200, r.text);
      const tl = r.body as Timeline;
      text += r.text;
      items.push(...tl.items);
      pages.push(tl.items.length);
      before = tl.next;
      if (!before) return { items, pages, text };
      assert.equal(tl.items.length, 40, "a page with more to come is not full");
    }
    throw new Error("the timeline never ended");
  };
  /** Newest first, nothing twice, ids all there. */
  const inOrder = (items: Interaction[]) => {
    assert.equal(new Set(items.map((i) => i.id)).size, items.length, "an item came twice");
    for (let i = 1; i < items.length; i++) assert.ok(items[i - 1]!.at >= items[i]!.at, `${items[i - 1]!.at} came before ${items[i]!.at}`);
  };
  const turn = (key: string, bot: string, label: string, role: "me" | "bot") => `t:${uid(`turn:${key}:${bot}:${label}:${role}`)}`;
  const holdingsOf = (p: PersonPage) => Object.fromEntries(p.holdings.map((h) => [h.key, h.count]));
  const surfacesOf = (p: PersonPage) => Object.fromEntries(p.surfaces.map((s) => [s.id, s.count]));

  // ---- the list -------------------------------------------------------------------------------

  await t.test("the list is everyone with an account, fifty to a page, and its counts are of everybody", async () => {
    const first = await list();
    assert.deepEqual(Object.keys(first).sort(), ["counts", "page", "people", "total", "totalPages"]);
    assert.equal(first.total, 59);                 // sixty accounts, one of them deleted
    assert.equal(first.totalPages, 2);
    assert.equal(first.page, 1);
    assert.equal(first.people.length, 50);
    const second = await list("page=2");
    assert.equal(second.page, 2);
    assert.equal(second.people.length, 9);
    assert.equal((await list("page=99")).page, 2);             // past the end is the last page
    assert.deepEqual((await list("page=99")).people.map((x) => x.id), second.people.map((x) => x.id));
    assert.equal((await list("page=-4")).page, 1);

    const all = await everyone();
    assert.ok(!all.some((x) => x.id === who("farid")), "a deleted account is listed");
    assert.deepEqual(Object.keys(all[0]!).sort(),
      ["asks30", "createdAt", "email", "id", "lastActiveAt", "name", "onboarded", "paying", "phone", "plan", "provider", "usd30", "username"]);

    assert.equal(first.counts.total, 59);
    assert.equal(first.counts.paying, 6);
    assert.equal(first.counts.new30, 15);
    assert.equal(first.counts.new30, all.filter((x) => Date.parse(x.createdAt!) >= Date.now() - 30 * DAY).length);
    // Active is the latest sign of someone: at least the 24 who asked or wrote something in seven days.
    assert.equal(first.counts.active7, all.filter((x) => x.lastActiveAt && Date.parse(x.lastActiveAt) >= Date.now() - 7 * DAY).length);
    assert.ok(first.counts.active7 >= 24);
    assert.equal(all.filter((x) => x.paying).length, 6);

    // Thirty days, everyone together: 252 asks and 145 keyboard rows; 12,944 paise on the meter and 6,070 on Xode's jobs.
    assert.equal(all.reduce((n, x) => n + x.asks30, 0), 252 + 145);
    near(all.reduce((n, x) => n + x.usd30, 0), (12944 + 6070) / 100 / 88, 1e-4);

    // How they sign in: sixty accounts are 28 email, 14 Google, 10 phone, 7 Apple and one anonymous; Farid's was one of them.
    const by = (p: string) => all.filter((x) => x.provider === p).length;
    assert.equal(by("email") + by("google") + by("phone") + by("apple") + by("anonymous"), 59);
    assert.deepEqual([by("google"), by("phone"), by("apple"), by("anonymous")], [14, 10, 7, 1]);
    assert.equal(all.filter((x) => x.phone && !x.email).length, 10);
    assert.equal(all.filter((x) => x.username).length, 18);
  });

  await t.test("a row says who the person is, how they sign in, what they pay for, and thirty days of asks and cost", async () => {
    const all = new Map((await everyone()).map((x) => [x.id, x]));
    const row = (key: string) => all.get(who(key))!;
    const today = new Date().toISOString().slice(0, 10);

    const asha = row("asha");
    assert.deepEqual({ ...asha, createdAt: null, lastActiveAt: null, asks30: 0 }, {
      id: "67b5b1e7-6dc3-708f-dbe2-752121351b6c", name: "Asha Rao", username: "asha", email: "asha@example.com", phone: null, provider: "email",
      createdAt: null, lastActiveAt: null, onboarded: true, plan: "Elite", paying: true, asks30: 0, usd30: usd(493 - 14),
    });
    assert.equal(asha.lastActiveAt!.slice(0, 10), today);
    assert.equal(asha.createdAt!.slice(0, 10), new Date(Date.now() - 96 * DAY).toISOString().slice(0, 10));
    assert.match(asha.createdAt!, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);

    // A plan is named for what was bought: the store's product (Google Play adds ":monthly"), or Razorpay's plan.
    const plans = Object.fromEntries(["asha", "vikram", "meera", "kabir", "lena", "omar", "ravi", "ines", "dev", "tara", "noor"].map((k) => [k, [row(k).plan, row(k).paying]]));
    assert.deepEqual(plans, {
      asha: ["Elite", true], vikram: ["Lite", true], meera: ["Lite", true], kabir: ["Free", false], lena: ["Elite", true], omar: ["Lite", true],
      ravi: ["Elite", true], ines: ["Free", false], dev: ["Free", false], tara: ["Free", false], noor: ["Free", false],
    });
    assert.deepEqual(["asha", "vikram", "meera", "kabir", "noor"].map((k) => row(k).provider), ["email", "google", "apple", "phone", "anonymous"]);

    assert.deepEqual([row("kabir").email, row("kabir").phone, row("kabir").name], [null, "+919876500001", "Kabir Singh"]);
    assert.equal(row("ravi").name, "Ravi Menon");              // only in what Google sent
    assert.deepEqual([row("noor").name, row("noor").email, row("noor").phone, row("noor").onboarded], [null, null, null, false]);
    assert.equal(row("meera").lastActiveAt!.slice(0, 10), new Date(Date.now() - 2 * DAY).toISOString().slice(0, 10));

    // What an answer cost is filed under whoever asked: 14 of the paise Asha's plan paid were u1's asking.
    near(row("u1").usd30, usd(125 + 14));
    near(row("vikram").usd30, usd(130 + 5980));                // the meter, and his Xode jobs
    near(row("meera").usd30, usd(9829));
    near(row("kabir").usd30, usd(19));
    near(row("lena").usd30, usd(137));
    near(row("omar").usd30, usd(755));
    assert.equal(row("u6").asks30, 0);
    assert.equal(row("u6").usd30, 0);
  });

  await t.test("search finds any part of a name, username, email or phone as typed, or the whole id", async () => {
    const found = async (q: string) => (await list(`q=${encodeURIComponent(q)}`));
    assert.deepEqual((await found("asha")).people.map((x) => x.email), ["asha@example.com"]);
    assert.deepEqual((await found("  ASHA@EXAMPLE  ")).people.map((x) => x.name), ["Asha Rao"]);
    assert.deepEqual((await found("vikram-n")).people.map((x) => x.name), ["Vikram Nair"]);
    assert.deepEqual((await found("ravi menon")).people.map((x) => x.email), ["ravi@example.com"]);
    assert.deepEqual((await found("500001")).people.map((x) => x.name), ["Kabir Singh"]);
    assert.equal((await found("+9198765")).total, 10);
    assert.deepEqual((await found(who("lena"))).people.map((x) => x.name), ["Lena Fischer"]);
    assert.deepEqual((await found(who("lena").toUpperCase())).people.map((x) => x.name), ["Lena Fischer"]);
    assert.equal((await found(who("lena").slice(0, 13))).total, 0);          // an id is found whole or not at all
    assert.equal((await found("farid")).total, 0);                           // deleted
    // The signs a search pattern would read are only themselves here.
    assert.equal((await found("%")).total, 0);
    assert.deepEqual((await found("_")).people.map((x) => x.username), ["meera_i"]);
    assert.equal((await found("a%a")).total, 0);
    // The counts stay everybody's, whatever is searched.
    const some = await found("example.com");
    assert.ok(some.total > 20 && some.total < 59);
    assert.deepEqual(some.counts, (await list()).counts);
    assert.deepEqual([(await found("nobody at all")).total, (await found("nobody at all")).totalPages, (await found("nobody at all")).people.length], [0, 1, 0]);
  });

  await t.test("each filter keeps who it says", async () => {
    const counts = (await list()).counts;
    assert.equal((await everyone("filter=all")).length, 59);
    assert.deepEqual((await everyone("filter=paying")).map((x) => x.email).sort(),
      ["asha@example.com", "lena@example.com", "meera@example.com", "omar@example.com", "ravi@example.com", "vikram@example.com"]);

    const fresh = await everyone("filter=new30");
    assert.equal(fresh.length, 15);
    assert.ok(fresh.every((x) => Date.parse(x.createdAt!) >= Date.now() - 30 * DAY));
    assert.ok(fresh.some((x) => x.id === who("noor")) && fresh.some((x) => x.id === who("omar")) && !fresh.some((x) => x.id === who("asha")));

    const active = await everyone("filter=active7");
    assert.equal(active.length, counts.active7);
    assert.ok(active.every((x) => Date.parse(x.lastActiveAt!) >= Date.now() - 7 * DAY));
    for (const k of ["asha", "vikram", "meera", "kabir", "lena", "omar"]) assert.ok(active.some((x) => x.id === who(k)), `${k} is not active`);

    const quiet = await everyone("filter=quiet");
    assert.ok(quiet.every((x) => !x.lastActiveAt || Date.parse(x.lastActiveAt) < Date.now() - 30 * DAY));
    assert.ok(quiet.some((x) => x.id === who("ines")));                       // last seen 41 days ago
    assert.ok(!quiet.some((x) => active.some((a) => a.id === x.id)));
    const everybody = await everyone();
    assert.equal(quiet.length, everybody.filter((x) => !x.lastActiveAt || Date.parse(x.lastActiveAt) < Date.now() - 30 * DAY).length);
    assert.ok(quiet.length > 0 && quiet.length < 30);

    // A filter and a search together, and a filter nobody offered.
    assert.deepEqual((await list("filter=paying&q=lena")).people.map((x) => x.name), ["Lena Fischer"]);
    assert.equal((await list("filter=paying&q=kabir")).total, 0);
    assert.equal((await list("filter=everything")).total, 59);
  });

  await t.test("each sort orders the whole list, not one page of it", async () => {
    const time = (s: string | null) => (s ? Date.parse(s) : -Infinity);
    const falling = (rows: PersonRow[], key: (x: PersonRow) => number) => {
      for (let i = 1; i < rows.length; i++) assert.ok(key(rows[i - 1]!) >= key(rows[i]!), `row ${i} is out of order`);
    };
    const active = await everyone();                          // the default
    falling(active, (x) => time(x.lastActiveAt));
    assert.deepEqual((await everyone("sort=active")).map((x) => x.id), active.map((x) => x.id));
    assert.deepEqual((await everyone("sort=sideways")).map((x) => x.id), active.map((x) => x.id));

    const joined = await everyone("sort=joined");
    falling(joined, (x) => time(x.createdAt));
    assert.equal(joined.at(-1)!.createdAt!.slice(0, 10), new Date(Date.now() - 115 * DAY).toISOString().slice(0, 10));

    const asks = await everyone("sort=asks");
    falling(asks, (x) => x.asks30);
    assert.equal(asks[0]!.id, who("asha"));
    assert.ok(asks[49]!.asks30 >= asks[50]!.asks30 && asks[50]!.asks30 >= asks[58]!.asks30);
    assert.equal(asks.at(-1)!.asks30, 0);

    const cost = await everyone("sort=cost");
    falling(cost, (x) => x.usd30);
    assert.deepEqual(cost.slice(0, 2).map((x) => x.id), [who("meera"), who("vikram")]);
    assert.equal(cost.at(-1)!.usd30, 0);

    const names = await everyone("sort=name");
    const named = names.filter((x) => x.name);
    assert.deepEqual(named.map((x) => x.name!.toLowerCase()), named.map((x) => x.name!.toLowerCase()).sort());
    assert.equal(names.findIndex((x) => !x.name), named.length);            // the nameless come last
    assert.equal(named.length, 50);                                         // the fifty names in profiles less Farid's, and Ravi's from Google

    // Sorted and filtered at once: the six who pay, dearest first.
    assert.deepEqual((await list("sort=cost&filter=paying")).people.map((x) => x.email),
      ["meera@example.com", "vikram@example.com", "omar@example.com", "asha@example.com", "lena@example.com", "ravi@example.com"]);
  });

  // ---- one person -----------------------------------------------------------------------------

  await t.test("a person's page says who they are and what they pay for", async () => {
    const asha = await person("asha");
    assert.deepEqual(Object.keys(asha).sort(), ["devices", "holdings", "person", "plan", "surfaces", "usage"]);
    const row = (await list(`q=${who("asha")}`)).people[0]!;
    // The page's person is the list's row and more.
    for (const k of Object.keys(row) as (keyof PersonRow)[]) assert.deepEqual(asha.person[k], row[k], k);
    assert.deepEqual([asha.person.gender, asha.person.language, asha.person.deleteAt, asha.person.github], ["female", "en", null, null]);
    assert.equal(asha.person.onboardedAt!.slice(0, 10), new Date(Date.now() - 95 * DAY).toISOString().slice(0, 10));
    assert.match(asha.person.aiConsentAt!, /^\d{4}-\d\d-\d\dT/);
    assert.deepEqual({ ...asha.plan, until: null }, { label: "Elite", paying: true, source: "store", product: "x0_elite_monthly", status: "active", until: null });
    assert.ok(Date.parse(asha.plan.until!) > Date.now());

    const vikram = await person("vikram");
    assert.deepEqual({ ...vikram.plan, until: null }, { label: "Lite", paying: true, source: "razorpay", product: "plan_FxLiteIN", status: "active", until: null });
    assert.equal(vikram.person.github, "vikram-nair");
    assert.deepEqual({ ...(await person("lena")).plan, until: null }, { label: "Elite", paying: true, source: "razorpay", product: "plan_FxEliteWorld", status: "ending", until: null });
    assert.deepEqual({ ...(await person("omar")).plan, until: null }, { label: "Lite", paying: true, source: "store", product: "x0_lite_monthly", status: "active", until: null });

    // Not paying, and why: a purchase that ran out, a test purchase, nothing at all.
    const ines = (await person("ines")).plan;
    assert.deepEqual([ines.label, ines.paying, ines.source, ines.product, ines.status], ["Free", false, "store", "x0_lite_monthly", "ended"]);
    assert.ok(Date.parse(ines.until!) < Date.now());
    const dev = (await person("dev")).plan;
    assert.deepEqual([dev.label, dev.paying, dev.status], ["Free", false, "test"]);
    assert.deepEqual((await person("kabir")).plan, { label: "Free", paying: false, source: "none", product: null, status: null, until: null });

    // Tara asked for her account to be deleted, switched her history off and took back her yes to AI.
    const tara = (await person("tara")).person;
    assert.equal(tara.deleteAt!.slice(0, 10), new Date(Date.now() + 4 * DAY).toISOString().slice(0, 10));
    assert.equal(tara.keepsHistory, false);
    assert.equal(tara.aiConsentAt, null);
    const noor = (await person("noor")).person;
    assert.deepEqual([noor.name, noor.email, noor.provider, noor.onboarded, noor.onboardedAt], [null, null, "anonymous", false, null]);
    assert.equal((await person("kabir")).person.language, "hi");
  });

  await t.test("a person's page adds up what they asked and cost, by day, by part of the app and by model", async () => {
    const asha = await person("asha");
    const u = asha.usage;
    assert.equal(u.asksAll, 67 + 16 + 60);                     // Talk, other bots, the keyboard
    near(u.usdAll, usd(778 - 14));
    near(u.usd30, usd(493 - 14));
    assert.ok(u.usdMonth <= u.usd30 + 1e-9 || new Date().getUTCDate() > 30);
    assert.equal(u.daily.length, 30);
    assert.equal(u.daily.at(-1)!.day, new Date().toISOString().slice(0, 10));
    for (let i = 1; i < 30; i++) assert.equal(Date.parse(u.daily[i]!.day) - Date.parse(u.daily[i - 1]!.day), DAY);
    assert.equal(u.daily.reduce((n, d) => n + d.asks, 0), u.asks30);
    near(u.daily.reduce((n, d) => n + d.usd, 0), u.usd30, 1e-4);
    // A day with nothing is still a day: Ravi asked one thing in the thirty.
    const ravi = (await person("ravi")).usage.daily;
    assert.deepEqual([ravi.length, ravi.filter((d) => d.asks === 0).length, ravi.reduce((n, d) => n + d.asks, 0)], [30, 29, 1]);
    assert.equal(u.firstAskAt!.slice(0, 10), (await sql<{ d: string }>(
      `select to_char(least((select to_timestamp(min(at_ms) / 1000.0) from public.bot_chat_turns where user_id = $1 and role = 'me'),
              (select min(created_at) from public.cleanup_history where user_id = $1 and deleted_at is null)) at time zone 'utc', 'YYYY-MM-DD') as d`, [who("asha")]))[0]!.d);

    // By part: each bot by its name (her own bot by the name she gave it), the keyboard under Keylessbord.
    const parts = Object.fromEntries(u.byPart.map((p) => [p.key, p]));
    assert.deepEqual([parts.talk!.label, parts.plan!.label, parts.oracle!.label, parts.rasoi!.label, parts.keybot!.label], ["Talk", "Nudj", "Chamen", "Rasoi", "Keylessbord"]);
    assert.ok(!("tailzu" in parts), "the meter's old name for Talk is showing");
    assert.equal(u.byPart.reduce((n, p) => n + p.asks, 0), u.asks30);
    near(u.byPart.reduce((n, p) => n + p.usd, 0), u.usd30, 1e-4);
    for (let i = 1; i < u.byPart.length; i++) assert.ok(u.byPart[i - 1]!.usd >= u.byPart[i]!.usd);
    const kept = (await sql<{ n: number }>("select count(*)::int as n from public.cleanup_history where user_id = $1 and deleted_at is null and created_at >= now() - interval '30 days'", [who("asha")]))[0]!.n;
    assert.equal(parts.keybot!.asks, kept);

    // By model, thirty days, from the token log.
    const logged = (await sql<{ calls: number; tin: number; tout: number; models: number }>(
      `select count(*)::int as calls, sum(tokens_in)::int as tin, sum(tokens_out)::int as tout, count(distinct model)::int as models
       from public.token_uses where user_id = $1 and at_ms >= (extract(epoch from now() - interval '30 days') * 1000)::bigint`, [who("asha")]))[0]!;
    assert.equal(u.byModel.length, logged.models);
    assert.equal(u.byModel.reduce((n, m) => n + m.calls, 0), logged.calls);
    assert.deepEqual([u.tokensIn30, u.tokensOut30], [logged.tin, logged.tout]);
    assert.equal(u.byModel.reduce((n, m) => n + m.tokensIn, 0), u.tokensIn30);

    // Vikram: Xode's jobs are money too, under Xode; his own bot goes by its name.
    const v = (await person("vikram")).usage;
    near(v.usdAll, usd(165 + 5980));
    assert.equal(v.asksAll, 14 + 12 + 8);
    const vp = Object.fromEntries(v.byPart.map((p) => [p.key, p]));
    assert.equal(vp.code!.label, "Xode");
    assert.ok(vp.code!.usd >= usd(5980) - 1e-6);
    assert.equal(vp["standup-scribe"]!.label, "Standup Scribe");

    // Somebody who never asked a thing.
    const quiet = (await person("u6")).usage;
    assert.deepEqual([quiet.asksAll, quiet.asks30, quiet.usdAll, quiet.firstAskAt, quiet.byPart.length, quiet.byModel.length], [0, 0, 0, null, 0, 0]);
    assert.equal(quiet.daily.length, 30);
  });

  await t.test("a person's devices: phones, computers and terminals still signed in", async () => {
    const devices = (await person("vikram")).devices;
    assert.deepEqual(devices.map((d) => [d.kind, d.name, d.platform, d.version]).sort(), [
      ["computer", "Vikram's MacBook Pro", "macOS 15.2", null],
      ["computer", "X0 for Mac", "mac", null],
      ["phone", "iPhone", "ios", "2.4.1"],
      ["terminal", "vikram-mbp", "mac", null],
    ]);                                                        // "build-box" was signed out, and is not here
    assert.ok(devices.every((d) => d.lastSeenAt && Date.parse(d.lastSeenAt) <= Date.now()));
    assert.deepEqual((await person("asha")).devices.map((d) => [d.kind, d.name, d.version]), [["phone", "iPhone", "2.4.1"], ["phone", "Android phone", "2.3.0"]]);
    assert.deepEqual((await person("u6")).devices.filter((d) => d.kind !== "phone"), []);
  });

  await t.test("what X0 keeps about a person: every kind counted, each marked shown, private or never", async () => {
    const asha = await person("asha");
    const a = holdingsOf(asha);
    // Three notes less the one she deleted; five messages to Vikram and two in the flat's space.
    assert.deepEqual([a.sessions, a.turns, a.bots, a.routines, a.keyboard, a.notes, a.book, a.facts, a.discover, a.files, a.events, a.todos, a.messages, a.spaces, a.chart, a.wall, a.phones, a.connectors],
      [41, 159, 1, 1, 60, 2, 5, 6, 1, 3, 4, 5, 7, 1, 1, 1, 2, 1]);
    for (const k of ["jobs", "films", "errands", "tasks", "asked", "calls", "computers"]) assert.equal(a[k], undefined, `${k} is listed with nothing in it`);
    assert.ok(asha.holdings.every((h) => h.count > 0));

    const v = holdingsOf(await person("vikram"));
    assert.deepEqual([v.sessions, v.turns, v.bots, v.keyboard, v.projects, v.jobs, v.chats, v.facts, v.messages, v.phones, v.computers, v.apps], [13, 49, 1, 8, 2, 6, 2, 3, 4, 1, 1, 2]);
    const m = holdingsOf(await person("meera"));
    assert.deepEqual([m.sessions, m.turns, m.keyboard, m.films, m.pictures, m.scenes, m.checks, m.files, m.wall], [8, 24, 6, 3, 5, 2, 1, 4, 1]);
    const omar = await person("omar");
    const o = holdingsOf(omar);
    assert.deepEqual([o.sessions, o.turns, o.keyboard, o.errands, o.routines, o.computer, o.research, o.discover, o.meetings, o.meetingAsks, o.tasks, o.asked, o.notes, o.connectors],
      [6, 18, 7, 3, 2, 4, 3, 3, 2, 5, 4, 6, 1, 2]);
    const lena = await person("lena");
    const l = holdingsOf(lena);
    assert.deepEqual([l.sessions, l.turns, l.keyboard, l.calls, l.events, l.todos, l.captures, l.book, l.lingo, l.courses, l.chart], [17, 57, 5, 4, 6, 8, 2, 2, 30, 1, 1]);

    // Marked as the list of kinds marks them, in the page's groups, and nothing says more than a count and a time.
    for (const p of [asha, omar, lena]) {
      for (const h of p.holdings) {
        const kind = KINDS.find((k) => k.key === h.key)!;
        assert.deepEqual([h.label, h.group, h.visibility], [kind.label, kind.group, kind.visibility]);
        assert.deepEqual(Object.keys(h).sort(), ["count", "group", "key", "label", "lastAt", "visibility"]);
      }
      const groups = p.holdings.map((h) => GROUPS.indexOf(h.group));
      assert.deepEqual(groups, [...groups].sort((x, y) => x - y));
    }
    const mark = (p: PersonPage, key: string) => p.holdings.find((h) => h.key === key)!.visibility;
    assert.deepEqual(["turns", "keyboard", "notes", "book", "facts", "events", "messages", "files", "chart"].map((k) => mark(asha, k)),
      ["shown", "private", "never", "never", "never", "never", "never", "never", "never"]);
    assert.deepEqual(["errands", "tasks", "asked", "meetingAsks", "connectors"].map((k) => mark(omar, k)), ["shown", "private", "private", "shown", "never"]);
    assert.deepEqual(["calls", "lingo", "captures"].map((k) => mark(lena, k)), ["never", "never", "never"]);
    // Of a birth chart only that there is one: no time, nothing else.
    assert.equal(lena.holdings.find((h) => h.key === "chart")!.lastAt, null);
    assert.equal(asha.holdings.find((h) => h.key === "keyboard")!.lastAt!.slice(0, 10), new Date().toISOString().slice(0, 10));
  });

  await t.test("the timeline's filters come with their counts, and a private one says it is hidden", async () => {
    const asha = await person("asha");
    assert.deepEqual(asha.surfaces, [
      { id: "talk", label: "Talk", count: 67 + 1, hidden: false },          // her asks, and the routine that spoke first
      { id: "bot", label: "Bots", count: 16, hidden: false },
      { id: "routine", label: "Routines", count: 1, hidden: false },
      { id: "discover", label: "Discover", count: 1, hidden: false },
      { id: "keyboard", label: "Keyboard", count: 60, hidden: true },
    ]);
    assert.deepEqual(surfacesOf(await person("vikram")), { talk: 14, bot: 12, "xode.chat": 4, "xode.job": 6, keyboard: 8 });
    assert.deepEqual(surfacesOf(await person("meera")), { talk: 7, bot: 6, cinema: 3 + 5 + 2 + 1, keyboard: 6 });
    const omar = await person("omar");
    assert.deepEqual(surfacesOf(omar), { talk: 9 + 1, errand: 3, routine: 2, computer: 4, research: 3, discover: 3, meeting: 5, keyboard: 7, requests: 4 + 6 });
    assert.deepEqual(omar.surfaces.filter((s) => s.hidden).map((s) => s.id), ["keyboard", "requests"]);
    assert.deepEqual(surfacesOf(await person("kabir")), { keyboard: 40 });
    assert.deepEqual(surfacesOf(await person("u6")), {});

    await show(true, false);
    assert.deepEqual((await person("omar")).surfaces.filter((s) => s.hidden).map((s) => s.id), ["requests"]);
    assert.equal((await person("asha")).surfaces.find((s) => s.id === "keyboard")!.hidden, false);
    await show(false, false);
  });

  // ---- the timeline ---------------------------------------------------------------------------

  await t.test("Asha's conversation about Jaipur: who answered each ask, the one nobody answered, and the turn the bot began", async () => {
    const all = (await walk("asha")).items;
    const jaipur = all.filter((i) => i.sessionTitle === "Weekend in Jaipur");
    assert.deepEqual(jaipur.map((i) => i.id), [6, 5, 4, 3, 2, 1].map((n) => turn("asha", "talk", `h${n}`, "me")));
    const [h6, h5, h4, h3, h2, h1] = jaipur as [Interaction, Interaction, Interaction, Interaction, Interaction, Interaction];
    assert.ok(jaipur.every((i) => i.surface === "talk" && i.label === "Talk" && i.session === uid("session:asha:talk:jaipur") && i.at.slice(0, 10) === new Date().toISOString().slice(0, 10)));
    assert.deepEqual(Object.keys(h1).sort(), ["at", "by", "cut", "id", "label", "query", "response", "session", "sessionTitle", "state", "surface", "usd"]);
    assert.equal(h1.query, "Plan a two day trip to Jaipur for this weekend");
    assert.match(h1.response!, /^Day one: Amber Fort early/);
    assert.deepEqual([h1.by, h2.by, h3.by, h4.by, h5.by, h6.by], [null, null, "Nudj", "Rasoi", null, null]);   // h5 says Talk answered: that is nobody else
    assert.equal(h5.response, "Kept. Samode Haveli, booking 48213.");
    assert.deepEqual([h6.query, h6.response, h6.usd], ["And find me a hotel near Hawa Mahal for under 4000 a night", null, null]);
    near(h1.usd!, usd(3));
    near(h5.usd!, usd(38));
    assert.ok([h1, h2, h3, h4, h5].every((i) => i.response && !i.cut && i.state === null));

    // Two days ago a routine spoke first, and she answered it.
    const h7 = all.find((i) => i.id === turn("asha", "talk", "h7", "bot"))!;
    assert.deepEqual([h7.query, h7.by, h7.surface], [null, null, "talk"]);
    assert.match(h7.response!, /^Good morning\. Today: standup at 10/);
    const h8 = all.find((i) => i.id === turn("asha", "talk", "h8", "me"))!;
    assert.deepEqual([h8.query, h8.response, h8.by], ["Thanks. Move the lunch to 1:30", "Moved: lunch with Priya, 1:30 pm.", "Nudj"]);
    assert.ok(h7.at < h8.at);

    // An answer is its ask's answer and nothing else: no answering row is an item of its own.
    const answers = new Set((await sql<{ id: string }>(
      `select 't:' || b.id as id from public.bot_chat_turns b where b.user_id = $1 and b.role = 'bot' and exists (
         select 1 from public.bot_chat_turns m where m.user_id = b.user_id and m.bot = b.bot and m.session_id is not distinct from b.session_id
           and m.role = 'me' and m.at_ms = b.at_ms - 1)`, [who("asha")])).map((x) => x.id));
    assert.equal(answers.size, 159 - 83 - 1);
    assert.ok(!all.some((i) => answers.has(i.id)), "an answer is in the timeline twice");

    // Her talk and bot chats, as the fixture counts them.
    const chat = all.filter((i) => i.surface === "talk" || i.surface === "bot");
    assert.equal(chat.filter((i) => i.surface === "talk" && i.query !== null).length, 67);
    assert.equal(chat.filter((i) => i.surface === "bot" && i.query !== null).length, 16);
    assert.equal(chat.filter((i) => i.query !== null && i.response === null).length, 8);       // unanswered
    assert.equal(chat.filter((i) => i.query === null).length, 1);                              // spoke first
    assert.equal(chat.filter((i) => i.surface === "talk" && i.by !== null).length, 9);         // answered by another bot
    const counted = (label: string) => chat.filter((i) => i.surface === "bot" && i.label === label).length;
    assert.deepEqual([counted("Nudj"), counted("Chamen"), counted("Rasoi")], [6, 3, 7]);       // each bot by its name, her own by the one she gave it
    assert.ok(chat.filter((i) => i.surface === "bot").every((i) => i.by === null));
  });

  await t.test("an answer with no words says what it did; Ines's turns from before conversations still pair", async () => {
    const vikram = (await walk("vikram")).items;
    const h1 = vikram.find((i) => i.id === turn("vikram", "talk", "h1", "me"))!;
    assert.deepEqual([h1.query, h1.response, h1.by, h1.usd], ["Upgrade the checkout form in shopfront to the new address API", "(no words: it started a job)", "Xode", null]);
    assert.ok(!vikram.some((i) => i.id === turn("vikram", "talk", "h1", "bot")));
    assert.equal(vikram.filter((i) => (i.surface === "talk" || i.surface === "bot") && i.query !== null && i.response === null).length, 3);
    assert.equal(vikram.filter((i) => i.surface === "talk" && i.by !== null).length, 5);
    assert.equal(vikram.filter((i) => i.label === "Standup Scribe").length, 6);
    assert.equal(vikram.filter((i) => i.surface === "bot" && i.label === "Xode").length, 6);

    const ines = (await walk("ines")).items;
    assert.deepEqual(ines.map((i) => [i.surface, i.query, i.session, i.sessionTitle, i.by]), [
      ["talk", "And without milk at all?", null, null, null],
      ["talk", "What is a good substitute for buttermilk in pancakes?", null, null, null],
    ]);
    assert.match(ines[0]!.response!, /^Oat milk with the same spoon of lemon juice works/);
    assert.match(ines[1]!.response!, /^Stir a tablespoon of lemon juice or vinegar into a cup of milk/);
    near(ines[0]!.usd!, usd(7));
  });

  await t.test("Xode in the timeline: each question kept about a project, and each job with what it decided and how it ended", async () => {
    const chats = (await page("vikram", "surface=xode.chat")).items;
    assert.deepEqual(chats.map((i) => [i.label, i.query]), [
      ["Xode · vikram-nair/shopfront", "Can the address form reuse the profile form?"],
      ["Xode · vikram-nair/shopfront", "Which tests cover rounding?"],
      ["Xode · vikram-nair/shopfront", "Is tax applied before or after the discount?"],
      ["Xode · vikram-nair/shopfront", "Where is the cart total calculated?"],
    ]);
    assert.match(chats[3]!.response!, /^In src\/cart\/total\.ts, totalOf\(\) at line 41/);
    assert.ok(chats.every((i) => i.session === uid("codechat:vikram:shopfront") && i.sessionTitle === "Cart and checkout" && i.surface === "xode.chat"));
    assert.deepEqual([2, 4, 6, 6].map((d) => new Date(Date.now() - d * DAY).toISOString().slice(0, 10)), chats.map((i) => i.at.slice(0, 10)));

    const jobs = (await page("vikram", "surface=xode.job")).items;
    assert.equal(jobs.length, 6);
    const job = (n: number) => jobs.find((i) => i.id === `xj:${uid(`job:vikram:${n}`)}`)!;
    assert.deepEqual([1, 2, 3, 4, 5, 6].map((n) => job(n).state), ["done", "done", "failed", "failed", "running", "waiting_for_you"]);
    assert.ok(jobs.every((i) => i.label.startsWith("Xode · vikram-nair/") && i.query && i.surface === "xode.job"));
    const failed = job(3);
    assert.match(failed.response!, /Keep the change to one module and add a test beside it\./);
    assert.match(failed.response!, /A model could not be reached for one step, so it was tried again\./);
    assert.ok(failed.response!.endsWith("It failed: No model could be reached just now. Nothing was committed; try again in a little while."));
    assert.doesNotMatch(failed.response!, /Read the files the task touches/);          // a step it took, not something it decided or found
    assert.doesNotMatch(job(1).response ?? "", /It failed/);
    near(jobs.reduce((n, i) => n + i.usd!, 0), usd(5980), 1e-5);
    // The 31 lines of his worklog are not 31 items.
    assert.equal((await walk("vikram")).items.filter((i) => i.surface.startsWith("xode")).length, 10);
  });

  await t.test("what Meera made with Cinema, and what Omar set X0 to do", async () => {
    const cinema = (await page("meera", "surface=cinema")).items;
    assert.equal(cinema.length, 11);
    const by = (label: string) => cinema.filter((i) => i.label === label);
    assert.deepEqual([by("Kutt · film").length, by("Kutt · picture").length, by("Kutt · 3D").length, by("Kutt · video check").length], [3, 5, 2, 1]);
    assert.deepEqual(by("Kutt · film").map((i) => [i.state, i.response]), [
      ["rendering", "rendering"], ["failed", "failed: The video model refused the shot twice."], ["done", "done"]]);
    assert.equal(by("Kutt · film")[1]!.query, "A 10 second clip of a famous actor eating my croissant");
    assert.deepEqual(by("Kutt · 3D").map((i) => [i.query, i.response]), [
      ["Add a chalkboard menu behind the counter", "failed: The render did not finish."], ["A 3D model of my bakery counter with a glass display", "done"]]);
    const check = by("Kutt · video check")[0]!;
    assert.equal(check.query, "Will people watch this to the end? It is for Instagram.");
    assert.equal(check.response, "Score 62. The first three seconds are slow: open on the croissant breaking, not on the shop sign.");
    assert.doesNotMatch(JSON.stringify(cinema), /stretches|attention|media_key|\.png/);        // a line about the result, not the reading itself

    const omar = (await walk("omar")).items;
    const of = (surface: string) => omar.filter((i) => i.surface === surface);
    assert.deepEqual([of("errand").length, of("routine").length, of("computer").length, of("research").length, of("discover").length, of("meeting").length], [3, 2, 4, 3, 3, 5]);
    const errand = of("errand").find((i) => i.id === `e:${uid("errand:omar:1")}`)!;
    assert.deepEqual([errand.label, errand.query, errand.state], ["Errand · Dubai hotels for Layla", "Find three hotels in Dubai near the Marina under 600 dirhams and send the list to Layla", "done"]);
    assert.equal(errand.response, "Find the hotels: done. Rove Marina (420), Stella Di Mare (560), Jannah Marina (510).\nSend to Layla: done. Sent to Layla on WhatsApp.");
    near(errand.usd!, usd(410));
    assert.deepEqual(of("errand").map((i) => i.state).sort(), ["done", "stopped", "working"]);

    const routine = of("routine").find((i) => i.label === "Routine · Nudj")!;
    assert.deepEqual([routine.query, routine.response, routine.state], ["On Sundays, plan my week from the calendar", "I need your calendar connected to plan the week.", "needs"]);
    assert.deepEqual(of("computer").map((i) => [i.state, i.response]).sort(), [
      ["cancelled", "You cancelled it."], ["done", "Exported Q3-summary.pdf to the desktop."], ["failed", "The computer went to sleep before it finished."], ["waiting", null]]);
    const research = of("research").find((i) => i.query === "A carry-on suitcase under 6000 that fits Emirates cabin size")!;
    assert.deepEqual([research.label, research.response, research.state], ["Site research · amazon.in", "Safari Thorium 55 cm\nAmerican Tourister Ivy 55 cm", "done"]);
    assert.doesNotMatch(JSON.stringify(of("research")), /amazon\.in\/dp|candidates/);
    assert.deepEqual(of("discover").map((i) => [i.query, i.response]), [
      ["Where do people eat in old Dubai?", null], ["Is Abu Dhabi worth a day trip?", null], ["What is there to do near Dubai Marina in an evening?", null]]);

    // Five asks in his two meetings: one by somebody else on the call, one that got no answer.
    const meeting = of("meeting");
    assert.deepEqual(meeting.map((i) => i.by), ["Omar Haddad", "Omar Haddad", "Omar Haddad", "Yusuf Rahman", "Omar Haddad"]);
    assert.deepEqual([meeting[0]!.query, meeting[0]!.response, meeting[0]!.label, meeting[0]!.sessionTitle], ["Add \"book the safari\" to my list", null, "Meeting · Trip planning with Layla", "Trip planning with Layla"]);
    assert.equal(meeting[3]!.response, "Noted: Yusuf asks for 45 day payment terms.");
    assert.equal(new Set(meeting.map((i) => i.session)).size, 2);
  });

  await t.test("paging walks a whole timeline: forty at a time, nothing twice, nothing missing", async () => {
    // With the private parts off: everything of Asha's that may be read.
    const open = await walk("asha");
    assert.deepEqual(open.pages, [40, 40, 6]);
    inOrder(open.items);
    const counts = surfacesOf(await person("asha"));
    for (const s of ["talk", "bot", "routine", "discover"]) assert.equal(open.items.filter((i) => i.surface === s).length, counts[s], s);
    assert.equal(open.items.length, 68 + 16 + 1 + 1);
    assert.ok(!open.items.some((i) => i.surface === "keyboard" || i.surface === "requests"));

    // The first page's `next` is the place of its last item; asking from there never repeats it.
    const first = await page("asha");
    assert.equal(first.items.length, 40);
    assert.match(first.next!, /^\d+\.[A-Za-z0-9_-]+$/);
    const second = await page("asha", `before=${encodeURIComponent(first.next!)}`);
    assert.deepEqual(second.items.map((i) => i.id), open.items.slice(40, 80).map((i) => i.id));
    const third = await page("asha", `before=${encodeURIComponent(second.next!)}`);
    assert.deepEqual([third.items.length, third.next], [6, null]);

    // Everyone's walk holds exactly what their filters count, each narrowed walk exactly its own.
    for (const key of ["vikram", "meera", "omar", "lena", "kabir", "u1", "u6", "noor"]) {
      const all = await walk(key);
      inOrder(all.items);
      const c = await person(key);
      const visible = c.surfaces.filter((s) => !s.hidden);
      assert.equal(all.items.length, visible.reduce((n, s) => n + s.count, 0), key);
      for (const s of visible) {
        const narrowed = await walk(key, `surface=${s.id}`);
        assert.equal(narrowed.items.length, s.count, `${key} ${s.id}`);
        assert.ok(narrowed.items.every((i) => i.surface === s.id));
        assert.deepEqual(narrowed.items.map((i) => i.id), all.items.filter((i) => i.surface === s.id).map((i) => i.id));
      }
    }
    assert.equal((await walk("lena")).items.length, 9 + 21 + 1);
    assert.deepEqual((await walk("u6")).items, []);
    assert.deepEqual(await page("u6"), { items: [], next: null });
  });

  await t.test("a timeline is narrowed by a part or by words, and says so plainly when it cannot be", async () => {
    const jaipur = await walk("asha", "q=JAIPUR");
    assert.ok(jaipur.items.length >= 3);
    assert.ok(jaipur.items.every((i) => `${i.query ?? ""}\n${i.response ?? ""}`.toLowerCase().includes("jaipur")));
    assert.ok(jaipur.items.some((i) => !(i.query ?? "").toLowerCase().includes("jaipur")), "words in an answer alone were not found");
    const whole = (await walk("asha")).items;
    assert.equal(jaipur.items.length, whole.filter((i) => `${i.query ?? ""}\n${i.response ?? ""}`.toLowerCase().includes("jaipur")).length);
    assert.deepEqual((await walk("asha", "q=jaipur&surface=discover")).items.map((i) => i.query), ["Which bazaar in Jaipur is best for block prints?"]);
    // A percent sign is a percent sign, not "anything": only what has one in it is found.
    const percent = (await walk("asha", `q=${encodeURIComponent("%")}`)).items;
    assert.ok(percent.length > 0 && percent.length < 20);
    assert.ok(percent.every((i) => `${i.query}${i.response}`.includes("%")));
    assert.deepEqual((await page("asha", `q=${encodeURIComponent("%%")}`)).items, []);
    assert.deepEqual((await page("asha", `q=${encodeURIComponent("1_%")}`)).items, []);
    assert.equal((await page("asha", "q=no%20such%20words%20anywhere")).next, null);

    const odd = await call("GET", `${PEOPLE}/${who("asha")}/timeline?surface=diary`);
    assert.deepEqual([odd.status, odd.body.error], [400, "The timeline has no part by that name."]);
    for (const before of ["yesterday", "12", "1.", `${"9".repeat(18)}.YQ`]) {
      const lost = await call("GET", `${PEOPLE}/${who("asha")}/timeline?before=${before}`);
      assert.deepEqual([lost.status, lost.body.error], [400, "That isn't a place in this timeline. Start again from the top."], before);
    }
  });

  // ---- what must not be shown -----------------------------------------------------------------

  await t.test("with the keyboard switched off not a word of it comes back, and asking for it by name is refused", async () => {
    await show(false, false);
    const words = (await sql<{ w: string }>(
      `select distinct w from (select input as w from public.cleanup_history union all select output from public.cleanup_history) x where length(w) > 8`)).map((x) => x.w);
    assert.ok(words.length >= 50);
    for (const key of ["asha", "kabir", "vikram", "omar"]) {
      const pageText = (await call("GET", `${PEOPLE}/${who(key)}`)).text;
      const all = await walk(key);
      for (const w of words) {
        assert.ok(!pageText.includes(JSON.stringify(w).slice(1, -1)), `${key}'s page has keyboard words`);
        assert.ok(!all.text.includes(JSON.stringify(w).slice(1, -1)), `${key}'s timeline has keyboard words`);
      }
      assert.ok(!all.items.some((i) => i.surface === "keyboard"));
      assert.doesNotMatch(all.text, /Keyboard ·/);
    }
    // Still counted, on the page and in the list.
    assert.equal(holdingsOf(await person("kabir")).keyboard, 40);
    assert.deepEqual((await person("kabir")).surfaces, [{ id: "keyboard", label: "Keyboard", count: 40, hidden: true }]);
    assert.deepEqual(await page("kabir"), { items: [], next: null });

    for (const s of ["keyboard", "requests"]) {
      const r = await call("GET", `${PEOPLE}/${who("omar")}/timeline?surface=${s}`);
      assert.equal(r.status, 403, s);
      assert.equal(r.body.error, "The app tells people only they can see this. An owner can switch it on under Connection.");
      assert.equal(r.body.error, PRIVATE_OFF);
    }
    // Searching for a keyboard word finds nothing while it is off.
    assert.deepEqual((await page("asha", `q=${encodeURIComponent("printer paper")}`)).items, []);
  });

  await t.test("requests through connected apps and Ask's memory stay out until their own switch is on", async () => {
    const said = (await sql<{ w: string }>(
      `select title as w from public.assistant_tasks union select t->>'said' from public.person_context p, jsonb_array_elements(p.turns) t`)).map((x) => x.w);
    assert.equal(said.length, 6);                              // four tasks and six memories; four of the asks are both
    const check = async (shown: boolean) => {
      const pageText = (await call("GET", `${PEOPLE}/${who("omar")}`)).text;
      const all = await walk("omar");
      for (const w of said) {
        assert.ok(!pageText.includes(w), "the page has a request's words");
        assert.equal(all.text.includes(w), shown, `${w}: ${shown ? "missing" : "shown"}`);
      }
      assert.equal(all.items.filter((i) => i.surface === "requests").length, shown ? 10 : 0);
      return all;
    };
    await show(false, false);
    await check(false);
    await show(true, false);                                   // the keyboard's switch is not theirs
    const kb = await check(false);
    assert.equal(kb.items.filter((i) => i.surface === "keyboard").length, 7);
    assert.equal((await call("GET", `${PEOPLE}/${who("omar")}/timeline?surface=requests`)).status, 403);

    await show(false, true);
    const all = await check(true);
    inOrder(all.items);
    assert.ok(!all.items.some((i) => i.surface === "keyboard"));
    assert.equal((await call("GET", `${PEOPLE}/${who("omar")}/timeline?surface=keyboard`)).status, 403);
    const requests = (await page("omar", "surface=requests")).items;
    assert.equal(requests.length, 10);
    const task = requests.find((i) => i.id === `at:${uid("task:omar:1")}`)!;
    assert.deepEqual([task.label, task.query, task.state, task.surface], ["Connected apps", "Send Layla the flight details", "done", "requests"]);
    assert.match(task.response!, /Sent to Layla/);
    const memory = requests.filter((i) => i.label === "Ask");
    assert.equal(memory.length, 6);
    assert.deepEqual([memory[0]!.query, memory[0]!.response], ["Tell Layla I land at 6", null]);
    assert.deepEqual([memory.at(-1)!.query, memory.at(-1)!.response], ["Send Layla the flight details", "Sent to Layla on WhatsApp."]);
    // What a task is waiting to send for him is from his mail: it is not read even now.
    assert.doesNotMatch(JSON.stringify(requests), /Hi Yusuf, 45 days works for us|gmail\.send|preview/);
    assert.deepEqual((await person("omar")).surfaces.filter((s) => s.hidden).map((s) => s.id), ["keyboard"]);
    await show(false, false);
  });

  await t.test("with the keyboard switched on its rows are in the timeline, and a row its owner deleted never is", async () => {
    await show(true, true);
    const all = await walk("asha");
    assert.deepEqual(all.pages, [40, 40, 40, 26]);
    inOrder(all.items);
    const keyboard = all.items.filter((i) => i.surface === "keyboard");
    assert.equal(keyboard.length, 60);
    assert.equal(all.items.length, 68 + 16 + 1 + 1 + 60);
    const kind = (k: string) => keyboard.filter((i) => i.label.endsWith(` · ${k}`)).length;
    assert.deepEqual([kind("voice"), kind("typing"), kind("draft")], [30, 20, 10]);
    const newest = keyboard[0]!;
    assert.deepEqual([newest.label, newest.query, newest.response, newest.by, newest.session, newest.state, newest.usd],
      ["Keyboard · Notes · voice", "note to self buy printer paper and call the plumber", "Buy printer paper. Call the plumber.", null, null, null, null]);
    assert.ok(keyboard.every((i) => i.id.startsWith("k:") && i.query && /^Keyboard · /.test(i.label)));
    assert.ok(!keyboard.some((i) => i.id === `k:${uid("kb:asha:deleted")}`));
    assert.deepEqual(new Set(keyboard.map((i) => i.id)), new Set(Array.from({ length: 60 }, (_, n) => `k:${uid(`kb:asha:${n}`)}`)));
    assert.deepEqual((await walk("asha", "surface=keyboard")).items.map((i) => i.id), keyboard.map((i) => i.id));
    assert.equal((await walk("asha", `q=${encodeURIComponent("printer paper")}`)).items.length, keyboard.filter((i) => /printer paper/i.test(`${i.query} ${i.response}`)).length);

    // The deleted row: counted nowhere, and its words on no page, even searched for.
    assert.equal((await sql("select 1 from public.cleanup_history where id = $1 and deleted_at is not null and input like 'DELETED-%'", [uid("kb:asha:deleted")])).length, 1);
    assert.doesNotMatch(all.text, /DELETED-/);
    assert.doesNotMatch((await call("GET", `${PEOPLE}/${who("asha")}`)).text, /DELETED-/);
    assert.deepEqual((await page("asha", "q=DELETED-")).items, []);
    assert.deepEqual((await page("asha", "q=deleted%20by%20its%20owner")).items, []);
    assert.equal(holdingsOf(await person("asha")).keyboard, 60);
    assert.equal(holdingsOf(await person("asha")).notes, 2);

    const kabir = await walk("kabir");
    assert.equal(kabir.items.length, 40);
    assert.ok(kabir.items.every((i) => i.surface === "keyboard"));
  });

  await t.test("what is never shown is on no page of anybody's, with every switch on", async () => {
    await show(true, true);
    // It is all there to be leaked: each of these tables has rows whose words begin NEVER-SHOWN.
    const there = (await sql<Record<string, number>>(
      `select (select count(*)::int from public.notes where summary like 'NEVER-SHOWN%') as notes, (select count(*)::int from public.book_entries where what like 'NEVER-SHOWN%') as book,
              (select count(*)::int from public.calendar_events where title like 'NEVER-SHOWN%') as events, (select count(*)::int from public.calendar_tasks where title like 'NEVER-SHOWN%') as todos,
              (select count(*)::int from public.thread_messages where text like 'NEVER-SHOWN%') as messages, (select count(*)::int from public.media_items where text like 'NEVER-SHOWN%') as files,
              (select count(*)::int from public.plan_captures where words like 'NEVER-SHOWN%') as captures, (select count(*)::int from public.plan_calls where opening like 'NEVER-SHOWN%') as calls,
              (select count(*)::int from public.wall_friends where imagined like 'NEVER-SHOWN%') as wall, (select count(*)::int from public.oracle_people where sky::text like '%NEVER-SHOWN%') as charts`))[0]!;
    assert.deepEqual(there, { notes: 5, book: 7, events: 10, todos: 13, messages: 12, files: 8, captures: 2, calls: 6, wall: 2, charts: 3 });
    // What bots remember of people is written plainly, with no mark on it: those words are looked for one by one.
    const remembered = (await sql<{ w: string }>("select fact as w from public.bot_facts union select summary from public.bot_threads where summary <> ''")).map((x) => x.w);
    assert.ok(remembered.length >= 9);

    let pages = 0;
    const clean = (text: string, what: string) => {
      pages++;
      assert.ok(!text.includes("NEVER-SHOWN"), `${what} shows what is never shown`);
      assert.ok(!text.includes("DELETED-"), `${what} shows a deleted row`);
      for (const w of remembered) assert.ok(!text.includes(w), `${what} shows what a bot remembers: ${w}`);
    };
    for (const query of ["", "page=2", "sort=name", "q=never", "q=NEVER-SHOWN", "filter=paying"]) clean((await call("GET", `${PEOPLE}?${query}`)).text, `the list (${query})`);
    const ids = (await sql<{ id: string }>("select id::text as id from auth.users where deleted_at is null")).map((x) => x.id);
    assert.equal(ids.length, 59);
    for (const id of ids) {
      clean((await call("GET", `${PEOPLE}/${id}`)).text, `the page of ${id}`);
      let before: string | null = null;
      for (let i = 0; i < 60; i++) {
        const r = await call("GET", `${PEOPLE}/${id}/timeline${before ? `?before=${encodeURIComponent(before)}` : ""}`);
        assert.equal(r.status, 200, r.text);
        clean(r.text, `the timeline of ${id}`);
        before = (r.body as Timeline).next;
        if (!before) break;
      }
      // Looked for by name, too.
      const found = await call("GET", `${PEOPLE}/${id}/timeline?q=NEVER-SHOWN`);
      assert.deepEqual(found.body, { items: [], next: null });
    }
    assert.ok(pages > 59 * 2);
    // Asha told Talk about her hotel, and that is in her timeline; the Book's own copy of it is not.
    const asha = await walk("asha", "q=Samode");
    assert.deepEqual(asha.items.map((i) => i.surface), ["talk"]);
    await show(false, false);
  });

  // ---- who looked -----------------------------------------------------------------------------

  await t.test("opening a person's page, their timeline, and words the app calls private is written down", async () => {
    db.prepare("DELETE FROM insight_views").run();
    const views = async (): Promise<ViewRow[]> => (await call("GET", "/api/insights/views")).body;
    const of = async (what: string) => (await views()).filter((v) => v.what === what);

    await list();                                              // the list is not a person
    assert.deepEqual(await views(), []);

    await person("asha");
    await person("asha");
    const profile = await of("profile");
    assert.equal(profile.length, 2);                           // every opening
    assert.deepEqual([profile[0]!.by, profile[0]!.person, profile[0]!.personLabel], ["owner@example.online", who("asha"), "Asha Rao"]);
    assert.ok(Date.now() - profile[0]!.at < 60_000);

    await show(false, false);
    await walk("asha");                                        // three screenfuls
    await page("asha", "surface=talk");
    assert.equal((await of("timeline")).length, 1);            // once an hour, however many screenfuls
    assert.deepEqual([(await of("timeline"))[0]!.person, (await of("timeline"))[0]!.personLabel], [who("asha"), "Asha Rao"]);
    assert.equal((await of("private")).length, 0);             // nothing private was in those answers

    // A refusal shows nobody anything, and writes nothing.
    assert.equal((await call("GET", `${PEOPLE}/${who("asha")}/timeline?surface=keyboard`)).status, 403);
    assert.equal((await of("private")).length, 0);

    await show(true, false);
    await page("asha", "surface=talk");                        // switched on, but this answer has none of it
    assert.equal((await of("private")).length, 0);
    await page("asha", "surface=keyboard");
    await page("asha");
    const priv = await of("private");
    assert.equal(priv.length, 2);                              // each answer that carried private words
    assert.deepEqual([priv[0]!.by, priv[0]!.person, priv[0]!.personLabel], ["owner@example.online", who("asha"), "Asha Rao"]);
    assert.equal((await of("timeline")).length, 1);

    // Someone known only by a phone number, and someone with nothing at all.
    await person("kabir");
    await person("noor");
    await page("kabir");
    const kabir = (await views()).filter((v) => v.person === who("kabir"));
    assert.deepEqual(kabir.map((v) => v.what).sort(), ["private", "profile", "timeline"]);
    assert.ok(kabir.every((v) => v.personLabel === "Kabir Singh"));
    assert.equal((await views()).find((v) => v.person === who("noor"))!.personLabel, "Someone with no name");

    // A team member's looking is theirs.
    const r = await call("GET", `${PEOPLE}/${who("asha")}/timeline`, undefined, "priya");
    assert.equal(r.status, 200);
    const hers = (await views()).filter((v) => v.by === "priya@example.online");
    assert.deepEqual(hers.map((v) => v.what).sort(), ["private", "timeline"]);
    await show(false, false);
  });

  await t.test("the People pages open for an owner and a team member who was let in, and for nobody else", async () => {
    const before = (db.prepare("SELECT count(*) AS n FROM insight_views").get() as { n: number }).n;
    for (const url of [PEOPLE, `${PEOPLE}?q=asha`, `${PEOPLE}/${who("asha")}`, `${PEOPLE}/${who("asha")}/timeline`, `${PEOPLE}/${who("asha")}/timeline?surface=talk`]) {
      const sam = await call("GET", url, undefined, "sam");
      assert.equal(sam.status, 403, url);
      assert.equal(sam.body.error, "The People pages aren't open to your login. An owner of this dashboard can open them for you.");
      assert.doesNotMatch(sam.text, /Asha|asha@example/);
      const nobody = await app.inject({ method: "GET", url });
      assert.equal(nobody.statusCode, 401, url);
    }
    assert.equal((db.prepare("SELECT count(*) AS n FROM insight_views").get() as { n: number }).n, before);       // a refusal is not a look

    assert.equal((await list("", "priya")).total, 59);
    const page1 = await call("GET", `${PEOPLE}/${who("asha")}`, undefined, "priya");
    assert.equal(page1.status, 200);
    assert.equal(page1.body.person.name, "Asha Rao");
    assert.equal((await call("GET", `${PEOPLE}/${who("asha")}/timeline`, undefined, "priya")).body.items.length, 40);
    // Let in to look, not to switch on what is private: that is an owner's.
    assert.equal((await call("PUT", "/api/insights/source", { show: { keyboard: true } }, "priya")).status, 403);
    assert.equal((await call("GET", `${PEOPLE}/${who("asha")}/timeline?surface=keyboard`, undefined, "priya")).status, 403);
  });

  await t.test("an id that is nobody's is not found: unknown, deleted, or not an id at all", async () => {
    const before = (db.prepare("SELECT count(*) AS n FROM insight_views").get() as { n: number }).n;
    for (const id of [uid("person:nobody"), who("farid"), "x", "67b5b1e7", `${who("asha")}0`, "67b5b1e7-6dc3-708f-dbe2-75212135zzzz", "'%20or%201=1--", "null"]) {
      for (const tail of ["", "/timeline", "/timeline?surface=talk", "/timeline?surface=keyboard"]) {
        const r = await call("GET", `${PEOPLE}/${id}${tail}`);
        assert.equal(r.status, 404, `${id}${tail}`);
        assert.deepEqual(r.body, { error: "No such person." });
      }
    }
    assert.equal((db.prepare("SELECT count(*) AS n FROM insight_views").get() as { n: number }).n, before);
    // Farid is deleted, not gone: the account is still in the database.
    assert.equal((await sql("select 1 from auth.users where id = $1 and deleted_at is not null", [who("farid")])).length, 1);
    // The same id in capitals is the same person.
    assert.equal((await call("GET", `${PEOPLE}/${who("asha").toUpperCase()}`)).body.person.name, "Asha Rao");
  });

  // ---- the awkward cases, on somebody made for them -------------------------------------------

  await t.test("many things at one moment, very long words, and signs a search could misread", async () => {
    const edge = uid("person:edge");
    await sql("insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data, created_at) values ($1, 'edge@example.com', '{\"provider\":\"email\"}', '{}', now() - interval '2 days')", [edge]);
    await sql("insert into public.profiles (user_id, full_name) values ($1, '100% Edge_Case') on conflict (user_id) do update set full_name = excluded.full_name", [edge]);
    // Ninety keyboard rows written in the same microsecond, and forty-five conversations each asked something at the same millisecond.
    await sql(`insert into public.cleanup_history (id, user_id, kind, target_app, input, output, created_at)
      select md5('edge:kb:' || n)::uuid, $1, 'typing', null, 'same moment ' || n, 'Same moment ' || n || '.', date_trunc('second', now() - interval '1 hour') from generate_series(1, 90) n`, [edge]);
    await sql(`insert into public.bot_sessions (id, user_id, bot, title, started_ms, touched_ms)
      select md5('edge:session:' || n)::uuid, $1, 'talk', 'Tie ' || n, 1, 1 from generate_series(1, 45) n`, [edge]);
    await sql(`insert into public.bot_chat_turns (id, user_id, bot, role, text, extra, at_ms, session_id)
      select md5('edge:turn:' || n || ':' || r)::uuid, $1, 'talk', r, case when r = 'me' then 'tie ask ' || n else 'tie answer ' || n end, '{}',
             (extract(epoch from date_trunc('second', now() - interval '2 hours')) * 1000)::bigint + case when r = 'me' then 0 else 1 end, md5('edge:session:' || n)::uuid
      from generate_series(1, 45) n, (values ('me'), ('bot')) v(r)`, [edge]);
    // An ask and its answer written in the very same millisecond, and words far longer than a page shows.
    await sql(`insert into public.bot_chat_turns (id, user_id, bot, role, text, extra, at_ms, session_id) values
      (md5('edge:same:bot')::uuid, $1, 'plan', 'bot', 'the answer of the same millisecond', '{"paise": 5}', 1700000000000, null),
      (md5('edge:same:me')::uuid, $1, 'plan', 'me', 'the ask of the same millisecond', '{}', 1700000000000, null),
      (md5('edge:long:me')::uuid, $1, 'unlisted-bot', 'me', repeat('long ask ', 1000), '{}', 1700000100000, null),
      (md5('edge:long:bot')::uuid, $1, 'unlisted-bot', 'bot', repeat('😀', 6000), '{}', 1700000100001, null),
      (md5('edge:pct:me')::uuid, $1, 'talk', 'me', 'Is 100% of a_b the same as a%b?', '{}', 1700000200000, null),
      (md5('edge:pct:bot')::uuid, $1, 'talk', 'bot', '', '{"images": [{"id": "i1", "type": "image/png"}]}', 1700000200001, null),
      (md5('edge:empty:me')::uuid, $1, 'talk', 'me', '', '{"files": [{"id": "f1"}]}', 1700000300000, null),
      (md5('edge:empty:bot')::uuid, $1, 'talk', 'bot', '', '{}', 1700000300001, null)`, [edge]);

    await show(true, true);
    const found = await list(`q=${encodeURIComponent("100% edge_")}`);
    assert.deepEqual(found.people.map((x) => [x.name, x.asks30]), [["100% Edge_Case", 90 + 45]]);
    assert.equal((await list()).counts.total, 60);

    const r = await call("GET", `${PEOPLE}/${edge}`);
    const counts = Object.fromEntries((r.body as PersonPage).surfaces.map((s) => [s.id, s.count]));
    assert.deepEqual(counts, { talk: 45 + 2, bot: 2, keyboard: 90 });

    // Walking it: ties at a page's edge neither repeat nor go missing.
    const items: Interaction[] = [];
    let before: string | null = null;
    const sizes: number[] = [];
    for (let i = 0; i < 20; i++) {
      const tl = (await call("GET", `${PEOPLE}/${edge}/timeline${before ? `?before=${encodeURIComponent(before)}` : ""}`)).body as Timeline;
      items.push(...tl.items);
      sizes.push(tl.items.length);
      before = tl.next;
      if (!before) break;
    }
    assert.deepEqual(sizes, [40, 40, 40, 19]);
    inOrder(items);
    assert.equal(items.filter((i) => i.surface === "keyboard").length, 90);
    const ties = items.filter((i) => /^tie ask \d+$/.test(i.query ?? ""));
    assert.equal(ties.length, 45);
    assert.equal(new Set(ties.map((i) => i.response)).size, 45);                 // each ask has an answer of its own
    assert.ok(ties.every((i) => i.response === i.query!.replace("ask", "answer") && i.sessionTitle === i.query!.replace("tie ask", "Tie")));
    assert.ok(!items.some((i) => i.query === null), "an answer was taken for a turn the bot began");

    const same = items.find((i) => i.id === `t:${uid("edge:same:me")}`)!;
    assert.deepEqual([same.query, same.response, same.label, same.surface], ["the ask of the same millisecond", "the answer of the same millisecond", "Nudj", "bot"]);
    const long = items.find((i) => i.id === `t:${uid("edge:long:me")}`)!;
    assert.deepEqual([long.query!.length, long.cut, long.label], [6000, true, "unlisted-bot"]);   // a bot nobody lists goes by its slug
    assert.equal(long.response, "😀".repeat(6000));              // six thousand characters exactly is whole (an emoji is one); only the ask was cut
    assert.equal(same.cut, false);
    const pct = items.find((i) => i.id === `t:${uid("edge:pct:me")}`)!;
    assert.equal(pct.response, "(no words: it made a picture)");
    const empty = items.find((i) => i.id === `t:${uid("edge:empty:me")}`)!;
    assert.deepEqual([empty.query, empty.response], ["(no words: they sent a file)", "(no words)"]);

    const q = async (text: string) => ((await call("GET", `${PEOPLE}/${edge}/timeline?q=${encodeURIComponent(text)}`)).body as Timeline).items.map((i) => i.id);
    assert.deepEqual(await q("100%"), [pct.id]);
    assert.deepEqual(await q("a_b"), [pct.id]);
    assert.deepEqual(await q("a%b"), [pct.id]);
    assert.deepEqual(await q("a_b?"), []);
    assert.deepEqual(await q("\\"), []);
    assert.deepEqual((await q("SAME MOMENT 9")).sort(), [`k:${uid("edge:kb:9")}`, `k:${uid("edge:kb:90")}`].sort());
    await show(false, false);
  });

  await t.test("an older database, without some of the app's tables, still answers: what it lacks counts as nothing", async () => {
    await sql(`drop table if exists public.cleanup_history, public.errands, public.code_worklog, public.meeting_asks, public.token_uses, public.person_context,
      public.razorpay_subscriptions, public.you_spend, public.account_deletions, public.personalities, public.bot_sessions, public.wall_friends cascade`);
    await sql("alter table public.bot_chat_turns drop column if exists session_id");
    // Saving the connection again is what makes the dashboard look at the tables afresh.
    const again = await call("PUT", "/api/insights/source", { url: world.url, show: { keyboard: true, requests: true } });
    assert.equal(again.status, 200, again.text);

    const all = await everyone("sort=cost");
    assert.equal(all.length, 60);
    const vikram = all.find((x) => x.id === who("vikram"))!;
    assert.deepEqual([vikram.plan, vikram.paying], ["Free", false]);                  // his plan was Razorpay's
    near(vikram.usd30, usd(5980));                                                    // the jobs are still there
    assert.equal(all.find((x) => x.id === who("kabir"))!.asks30, 0);
    assert.equal(all.filter((x) => x.paying).length, 4);

    const omar = await person("omar");
    const o = holdingsOf(omar);
    assert.deepEqual([o.keyboard, o.errands, o.meetingAsks, o.asked, o.sessions], [undefined, undefined, undefined, undefined, undefined]);
    assert.deepEqual([o.turns, o.tasks, o.routines, o.meetings], [18, 4, 2, 2]);
    assert.deepEqual(surfacesOf(omar), { talk: 10, routine: 2, computer: 4, research: 3, discover: 3, requests: 4 });
    assert.deepEqual([omar.person.keepsHistory, omar.person.aiConsentAt, omar.person.deleteAt, omar.usage.tokensIn30, omar.usage.byModel.length], [null, null, null, 0, 0]);
    const tl = await walk("omar");
    assert.equal(tl.items.length, 10 + 2 + 4 + 3 + 3 + 4);
    inOrder(tl.items);
    assert.ok(tl.items.filter((i) => i.surface === "talk").every((i) => i.session === null && i.sessionTitle === null));

    const jobs = (await page("vikram", "surface=xode.job")).items;
    assert.equal(jobs.length, 6);
    assert.equal(jobs.find((i) => i.id === `xj:${uid("job:vikram:3")}`)!.response, "It failed: No model could be reached just now. Nothing was committed; try again in a little while.");
    assert.equal((await call("GET", `${PEOPLE}/${who("omar")}/timeline?surface=keyboard`)).status, 200);     // switched on; there is just nothing to read
    assert.deepEqual((await page("kabir")), { items: [], next: null });

    // Older still: no chats, no jobs, no purchases, no phones. Every page answers, with less on it.
    await sql("drop table if exists public.bot_chat_turns, public.code_jobs, public.entitlements, public.push_tokens, public.bots, public.code_projects cascade");
    assert.equal((await call("PUT", "/api/insights/source", { url: world.url })).status, 200);
    const few = await everyone("sort=asks&filter=all");
    assert.equal(few.length, 60);
    assert.ok(few.every((x) => x.asks30 === 0 && x.usd30 === 0 && x.plan === "Free" && !x.paying));
    assert.ok(few.some((x) => x.lastActiveAt));                                       // sign-ins and the app's last-seen are still known
    const bare = await person("vikram");
    assert.deepEqual([bare.plan.source, bare.usage.asksAll, bare.usage.usdAll, bare.usage.daily.length, bare.usage.byPart.length], ["none", 0, 0, 30, 0]);
    assert.deepEqual(bare.devices.map((d) => d.kind).sort(), ["computer", "computer", "terminal"]);
    assert.deepEqual(surfacesOf(bare), { "xode.chat": 4 });
    assert.deepEqual((await walk("vikram")).items.map((i) => i.label), Array(4).fill("Xode · a project"));
    assert.equal((await walk("omar")).items.length, 2 + 4 + 3 + 3 + 4);
  });
});
