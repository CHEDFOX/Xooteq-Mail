// Who may open what. An owner has everything; a team member has App insights
// only, and its People pages only when an owner says so. The proof that mail,
// companies, sending, forms and AI are closed to a team member is a walk over
// every route the app registered, so a route added later is covered too.
// node --test, no network and no Postgres.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import Fastify from "fastify";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "xm-team-"));
process.env.DASHBOARD_SECRET = "test-secret-test-secret-test-secret-1234";
process.env.MAIL_DOMAIN = "mail.example.online";
process.env.DASHBOARD_URL = "http://localhost";
process.env.WEB_DIR = path.join(process.env.DATA_DIR, "no-web");

const { buildApp } = await import("../server/app.ts");
const { db } = await import("../server/db.ts");
const { createOwner, hasOwner, login, requirePeople, COOKIE } = await import("../server/auth.ts");
const { addMember, listMembers } = await import("../server/team.ts");

const PASSWORD = "correct horse battery staple";
const OWNER_ONLY = "This is for the owner of this dashboard.";

const owner = createOwner("owner@example.online", PASSWORD, "The Owner");
const app = await buildApp({ logger: false });
test.after(() => app.close());

const tokenOf = (email: string, password = PASSWORD) => login(email, password, "127.0.0.1", "test")!.token;
type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
const call = async (token: string | null, method: Method, url: string, body?: unknown) => {
  const r = await app.inject({
    method, url,
    headers: { "x-xooteq": "1", ...(token ? { cookie: `${COOKIE}=${token}` } : {}) },
    ...(body !== undefined ? { payload: body as object } : method === "GET" ? {} : { payload: {} }),
  });
  let json: any = null;
  try { json = r.json(); } catch { /* not JSON */ }
  return { status: r.statusCode, body: json };
};

const ownerToken = tokenOf("owner@example.online");
const sam = addMember({ email: "sam@example.online", name: "Sam", password: PASSWORD, role: "team", canPeople: false });
const priya = addMember({ email: "priya@example.online", name: "Priya", password: PASSWORD, role: "team", canPeople: true });
const samToken = tokenOf("sam@example.online");
const priyaToken = tokenOf("priya@example.online");

test("a login is an owner unless it was added as a team member", async () => {
  assert.equal(owner.role, "owner");
  assert.equal(owner.canPeople, true);
  assert.equal(sam.role, "team");
  assert.equal(sam.canPeople, false);
  assert.equal(priya.canPeople, true);
  // A database from before roles: every login in it is an owner.
  db.prepare("INSERT INTO owners (email, name, pw_hash, created_at) VALUES ('old@example.online', '', 'x', 0)").run();
  const old = listMembers().find((m) => m.email === "old@example.online")!;
  assert.equal(old.role, "owner");
  assert.equal(old.canPeople, true);
  db.prepare("DELETE FROM owners WHERE email = 'old@example.online'").run();
});

test("a team member signs in the same way, and who-am-I names no company and nothing to set up", async () => {
  db.prepare(`INSERT INTO companies (id, name, domain, local, account_id, color, created_at)
    VALUES ('tailzu', 'Tailzu', 'tailzu.space', 'hello', 'acc1', '#119977', 0)`).run();
  const signIn = await call(null, "POST", "/api/auth/login", { email: "Sam@Example.online", password: PASSWORD });
  assert.equal(signIn.status, 200);
  assert.deepEqual(signIn.body.owner, { id: sam.id, email: "sam@example.online", name: "Sam", role: "team", canPeople: false });

  const me = await call(samToken, "GET", "/api/me");
  assert.equal(me.status, 200);
  assert.deepEqual(me.body.owner, { id: sam.id, email: "sam@example.online", name: "Sam", role: "team", canPeople: false });
  assert.deepEqual(me.body.companies, []);
  assert.deepEqual(me.body.setupMissing, []);

  const mine = await call(ownerToken, "GET", "/api/me");
  assert.equal(mine.body.owner.role, "owner");
  assert.equal(mine.body.owner.canPeople, true);
  assert.deepEqual(mine.body.companies.map((c: { id: string }) => c.id), ["tailzu"]);
  assert.ok(mine.body.setupMissing.length > 0);       // this test sets no Stalwart login, and an owner is told
});

// ---- the walk ---------------------------------------------------------------------------------

/** What anyone with a login may call (the spec's "member" routes), as "METHOD route". */
const MEMBER = new Set([
  "GET /api/me", "POST /api/me/password", "POST /api/auth/logout",
  "GET /api/auth/devices", "DELETE /api/auth/devices/:id", "GET /api/push/devices", "DELETE /api/push/register",
  "GET /api/insights/source", "POST /api/insights/catalog/refresh",
  "GET /api/insights/overview", "GET /api/insights/pipelines", "GET /api/insights/models", "GET /api/insights/costs",
]);
/** The People pages: an owner, or a team member who was let in. */
const PEOPLE = new Set(["GET /api/insights/people", "GET /api/insights/people/:id", "GET /api/insights/people/:id/timeline"]);
/** Signing in asks for no login. */
const OPEN = new Set(["POST /api/auth/login", "POST /api/auth/device"]);
/** Left for its own test below: walking it would sign the walker out. */
const LAST = "POST /api/auth/logout";
const routes = () => app.routeTable
  .filter((r) => r.url.startsWith("/api/") && !["HEAD", "OPTIONS"].includes(r.method))
  .map((r) => ({ key: `${r.method} ${r.url}`, method: r.method as Method, url: r.url.replace(/:[A-Za-z_]+/g, "x").replace(/\*/g, "x") }));

/** A route's address as written, and with a query string on it. */
const addresses = (r: { key: string; url: string }) => [r.url, `${r.url}?x=1`];

test("the walk sees the whole app", () => {
  const keys = new Set(routes().map((r) => r.key));
  assert.ok(keys.size >= 70, `only ${keys.size} routes`);
  for (const k of ["GET /api/c/:cid/session", "POST /api/c/:cid/jmap", "GET /api/unread", "GET /api/companies", "DELETE /api/companies/:cid",
    "GET /api/sending/*", "POST /api/sending", "GET /api/companies/:cid/forms", "GET /api/ai/providers", "GET /api/ai/runs",
    "GET /api/sending/apps/:app/users", "PUT /api/companies/:cid/users/source", "GET /api/team", "PUT /api/insights/source",
    "GET /api/insights/views", "GET /api/insights/source/saved", "DELETE /api/insights/source", "POST /api/push/register",
    "GET /api/me", "POST /api/me/password", "POST /api/auth/logout", "GET /api/auth/devices", "GET /api/insights/source",
    "POST /api/insights/catalog/refresh"]) {
    assert.ok(keys.has(k), `${k} is not in the route table`);
  }
});

test("nothing under /api answers without a login, except signing in", async () => {
  for (const r of routes()) {
    if (OPEN.has(r.key) || r.key === LAST) continue;
    for (const url of addresses(r)) {
      const res = await call(null, r.method, url);
      assert.equal(res.status, 401, `${r.method} ${url} answered ${res.status} to nobody`);
    }
  }
});

test("a team member reaches their own account and App insights, and is refused every other route", async () => {
  let refused = 0, reached = 0;
  for (const r of routes()) {
    if (OPEN.has(r.key) || r.key === LAST) continue;
    for (const url of addresses(r)) {
      const res = await call(samToken, r.method, url);
      if (MEMBER.has(r.key)) {
        assert.ok(res.status !== 401 && res.status !== 403, `${r.method} ${url} refused a team member (${res.status})`);
        reached++;
      } else if (PEOPLE.has(r.key)) {
        assert.equal(res.status, 403, `${r.method} ${url} answered ${res.status} to a team member without the People pages`);
        assert.match(res.body.error, /People pages/);
        const let_in = await call(priyaToken, r.method, url);
        assert.ok(let_in.status !== 401 && let_in.status !== 403, `${r.method} ${url} refused a team member with the People pages (${let_in.status})`);
      } else {
        assert.equal(res.status, 403, `${r.method} ${url} answered ${res.status} to a team member`);
        assert.equal(res.body.error, OWNER_ONLY);
        refused++;
      }
    }
  }
  assert.ok(refused >= 120, `${refused} refusals`);
  assert.ok(reached >= 16, `${reached} reached`);
  // Still signed in after all that, and nothing was changed on the way.
  assert.equal((await call(samToken, "GET", "/api/me")).status, 200);
  assert.equal((await call(samToken, "GET", "/api/insights/source")).body.connected, false);
  assert.equal(listMembers().length, 3);
  assert.equal((db.prepare("SELECT count(*) AS n FROM companies").get() as { n: number }).n, 1);
});

test("the People pages are for an owner, or a team member who was let in", async () => {
  const mini = Fastify();
  mini.get("/people", { preHandler: requirePeople }, async (req) => ({ who: req.owner!.email }));
  const get = (token?: string) => mini.inject({ method: "GET", url: "/people", headers: token ? { cookie: `${COOKIE}=${token}` } : {} });
  assert.equal((await get()).statusCode, 401);
  const no = await get(samToken);
  assert.equal(no.statusCode, 403);
  assert.match(no.json().error, /People pages aren't open to your login/);
  assert.equal((await get(priyaToken)).json().who, "priya@example.online");
  assert.equal((await get(ownerToken)).json().who, "owner@example.online");
  await mini.close();
});

test("a team member signs out, and changes their own password", async () => {
  const token = tokenOf("sam@example.online");
  assert.equal((await call(token, "POST", "/api/auth/logout")).status, 200);
  assert.equal((await call(token, "GET", "/api/me")).status, 401);

  const again = tokenOf("priya@example.online");
  assert.equal((await call(again, "POST", "/api/me/password", { current: "wrong", next: "another long password" })).status, 400);
  assert.equal((await call(again, "POST", "/api/me/password", { current: PASSWORD, next: "another long password" })).status, 200);
  assert.equal((await call(again, "GET", "/api/me")).status, 401);
  assert.equal(login("priya@example.online", PASSWORD, "127.0.0.1", "test"), null);
  const back = tokenOf("priya@example.online", "another long password");
  assert.equal((await call(back, "GET", "/api/me")).body.owner.canPeople, true);      // a new password changes nothing else
});

// ---- the team ---------------------------------------------------------------------------------

test("an owner lists the team, adds to it, and is told what is wrong with an addition", async () => {
  const list = await call(ownerToken, "GET", "/api/team");
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.map((m: { email: string }) => m.email), ["owner@example.online", "sam@example.online", "priya@example.online"]);
  const first = list.body[0];
  assert.deepEqual(Object.keys(first).sort(), ["canPeople", "createdAt", "email", "id", "lastSeen", "name", "role"]);
  assert.equal(first.role, "owner");
  assert.ok(Date.now() - first.lastSeen < 60_000, "the owner was just here");
  assert.doesNotMatch(JSON.stringify(list.body), /pw_hash|scrypt/);

  const added = await call(ownerToken, "POST", "/api/team", { email: " Dev@Example.online ", name: "Dev", password: "a password of length", role: "team", canPeople: true });
  assert.equal(added.status, 200, JSON.stringify(added.body));
  assert.deepEqual({ ...added.body, id: 0, createdAt: 0 }, { id: 0, email: "dev@example.online", name: "Dev", role: "team", canPeople: true, createdAt: 0, lastSeen: null });
  assert.equal((await call(tokenOf("dev@example.online", "a password of length"), "GET", "/api/me")).body.owner.role, "team");

  for (const [body, said] of [
    [{ email: "not an email", password: "a password of length", role: "team" }, /not an email address/],
    [{ email: "short@example.online", password: "too short", role: "team" }, /at least 10 characters/],
    [{ email: "dev@example.online", password: "a password of length", role: "team" }, /already signs in/],
    [{ email: "what@example.online", password: "a password of length", role: "admin" }, /an owner, or a team member/],
  ] as const) {
    const bad = await call(ownerToken, "POST", "/api/team", body);
    assert.equal(bad.status, 400, JSON.stringify(bad.body));
    assert.match(bad.body.error, said);
  }
  // An owner sees the People pages whatever was ticked.
  const co = await call(ownerToken, "POST", "/api/team", { email: "co@example.online", password: "a password of length", role: "owner", canPeople: false });
  assert.equal(co.body.role, "owner");
  assert.equal(co.body.canPeople, true);
});

test("an owner changes a member: the name, the People pages, the role, the password", async () => {
  const dev = listMembers().find((m) => m.email === "dev@example.online")!;
  const devToken = tokenOf("dev@example.online", "a password of length");

  const renamed = await call(ownerToken, "PATCH", `/api/team/${dev.id}`, { name: "Dev Patel", canPeople: false });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.body.name, "Dev Patel");
  assert.equal(renamed.body.canPeople, false);
  assert.equal((await call(devToken, "GET", "/api/me")).body.owner.canPeople, false);    // at once, on the session they already have

  // Made an owner, mail opens to them; made a team member again, it closes, and the People pages with it.
  assert.equal((await call(ownerToken, "PATCH", `/api/team/${dev.id}`, { role: "owner" })).body.canPeople, true);
  assert.equal((await call(devToken, "GET", "/api/companies")).status, 200);
  db.prepare("INSERT INTO push_devices (owner_id, token, created_at, last_seen) VALUES (?, 'ExponentPushToken[dev]', 0, 0)").run(dev.id);
  const demoted = await call(ownerToken, "PATCH", `/api/team/${dev.id}`, { role: "team" });
  assert.equal(demoted.body.role, "team");
  assert.equal(demoted.body.canPeople, false);
  assert.equal((await call(devToken, "GET", "/api/companies")).status, 403);
  assert.equal(db.prepare("SELECT 1 FROM push_devices WHERE owner_id = ?").get(dev.id), undefined);   // their phone hears no more about mail

  // A new password signs them out everywhere.
  assert.equal((await call(ownerToken, "PATCH", `/api/team/${dev.id}`, { password: "short" })).status, 400);
  assert.equal((await call(devToken, "GET", "/api/me")).status, 200);
  assert.equal((await call(ownerToken, "PATCH", `/api/team/${dev.id}`, { password: "a brand new password" })).status, 200);
  assert.equal((await call(devToken, "GET", "/api/me")).status, 401);
  assert.equal(login("dev@example.online", "a password of length", "127.0.0.1", "test"), null);
  assert.ok(login("dev@example.online", "a brand new password", "127.0.0.1", "test"));

  assert.equal((await call(ownerToken, "PATCH", `/api/team/${dev.id}`, { role: "boss" })).status, 400);
  assert.equal((await call(ownerToken, "PATCH", `/api/team/${dev.id}`, { canPeople: "yes" })).status, 400);
  assert.equal((await call(ownerToken, "PATCH", "/api/team/999999", { name: "Nobody" })).status, 404);
});

test("there is always an owner: the last one cannot be made a team member or removed", async () => {
  const co = listMembers().find((m) => m.email === "co@example.online")!;
  const coToken = tokenOf("co@example.online", "a password of length");
  // Two owners: either can step down, and nobody removes themselves.
  const self = await call(ownerToken, "DELETE", `/api/team/${owner.id}`);
  assert.equal(self.status, 400);
  assert.match(self.body.error, /your own login/);
  assert.equal((await call(ownerToken, "DELETE", `/api/team/${co.id}`)).status, 200);
  assert.equal((await call(coToken, "GET", "/api/me")).status, 401);               // their sessions went with them
  assert.equal(login("co@example.online", "a password of length", "127.0.0.1", "test"), null);
  assert.equal((await call(ownerToken, "DELETE", `/api/team/${co.id}`)).status, 404);

  // One owner left.
  const down = await call(ownerToken, "PATCH", `/api/team/${owner.id}`, { role: "team" });
  assert.equal(down.status, 400);
  assert.match(down.body.error, /only owner/);
  assert.equal((await call(ownerToken, "GET", "/api/me")).body.owner.role, "owner");
  assert.equal(hasOwner(), true);

  // A team member cannot be used to get around it either.
  assert.equal((await call(tokenOf("sam@example.online"), "PATCH", `/api/team/${sam.id}`, { role: "owner" })).status, 403);
  assert.equal((await call(tokenOf("sam@example.online"), "DELETE", `/api/team/${owner.id}`)).status, 403);

  const removed = await call(ownerToken, "DELETE", `/api/team/${sam.id}`);
  assert.deepEqual(removed.body, { ok: true });
  assert.ok(!listMembers().some((m) => m.email === "sam@example.online"));
});

// ---- from the server's shell ------------------------------------------------------------------

const cli = (args: string[], input = "", dataDir = process.env.DATA_DIR!) => spawnSync(process.execPath,
  ["--disable-warning=ExperimentalWarning", "server/cli.ts", ...args],
  { cwd: fileURLToPath(new URL("..", import.meta.url)), input, encoding: "utf8", env: { ...process.env, DATA_DIR: dataDir } });

test("cli add-member makes a team member who can sign in, with the People pages only when asked", async () => {
  const typed = "typed at the shell\ntyped at the shell\n";
  const a = cli(["add-member", "Ops@Example.online"], typed);
  assert.equal(a.status, 0, a.stderr + a.stdout);
  assert.match(a.stdout, /ops@example\.online can now sign in to App insights\./);
  const b = cli(["add-member", "lead@example.online", "--people"], typed);
  assert.equal(b.status, 0, b.stderr + b.stdout);
  assert.match(b.stdout, /People pages included/);

  const ops = await call(tokenOf("ops@example.online", "typed at the shell"), "GET", "/api/me");
  assert.deepEqual([ops.body.owner.role, ops.body.owner.canPeople], ["team", false]);
  const lead = await call(tokenOf("lead@example.online", "typed at the shell"), "GET", "/api/me");
  assert.deepEqual([lead.body.owner.role, lead.body.owner.canPeople], ["team", true]);

  const twice = cli(["add-member", "ops@example.online"], typed);
  assert.equal(twice.status, 1);
  assert.match(twice.stderr, /already has a login/);
  const short = cli(["add-member", "new@example.online"], "short\n".repeat(5));
  assert.equal(short.status, 1);
  assert.ok(!listMembers().some((m) => m.email === "new@example.online"));

  // reset-password leaves a team member a team member; create-owner makes them an owner.
  assert.equal(cli(["reset-password", "ops@example.online"], "typed once again!\ntyped once again!\n").status, 0);
  assert.equal(listMembers().find((m) => m.email === "ops@example.online")!.role, "team");
  assert.ok(login("ops@example.online", "typed once again!", "127.0.0.1", "test"));
  assert.equal(cli(["create-owner", "ops@example.online"], typed).status, 0);
  assert.equal(listMembers().find((m) => m.email === "ops@example.online")!.role, "owner");

  const usage = cli([]);
  assert.equal(usage.status, 2);
  assert.match(usage.stdout, /add-member EMAIL \[--people\]/);
});

test("a team member alone is not an owner: has-owner still says no", () => {
  const fresh = fs.mkdtempSync(path.join(os.tmpdir(), "xm-team-cli-"));
  assert.equal(cli(["has-owner"], "", fresh).status, 1);
  assert.equal(cli(["add-member", "first@example.online"], "typed at the shell\ntyped at the shell\n", fresh).status, 0);
  assert.equal(cli(["has-owner"], "", fresh).status, 1);
  assert.equal(cli(["create-owner", "boss@example.online"], "typed at the shell\ntyped at the shell\n", fresh).status, 0);
  assert.equal(cli(["has-owner"], "", fresh).status, 0);
});
