import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cp, mkdtemp, readdir, rm, symlink } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import SqliteDatabase from "better-sqlite3";
import type { Actor, OperationInput, OperationName } from "../src/contract/index.ts";
import {
  createCredential,
  createMember,
  createService,
  revokeCredential,
  updateMember,
  verifyToken,
} from "../src/core/index.ts";
import { type Db, openDatabase } from "../src/db/open.ts";
import { withCredentials } from "../src/server/auth.ts";
import { createHttpServer } from "../src/server/http.ts";
import { createThrottle } from "../src/server/throttle.ts";

const PASSWORD = "correct horse battery";

/** 一位用令牌登录的管理员 lead、一个 Agent，以及真实的 HTTP 服务。 */
async function start(t: TestContext) {
  const db = await openDatabase(":memory:");
  const lead = await createMember(db, { handle: "lead", kind: "human" });
  await createMember(db, { handle: "codex", kind: "agent" });
  const service = withCredentials(db, createService({ db }));
  const server = createHttpServer({ db, service });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    await db.destroy();
  });

  const post = async (path: string, body: unknown, cookie = "", method = "POST") => {
    const response = await fetch(base + path, {
      method,
      headers: {
        origin: base,
        cookie,
        "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/140.0 Safari/537.36",
        ...(typeof body === "string" ? {} : { "content-type": "application/json" }),
      },
      ...(method === "POST" && { body: typeof body === "string" ? body : JSON.stringify(body) }),
    });
    const text = await response.text();
    return {
      status: response.status,
      cookie: response.headers.getSetCookie()[0]?.split(";")[0] ?? "",
      attributes: response.headers.getSetCookie()[0] ?? "",
      body: text ? JSON.parse(text) : null,
    };
  };
  const me = async (cookie: string) => {
    const query = "{ memberMe { data { handle admin hasPassword } } }";
    const { status, body } = await post("/graphql", { query }, cookie);
    return status === 200 ? body.data.memberMe.data : status;
  };
  const idOf = async (handle: string) =>
    (
      await db
        .selectFrom("member")
        .select("id")
        .where("handle", "=", handle)
        .executeTakeFirstOrThrow()
    ).id;
  const as = async (handle: string) => {
    const actor: Actor = { memberId: await idOf(handle), session: { key: "web" } };
    if (handle === "codex") actor.session.key = "a";
    return {
      do: async <N extends OperationName>(name: N, input: OperationInput<N>, key?: string) =>
        (await service.execute(actor, name, input, key ? { idempotencyKey: key } : {})).data,
      members: async () => (await service.query(actor, "member.list", {})).data,
      teams: async () => (await service.query(actor, "team.list", { mine: true })).data,
      invites: async () => (await service.query(actor, "invite.list", {})).data,
      credentials: async (member?: string) =>
        (await service.query(actor, "credential.list", member ? { member } : {})).data,
      events: async () => {
        const rows = await db.selectFrom("event").select("payload").orderBy("seq").execute();
        return rows.map((row) => JSON.parse(row.payload));
      },
    };
  };
  return { db, base, lead, post, me, as, idOf };
}
type App = Awaited<ReturnType<typeof start>>;

const tokenOf = (path: string | null) => path?.split("#")[1] ?? "";

async function invite(app: App, teams: string[] = []) {
  const { invite, path } = await (await app.as("lead")).do("invite.create", { teams });
  return { id: invite.id, token: tokenOf(path) };
}
const join_ = (app: App, token: string, handle: string, password = PASSWORD) =>
  app.post("/account/register", { token, handle, name: `${handle} 的名字`, password });

test("凭邀请注册，加入团队并直接登录，之后用密码再次登录", async (t) => {
  const app = await start(t);
  const lead = await app.as("lead");
  await lead.do("team.create", { key: "FE", name: "前端", members: [] });
  const { token } = await invite(app, ["FE"]);

  const preview = await app.post("/account/invite", { token });
  assert.deepEqual(preview.body, {
    workspace: "Signal",
    teams: [{ key: "FE", name: "前端" }],
  });
  const joined = await join_(app, token, "anna");
  assert.equal(joined.status, 204);
  assert.match(joined.attributes, /HttpOnly; SameSite=Strict; Max-Age=77\d{5}$/);
  assert.deepEqual(await app.me(joined.cookie), {
    handle: "anna",
    admin: false,
    hasPassword: true,
  });
  const anna = await app.as("anna");
  assert.deepEqual(
    (await anna.teams()).map((team) => team.key),
    ["FE"],
  );
  const id = await app.idOf("anna");
  const events = (await lead.events()).slice(-2);
  assert.deepEqual(
    events.map((e) => [e.object, e.name, e.action, e.changes]),
    [
      ["member", "anna 的名字", "created", {}],
      ["team", "前端", "edited", { members: [[], [id]] }],
    ],
  );

  // 同一链接可供多人使用，登录名不能重复。
  assert.equal((await join_(app, token, "anna")).status, 400);
  assert.equal((await join_(app, token, "ben")).status, 204);

  await app.post("/session", "", joined.cookie, "DELETE");
  assert.equal(await app.me(joined.cookie), 401);
  const again = await app.post("/session", { handle: "@Anna", password: PASSWORD });
  assert.equal((await app.me(again.cookie)).handle, "anna");
  const [login] = await anna.credentials("me");
  assert.deepEqual([login?.name, login?.login], ["Chrome · macOS", true]);

  for (const [handle, password] of [
    ["anna", "wrong password"],
    ["nobody", PASSWORD],
    ["lead", ""],
  ]) {
    const refused = await app.post("/session", { handle, password });
    assert.deepEqual([refused.status, refused.body.errors[0].message], [401, "登录名或密码不正确"]);
  }
});

test("没有有效邀请不能注册：错误、撤销、过期、邀请人被停用", async (t) => {
  const app = await start(t);
  const lead = await app.as("lead");
  const refused = async (token: string) => {
    for (const { status } of [
      await app.post("/account/invite", { token }),
      await join_(app, token, "eve"),
    ])
      assert.equal(status, 404);
  };
  await refused("inv_wrong");
  const revoked = await invite(app);
  await lead.do("invite.revoke", { invite: revoked.id });
  await refused(revoked.token);
  const expired = await invite(app);
  await app.db
    .updateTable("invite")
    .set({ expires_at: new Date().toISOString() })
    .where("id", "=", expired.id)
    .execute();
  await refused(expired.token);
  assert.deepEqual(await lead.invites(), []);

  await join_(app, (await invite(app)).token, "anna");
  await lead.do("member.update", { member: "@anna", admin: true });
  const annas = await (await app.as("anna")).do("invite.create", {});
  const reset = await (await app.as("anna")).do("member.reset_password", { member: "@lead" });
  await lead.do("member.update", { member: "@anna", disabled: true });
  await refused(tokenOf(annas.path));
  assert.equal((await app.post("/account/reset-link", { token: tokenOf(reset.path) })).status, 404);
  assert.equal((await app.post("/session", { handle: "anna", password: PASSWORD })).status, 401);

  // 密码太短、登录名不合格时不注册。
  const { token } = await invite(app);
  assert.equal((await join_(app, token, "eve", "short")).status, 400);
  assert.equal((await join_(app, token, "Eve")).status, 400);
  assert.ok(!(await lead.members()).some((m) => m.handle === "eve"));
});

test("普通成员只能管理自己和 Agent，不能取得他人身份", async (t) => {
  const app = await start(t);
  const lead = await app.as("lead");
  await join_(app, (await invite(app)).token, "anna");
  await join_(app, (await invite(app)).token, "ben");
  const anna = await app.as("anna");
  const denied: [OperationName, object][] = [
    ["member.create", { handle: "x", kind: "human" }],
    ["member.update", { member: "@ben", name: "x" }],
    ["member.update", { member: "@lead", disabled: true }],
    ["member.update", { member: "me", admin: true }],
    ["member.reset_password", { member: "@lead" }],
    ["credential.create", { member: "@lead" }],
    ["credential.revoke", { credential: app.lead.id }],
    ["invite.create", {}],
  ];
  for (const [name, input] of denied)
    await assert.rejects(anna.do(name, input as never), { code: "not_allowed" }, name);
  await assert.rejects(anna.credentials("@lead"), { code: "not_allowed" });
  await assert.rejects(anna.invites(), { code: "not_allowed" });
  const visible = new Set((await anna.credentials()).map((c) => c.memberId));
  assert.deepEqual(visible, new Set([await app.idOf("anna"), await app.idOf("codex")]));

  await anna.do("member.update", { member: "me", name: "安娜" });
  await anna.do("member.create", { handle: "helper", kind: "agent" });
  await anna.do("credential.create", { member: "@codex" });

  const codex = await app.as("codex");
  for (const [name, input] of [...denied, ["invite.accept", { token: "x" }]] as typeof denied)
    await assert.rejects(codex.do(name, input as never), { code: "human_required" }, name);

  await assert.rejects(lead.do("member.update", { member: "me", admin: false }), {
    code: "not_allowed",
  });
  await assert.rejects(lead.do("member.update", { member: "@codex", admin: true }), {
    code: "invalid_input",
  });
  await lead.do("member.update", { member: "@anna", admin: true });
  await lead.do("member.update", { member: "me", admin: false });
  await assert.rejects(lead.do("invite.create", {}), { code: "not_allowed" });
});

test("停用人时可一并撤销由其签发的 Agent 令牌，别人签发的不受影响", async (t) => {
  const app = await start(t);
  await join_(app, (await invite(app)).token, "bob");
  const [lead, bob] = [await app.as("lead"), await app.as("bob")];
  const his = await bob.do("credential.create", { member: "@codex", name: "笔记本" });
  const made = await bob.do("member.create", { handle: "helper", kind: "agent" });
  const other = await lead.do("credential.create", { member: "@codex", name: "服务器" });
  assert.equal(his.credential.createdBy, await app.idOf("bob"));
  assert.equal(made.credential.createdBy, await app.idOf("bob"));

  await assert.rejects(lead.do("member.update", { member: "@bob", revokeIssued: true }), {
    code: "invalid_input",
  });
  const valid = async () =>
    Promise.all(
      [his, made, other].map(async ({ token }) => Boolean(await verifyToken(app.db, token ?? ""))),
    );
  await lead.do("member.update", { member: "@bob", disabled: true });
  assert.deepEqual(await valid(), [true, true, true]);
  await lead.do("member.update", { member: "@bob", disabled: true, revokeIssued: true });
  assert.deepEqual(await valid(), [false, false, true]);
  const revoked = (await lead.events()).filter((event) => event.action === "revoked");
  assert.deepEqual(revoked.map((event) => event.name).sort(), ["codex", "helper"]);
});

test("令牌记下最近使用的时间，几分钟内只写一次", async (t) => {
  const app = await start(t);
  const lead = await app.as("lead");
  const { credential, token } = await lead.do("credential.create", { member: "@codex" });
  const usedAt = async () =>
    (await lead.credentials("@codex")).find(({ id }) => id === credential.id)?.lastUsedAt ?? null;
  assert.equal(await usedAt(), null);
  await verifyToken(app.db, token ?? "");
  const first = await usedAt();
  assert.ok(first);
  await verifyToken(app.db, token ?? "");
  assert.equal(await usedAt(), first);
  const old = "2026-01-01T00:00:00.000Z";
  await app.db.updateTable("credential").set({ last_used_at: old }).execute();
  await verifyToken(app.db, token ?? "");
  assert.notEqual(await usedAt(), old);
});

test("命令行改成员和令牌也留下记录，没有操作者", async (t) => {
  const app = await start(t);
  const before = (await (await app.as("lead")).events()).length;
  const { id } = await createCredential(app.db, "codex", "备用");
  await updateMember(app.db, "codex", { scope: "后端" });
  await updateMember(app.db, "codex", { scope: "后端" });
  await revokeCredential(app.db, id);
  await assert.rejects(revokeCredential(app.db, id), /没有可撤销的凭据/);
  const rows = await app.db.selectFrom("event").selectAll().orderBy("seq").execute();
  const added = rows.slice(before);
  assert.ok(added.every((row) => row.session_id === null));
  assert.deepEqual(
    added.map((row) => JSON.parse(row.payload)).map((e) => [e.object, e.action, e.changes]),
    [
      ["credential", "created", {}],
      ["member", "edited", { scope: ["", "后端"] }],
      ["credential", "revoked", {}],
    ],
  );
});

test("已有账号的人打开邀请，直接加入团队；删除团队后邀请仍可注册", async (t) => {
  const app = await start(t);
  const lead = await app.as("lead");
  await lead.do("team.create", { key: "FE", name: "前端", members: [] });
  const { token } = await invite(app, ["FE", "fe"]);
  for (let i = 0; i < 2; i++) {
    const { teams } = await lead.do("invite.accept", { token });
    assert.deepEqual(
      teams.map((team) => team.key),
      ["FE"],
    );
  }
  assert.equal((await lead.events()).filter((e) => e.changes?.members).length, 1);
  const [team] = await lead.teams();
  await lead.do("team.delete", { team: team?.id ?? "" });
  assert.deepEqual((await lead.invites())[0]?.teams, []);
  assert.equal((await join_(app, token, "anna")).status, 204);
});

test("已有令牌的人设置密码；改密码退出其他登录，令牌不变", async (t) => {
  const app = await start(t);
  const { cookie } = await app.post("/session", app.lead.token);
  assert.equal((await app.me(cookie)).hasPassword, false);
  assert.equal((await app.post("/account/password", { password: PASSWORD }, cookie)).status, 204);

  const logIn = async (password: string) =>
    (await app.post("/session", { handle: "lead", password })).cookie;
  const [here, there] = [await logIn(PASSWORD), await logIn(PASSWORD)];
  const next = "another long password";
  const change = (current: string) =>
    app.post("/account/password", { current, password: next }, here);
  assert.equal((await change("wrong")).status, 400);
  assert.equal((await change(PASSWORD)).status, 204);
  assert.equal((await app.me(here)).handle, "lead");
  assert.equal(await app.me(there), 401);
  assert.equal((await app.me(cookie)).handle, "lead");
  assert.equal(await logIn(PASSWORD), "");
  assert.notEqual(await logIn(next), "");

  // 登录产生的凭据不能当令牌换另一份 Cookie，过期后失效。
  assert.equal((await app.post("/session", here.split("=")[1] ?? "")).status, 401);
  await app.db
    .updateTable("credential")
    .set({ expires_at: new Date().toISOString() })
    .where("login", "=", 1)
    .execute();
  assert.equal(await app.me(here), 401);
  // 跨站请求不能改密码。
  const crossed = await fetch(`${app.base}/account/password`, {
    method: "POST",
    headers: { origin: "https://evil.example", cookie },
    body: JSON.stringify({ current: next, password: PASSWORD }),
  });
  assert.equal(crossed.status, 403);
});

test("重设密码的链接只能用一次，新链接取代旧的，用后退出全部登录", async (t) => {
  const app = await start(t);
  const lead = await app.as("lead");
  const { cookie } = await join_(app, (await invite(app)).token, "anna");
  const link = async () =>
    tokenOf((await lead.do("member.reset_password", { member: "@anna" })).path);
  const [old, token] = [await link(), await link()];
  assert.equal((await app.post("/account/reset-link", { token: old })).status, 404);
  assert.equal((await app.post("/account/reset-link", { token })).body.handle, "anna");
  const password = "a brand new password";
  const done = await app.post("/account/reset", { token, password });
  assert.equal((await app.me(done.cookie)).handle, "anna");
  assert.equal(await app.me(cookie), 401);
  assert.equal((await app.post("/account/reset", { token, password })).status, 404);
  assert.equal((await app.post("/session", { handle: "anna", password: PASSWORD })).status, 401);
  await assert.rejects(lead.do("member.reset_password", { member: "@codex" }), {
    code: "invalid_input",
  });
});

test("密文不写入事件和幂等记录，库中也没有原文", async (t) => {
  const app = await start(t);
  const lead = await app.as("lead");
  const first = await lead.do("invite.create", {}, "k1");
  assert.equal((await lead.do("invite.create", {}, "k1")).path, null);
  const reset = await lead.do("member.reset_password", { member: "@lead" }, "k2");
  await join_(app, tokenOf(first.path), "anna");
  const tables = ["event", "idempotency", "invite", "password_reset", "password"] as const;
  const stored = await Promise.all(
    tables.map((table) => app.db.selectFrom(table).selectAll().execute()),
  );
  for (const secret of [tokenOf(first.path), tokenOf(reset.path), PASSWORD])
    assert.ok(!JSON.stringify(stored).includes(secret));
});

test("失败次数过多时暂停，成功的不计，过后恢复", () => {
  let clock = 0;
  const attempt = createThrottle(() => clock);
  for (let i = 0; i < 5; i++) attempt({ a: 2 })?.();
  attempt({ a: 2, b: 9 });
  attempt({ a: 2 });
  assert.equal(attempt({ a: 2, b: 9 }), null);
  assert.ok(attempt({ b: 9 }));
  clock = 16 * 60 * 1000;
  assert.ok(attempt({ a: 2 }));
});

test("升级已有数据库：人都成为管理员，原有令牌照常可用", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "signal-upgrade-"));
  t.after(() => rm(directory, { recursive: true }));
  const file = join(directory, "signal.db");
  await openOld(directory, file);
  const sqlite = new SqliteDatabase(file);
  const columns = sqlite.pragma("table_info(member)") as { name: string }[];
  assert.ok(!columns.some((column) => column.name === "admin"));
  sqlite.exec(`insert into member (id, handle, name, kind, scope, created_at)
    values ('m1', 'tico', 'tico', 'human', '', 'x'), ('m2', 'codex', 'codex', 'agent', '', 'x')`);

  for (const id of ["m1", "m2"])
    sqlite
      .prepare(`insert into credential (id, member_id, name, token_hash, created_at)
        values (?, ?, 'default', ?, 'x')`)
      .run(id, id, createHash("sha256").update(`sgn_${id}`).digest("hex"));
  // 以往的签发记录：m2 的首份随成员一起建立，另一份单独签发。
  sqlite.exec(`insert into credential (id, member_id, name, token_hash, created_at)
      values ('c3', 'm2', '', 'h3', 'y'), ('c4', 'm2', '', 'h4', 'z');
    insert into session (id, member_id, key, created_at, last_write_at)
      values ('s1', 'm1', 'web', 'x', 'x');
    insert into event (seq, id, commit_id, type, session_id, payload, created_at) values
      (1, 'e1', 'k1', 'settings.updated', 's1',
        '{"object":"member","id":"m2","name":"codex","action":"created","changes":{}}', 'x'),
      (2, 'e2', 'k2', 'settings.updated', 's1',
        '{"object":"credential","id":"c3","name":"codex","action":"created","changes":{}}', 'y')`);
  sqlite.close();

  const db: Db = await openDatabase(file);
  t.after(() => db.destroy());
  const members = await db.selectFrom("member").select(["handle", "admin"]).execute();
  assert.deepEqual(members, [
    { handle: "tico", admin: 1 },
    { handle: "codex", admin: 0 },
  ]);
  const issuers = await db.selectFrom("credential").select(["id", "created_by"]).execute();
  assert.deepEqual(Object.fromEntries(issuers.map((c) => [c.id, c.created_by])), {
    m1: null,
    m2: "m1",
    c3: "m1",
    c4: null,
  });
  assert.equal((await verifyToken(db, "sgn_m1"))?.memberId, "m1");
  assert.equal((await verifyToken(db, "sgn_m2"))?.kind, "agent");
  assert.ok(await createCredential(db, "tico", "再发一份"));
});

/** 用 0021 之前的迁移建库。 */
async function openOld(directory: string, file: string) {
  const source = fileURLToPath(new URL("../src/", import.meta.url));
  const copy = join(directory, "src");
  await cp(source, copy, { recursive: true });
  await cp(
    fileURLToPath(new URL("../package.json", import.meta.url)),
    join(directory, "package.json"),
  );

  await symlink(
    fileURLToPath(new URL("../node_modules", import.meta.url)),
    join(directory, "node_modules"),
  );
  const migrations = join(copy, "db/migrations");
  for (const name of await readdir(migrations))
    if (name.slice(0, 4) >= "0021") await rm(join(migrations, name));
  const { openDatabase: open } = await import(pathToFileURL(join(copy, "db/open.ts")).href);
  await (await open(file)).destroy();
}
