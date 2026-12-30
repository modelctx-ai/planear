import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, mock, test } from "node:test";
import { promisify } from "node:util";
import {
  type Actor,
  operations,
  PlanearError,
  type PlanearService,
  queries,
} from "../src/contract/index.ts";
import { type Db, openDatabase } from "../src/db/open.ts";
import {
  type Caller,
  createCredential,
  createMember,
  revokeCredential,
} from "../src/server/auth.ts";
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
    return { data: respond(call), commitId: "c1", position: 7, notices: null };
  },
  async query(actor: Actor, name: string, input: unknown) {
    const call = { actor, name, input };
    calls.push(call);
    return { data: respond(call), position: 7 };
  },
} as unknown as PlanearService;

let db: Db;
let server: ReturnType<typeof createHttpServer>;
let base: string;
let human: string;
let agent: string;
let mcpCaller: Caller | undefined;

before(async () => {
  db = await openDatabase(":memory:");
  human = (await createMember(db, { handle: "lead", kind: "human" })).token;
  agent = (await createMember(db, { handle: "codex", kind: "agent" })).token;
  server = createHttpServer({
    db,
    service,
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
        data { claim { id } } commitId position notices { unseen { seq } }
      }
    }`,
    { filter },
  );
  assert.deepEqual(body, {
    data: { issueClaimNext: { data: null, commitId: "c1", position: 7, notices: null } },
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

test("业务拒绝保留错误码与事实，内部错误不外泄", async () => {
  const error = mock.method(console, "error", () => {});
  respond = () => {
    throw new PlanearError("already_claimed", "已被领取", { holder: HOLDER });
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
  await graphql(query, {}, { "planear-session": "x" });
  assert.deepEqual(calls[0]?.actor.session, { key: "web" });

  const asAgent = { authorization: `Bearer ${agent}` };
  const missing = await graphql(query, {}, asAgent);
  assert.equal(missing.status, 400);
  assert.equal(missing.body.errors[0].extensions.code, "invalid_input");

  const name = Buffer.from("终端一").toString("latin1");
  await graphql(query, {}, { ...asAgent, "planear-session": "a", "planear-session-name": name });
  assert.deepEqual(calls[1]?.actor.session, { key: "a", name: "终端一" });
  assert.notEqual(calls[1]?.actor.memberId, calls[0]?.actor.memberId);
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
  assert.equal(mcpCaller?.handle, "codex");
  assert.equal(mcpCaller?.session, null);
});

test("成员 handle 唯一且受限", async () => {
  await assert.rejects(createMember(db, { handle: "lead", kind: "human" }), /已存在/);
  for (const handle of ["me", "@x", "Lead", ""]) {
    await assert.rejects(createMember(db, { handle, kind: "human" }), /handle/);
  }
});

test("命令行创建成员后可以启动服务并登录", async () => {
  const directory = await mkdtemp(join(tmpdir(), "planear-"));
  const main = new URL("../src/server/main.ts", import.meta.url).pathname;
  const env = { ...process.env, PLANEAR_DB: join(directory, "test.db"), PORT: "0" };
  const run = promisify(execFile);
  try {
    const created = await run(
      process.execPath,
      [main, "member", "create", "lead", "--kind", "human"],
      { env },
    );
    assert.match(created.stdout, /pln_\S{43}/);
    await run(process.execPath, [main, "member", "update", "lead", "--scope", "搜索"], { env });
    const listed = await run(process.execPath, [main, "member", "list"], { env });
    assert.match(listed.stdout, /搜索/);
    assert.match(listed.stdout, /lead/);
    assert.doesNotMatch(listed.stdout, /pln_/);
    await assert.rejects(run(process.execPath, [main, "member", "create", "x"], { env }), /用法/);

    const child = spawn(process.execPath, [main, "serve"], { env });
    try {
      const [line] = await once(child.stdout, "data");
      const url = /http:\S+/.exec(String(line))?.[0] ?? "";
      const token = /pln_\S+/.exec(created.stdout)?.[0];
      const response = await fetch(url, {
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
