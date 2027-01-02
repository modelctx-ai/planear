import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, mock, test } from "node:test";
import { promisify } from "node:util";
import {
  type Actor,
  type Caller,
  operations,
  queries,
  SignalError,
  type SignalService,
} from "../src/contract/index.ts";
import { createCredential, createMember, revokeCredential } from "../src/core/index.ts";
import { type Db, openDatabase } from "../src/db/open.ts";
import { createHttpServer } from "../src/server/http.ts";

interface Call {
  actor: Actor;
  name: string;
  input: unknown;
  options?: unknown;
}

interface Body {
  data: { __schema: Record<"queryType" | "mutationType", { fields: { name: string }[] }> };
  errors: [{ message: string; extensions: { code: string; facts: object } }];
}

let calls: Call[] = [];
let respond: (call: Call) => unknown;
/** 只验证接口层，业务结果由各测试给定。 */
const service = {
  async execute(actor: Actor, name: string, input: unknown, options: unknown) {
    const call = { actor, name, input, options };
    calls.push(call);
    return { data: respond(call), commitId: "c1", position: 7, unread: 0, notices: null };
  },
  async query(actor: Actor, name: string, input: unknown) {
    const call = { actor, name, input };
    calls.push(call);
    return { data: respond(call), position: 7, unread: 0 };
  },
} as unknown as SignalService;

let db: Db;
let server: ReturnType<typeof createHttpServer>;
let base: string;
let human: string;
let agent: string;
let mcpCaller: Caller | undefined;

const web = mkdtempSync(join(tmpdir(), "signal-web-"));
after(() => rmSync(web, { recursive: true }));

before(async () => {
  mkdirSync(join(web, "assets"));
  writeFileSync(join(web, "index.html"), "<title>Signal</title>");
  writeFileSync(join(web, "assets/app-1.js"), "1");
  db = await openDatabase(":memory:");
  human = (await createMember(db, { handle: "lead", kind: "human" })).token;
  agent = (await createMember(db, { handle: "codex", kind: "agent" })).token;
  server = createHttpServer({
    db,
    service,
    web,
    mcp: async (_req, res, caller) => {
      mcpCaller = caller;
      res.end("mcp");
    },
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  server.closeAllConnections();
  server.close();
  await db.destroy();
});
beforeEach(() => {
  calls = [];
  respond = () => null;
});

async function graphql(query: string, variables = {}, headers: Record<string, string> = {}) {
  const response = await fetch(`${base}/graphql`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${human}`, ...headers },
    body: JSON.stringify({ query, variables }),
  });
  return { status: response.status, body: (await response.json()) as Body };
}

const HOLDER = {
  claimId: "c9",
  session: {
    id: "s9",
    key: "b",
    name: null,
    member: { id: "m9", handle: "codex", name: "codex", kind: "agent" },
  },
  startedAt: "2026-01-01T00:00:00.000Z",
  mine: false,
} as const;

test("每个操作和查询都有对应字段", async () => {
  const { body } = await graphql(
    "{ __schema { queryType { fields { name } } mutationType { fields { name } } } }",
  );
  const names = (fields: { name: string }[]) => fields.map((field) => field.name.toLowerCase());
  const expected = (group: object) =>
    Object.keys(group).map((name) => name.replace(/[._]/g, "").toLowerCase());
  assert.deepEqual(names(body.data.__schema.queryType.fields), expected(queries));
  assert.deepEqual(names(body.data.__schema.mutationType.fields), expected(operations));
});

test("入参、重试键和返回值原样传递", async () => {
  respond = () => null;
  const filter = { any: [{ field: "label", op: "all", values: ["a"] }] };
  const { body } = await graphql(
    `mutation ($filter: Filter) {
      issueClaimNext(input: { filter: $filter }, idempotencyKey: "k", readUpTo: 3) {
        data { claim { id } } commitId position unread notices { unseen { seq } }
      }
    }`,
    { filter },
  );
  assert.deepEqual(body, {
    data: { issueClaimNext: { data: null, commitId: "c1", position: 7, unread: 0, notices: null } },
  });
  assert.equal(calls[0]?.name, "issue.claim_next");
  assert.deepEqual({ ...(calls[0]?.input as object) }, { filter });
  assert.deepEqual(calls[0]?.options, { idempotencyKey: "k", readUpTo: 3 });
});

test("内联书写的标量入参与变量等价", async () => {
  await graphql(`mutation {
    reviewAccept(input: { delivery: "d", result: { verdict: "pass", score: 3, ok: true } }) {
      position
    }
  }`);
  const input = calls[0]?.input as { result: object };
  assert.deepEqual({ ...input.result }, { verdict: "pass", score: 3, ok: true });
});

test("入参都可省略或有默认值时，整个 input 可省略", async () => {
  respond = () => null;
  for (const field of ["issueList", "eventList", "claimMine", "inboxList", "overview"]) {
    const { body } = await graphql(`{ ${field} { position } }`);
    assert.equal(body.errors, undefined, field);
  }
  assert.equal(calls.length, 5);
});

test("报错按 Accept-Language 选语言，其他语言用默认的中文", async () => {
  const messageIn = async (language: string) => {
    const response = await fetch(`${base}/graphql`, {
      method: "POST",
      headers: { "accept-language": language },
    });
    return ((await response.json()) as Body).errors[0].message;
  };
  assert.match(await messageIn("en-US,en;q=0.9,zh;q=0.8"), /^The token is missing/);
  assert.match(await messageIn("zh-CN"), /^令牌缺失/);
  assert.match(await messageIn("fr"), /^令牌缺失/);
});

test("业务拒绝保留错误码与事实，内部错误不外泄", async () => {
  const error = mock.method(console, "error", () => {});
  respond = () => {
    throw new SignalError("already_claimed", "已被领取", { holder: HOLDER });
  };
  const rejected = await graphql('mutation { issueClaim(input: { issue: "A-1" }) { position } }');
  assert.equal(rejected.body.errors[0].message, "已被领取");
  assert.deepEqual(rejected.body.errors[0].extensions, {
    code: "already_claimed",
    facts: { holder: HOLDER },
  });

  respond = () => {
    throw new Error("secret");
  };
  const failed = await graphql("{ memberMe { data { id } } }");
  assert.equal(failed.body.errors[0].extensions.code, "internal_error");
  assert.ok(!JSON.stringify(failed.body).includes("secret"));

  respond = () => ({ id: "m", handle: "lead", name: "lead", kind: "robot" });
  const mismatched = await graphql("{ memberMe { data { kind } } }");
  assert.equal(mismatched.body.errors[0].extensions.code, "internal_error");
  assert.equal(error.mock.callCount(), 2);
  error.mock.restore();
});

test("GraphQL 自身的请求错误记为 invalid_input，不进入业务层", async () => {
  for (const [query, variables] of [
    ["{", {}],
    ["{ nope }", {}],
    ["query ($i: IssueGetInput!) { issueGet(input: $i) { position } }", { i: { issue: 1 } }],
  ] as const) {
    const { body } = await graphql(query, variables);
    assert.equal(body.errors[0].extensions.code, "invalid_input", query);
  }
  assert.equal(calls.length, 0);
});

test("身份只来自凭据，Agent 必须声明会话", async () => {
  const query = "{ memberMe { position } }";
  await graphql(query, {}, { "signal-session": "x" });
  assert.deepEqual(calls[0]?.actor.session, { key: "web" });

  const asAgent = { authorization: `Bearer ${agent}` };
  const missing = await graphql(query, {}, asAgent);
  assert.equal(missing.status, 400);
  assert.equal(missing.body.errors[0].extensions.code, "invalid_input");

  const name = Buffer.from("终端一").toString("latin1");
  await graphql(query, {}, { ...asAgent, "signal-session": "a", "signal-session-name": name });
  assert.deepEqual(calls[1]?.actor.session, { key: "a", name: "终端一" });
  assert.notEqual(calls[1]?.actor.memberId, calls[0]?.actor.memberId);
});

test("改名前的请求头和 Cookie 继续有效", async () => {
  const query = "{ memberMe { position } }";
  const old = { authorization: `Bearer ${agent}`, "planear-session": "a" };
  assert.equal((await graphql(query, {}, old)).status, 200);
  assert.equal(calls[0]?.actor.session?.key, "a");
  const { token } = await createCredential(db, "lead", "旧登录");
  const response = await fetch(`${base}/graphql`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: base, cookie: `planear_token=${token}` },
    body: JSON.stringify({ query }),
  });
  assert.equal(response.status, 200);
});

test("错误或已撤销的令牌返回 401", async () => {
  const query = "{ memberMe { position } }";
  const extra = await createCredential(db, "lead", "临时");
  const headers = { authorization: `Bearer ${extra.token}` };
  assert.equal((await graphql(query, {}, headers)).status, 200);
  await revokeCredential(db, extra.id);
  assert.equal((await graphql(query, {}, headers)).status, 401);
  await assert.rejects(revokeCredential(db, extra.id));
  assert.equal((await graphql(query, {}, { authorization: "" })).status, 401);
  assert.equal((await graphql(query)).status, 200);
});

test("GET 不能执行 mutation，请求体有上限", async () => {
  const authorization = `Bearer ${human}`;
  const mutation = encodeURIComponent(
    'mutation { issueArchive(input: { issue: "A" }) { position } }',
  );
  const viaGet = await fetch(`${base}/graphql?query=${mutation}`, { headers: { authorization } });
  assert.equal(viaGet.status, 405);
  assert.equal(calls.length, 0);
  assert.equal((await graphql(`# ${"x".repeat(1024 * 1024)}`)).status, 413);
});

test("/mcp 需要认证，未声明会话时交给 MCP 层处理", async () => {
  assert.equal((await fetch(`${base}/mcp`)).status, 401);
  const response = await fetch(`${base}/mcp`, { headers: { authorization: `Bearer ${agent}` } });
  assert.equal(await response.text(), "mcp");
  const codex = await db
    .selectFrom("member")
    .select("id")
    .where("handle", "=", "codex")
    .executeTakeFirst();
  assert.equal(mcpCaller?.memberId, codex?.id);
  assert.equal(mcpCaller?.session, null);
});

test("/mcp 不收人的令牌，并说明如何接入", async () => {
  const { token } = await createCredential(db, "lead", "误用");
  const refused = await fetch(`${base}/mcp`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(refused.status, 401);
  assert.match(refused.headers.get("www-authenticate") ?? "", /resource_metadata/);
  assert.match(await refused.text(), /这是人的令牌/);
});

test("成员 handle 唯一且受限", async () => {
  await assert.rejects(createMember(db, { handle: "lead", kind: "human" }), /已存在/);
  for (const handle of ["me", "@x", "Lead", ""]) {
    await assert.rejects(createMember(db, { handle, kind: "human" }), /handle/);
  }
});

test("命令行创建成员后可以启动服务并登录", async () => {
  const directory = await mkdtemp(join(tmpdir(), "signal-"));
  const main = new URL("../src/server/main.ts", import.meta.url).pathname;
  const env = { ...process.env, SIGNAL_DB: join(directory, "test.db"), PORT: "0" };
  const run = promisify(execFile);
  try {
    const created = await run(
      process.execPath,
      [main, "member", "create", "lead", "--kind", "human"],
      { env },
    );
    assert.match(created.stdout, /sgn_\S{43}/);
    await run(process.execPath, [main, "member", "update", "lead", "--scope", "搜索"], { env });
    const listed = await run(process.execPath, [main, "member", "list"], { env });
    assert.match(listed.stdout, /搜索/);
    // 旧变量名，以及不指定时沿用目录里的 planear.db。
    const { SIGNAL_DB: file, ...bare } = env;
    const old = await run(process.execPath, [main, "member", "list"], {
      env: { ...bare, PLANEAR_DB: file },
    });
    assert.equal(old.stdout, listed.stdout);
    await copyFile(file, join(directory, "planear.db"));
    const found = await run(process.execPath, [main, "member", "list"], {
      env: bare,
      cwd: directory,
    });
    assert.equal(found.stdout, listed.stdout);
    assert.match(listed.stdout, /lead/);
    assert.doesNotMatch(listed.stdout, /sgn_/);
    await assert.rejects(run(process.execPath, [main, "member", "create", "x"], { env }), /用法/);

    const child = spawn(process.execPath, [main, "serve"], { env });
    try {
      const [line] = await once(child.stdout, "data");
      const url = /http:\S+/.exec(String(line))?.[0] ?? "";
      const token = /sgn_\S+/.exec(created.stdout)?.[0];
      const response = await fetch(`${url}/graphql`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ query: "{ __typename }" }),
      });
      assert.deepEqual(await response.json(), { data: { __typename: "Query" } });
    } finally {
      child.kill("SIGTERM");
      assert.deepEqual(await once(child, "exit"), [0, null]);
    }
  } finally {
    await rm(directory, { recursive: true });
  }
});

const signIn = (token: string, origin = base) =>
  fetch(`${base}/session`, { method: "POST", headers: { origin }, body: token });

test("网页登录：只接受人的令牌，拒绝跨站", async () => {
  assert.equal((await signIn("wrong")).status, 401);
  assert.equal((await signIn(agent)).status, 401);
  assert.equal((await signIn(human, "https://evil.example")).status, 403);
  assert.equal((await fetch(`${base}/session`, { method: "POST", body: human })).status, 403);
  const response = await signIn(human);
  assert.equal(response.status, 204);
  const cookie = response.headers.get("set-cookie") ?? "";
  assert.match(cookie, /HttpOnly; SameSite=Strict/);
  const out = await fetch(`${base}/session`, { method: "DELETE", headers: { origin: base } });
  assert.match(out.headers.get("set-cookie") ?? "", /Max-Age=0/);
});

test("Cookie 只能从同源页面调用 GraphQL，不能用于 MCP；撤销令牌即失效", async () => {
  const issued = await createCredential(db, "lead", "web");
  const cookie = (await signIn(issued.token)).headers.get("set-cookie")?.split(";")[0] ?? "";
  const call = async (path: string, headers: Record<string, string>) =>
    (
      await fetch(base + path, {
        method: "POST",
        headers: { "content-type": "application/json", cookie, ...headers },
        body: JSON.stringify({ query: "{ memberMe { position } }" }),
      })
    ).status;
  assert.equal(await call("/graphql", { origin: base }), 200);
  assert.equal(await call("/graphql", {}), 401);
  assert.equal(await call("/graphql", { origin: "https://evil.example" }), 401);
  assert.equal(await call("/mcp", { origin: base }), 401);
  await revokeCredential(db, issued.id);
  assert.equal(await call("/graphql", { origin: base }), 401);
});

test("较长的返回按客户端接受的方式压缩，较短的和不接受的原样返回", async () => {
  const issued = await createCredential(db, "lead", "web");
  const cookie = (await signIn(issued.token)).headers.get("set-cookie")?.split(";")[0] ?? "";
  const ask = (query: string, encoding: string) =>
    fetch(`${base}/graphql`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "accept-encoding": encoding,
        origin: base,
        cookie,
      },
      body: JSON.stringify({ query }),
    });
  const schema = "{ __schema { types { name fields { name } } } }";
  const plain = await ask(schema, "gzip;q=0");
  assert.equal(plain.headers.get("content-encoding"), null);
  const text = await plain.text();
  for (const [accepted, used] of [
    ["gzip, br", "br"],
    ["gzip", "gzip"],
  ] as const) {
    const packed = await ask(schema, accepted);
    assert.equal(packed.headers.get("content-encoding"), used);
    assert.equal(await packed.text(), text);
  }
  const short = await ask("{ memberMe { position } }", "gzip, br");
  assert.equal(short.headers.get("content-encoding"), null);
});

test("网页文件：页面路径返回首页，缺少的文件为 404，不能越出目录", async () => {
  const page = await fetch(`${base}/issues/WEB-42`);
  assert.match(await page.text(), /Signal/);
  assert.match(page.headers.get("content-security-policy") ?? "", /default-src 'self'/);
  const asset = await fetch(`${base}/assets/app-1.js`);
  assert.match(asset.headers.get("cache-control") ?? "", /immutable/);
  assert.equal((await fetch(`${base}/assets/none.js`)).status, 404);
  // fetch 会先化简路径，这里直接发送原样的 ".."。
  const status = await new Promise((resolve) => {
    const { port } = server.address() as AddressInfo;
    request({ host: "127.0.0.1", port, path: "/../../package.html" }, (res) => {
      res.resume();
      resolve(res.statusCode);
    }).end();
  });
  assert.equal(status, 404);
});
