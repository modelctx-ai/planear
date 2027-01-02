import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { type TestContext, test } from "node:test";
import {
  type CallToolResult,
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import type { Caller } from "../src/contract/index.ts";
import { createCredential, createTraces, withTraces } from "../src/core/index.ts";
import { safeInput, safeText } from "../src/core/redact.ts";
import { createMcpHandler } from "../src/mcp/index.ts";
import { createHttpServer } from "../src/server/http.ts";
import { World } from "./core/world.ts";

async function start(t: TestContext) {
  const world = await World.sample();
  const errors: unknown[] = [];
  const traces = createTraces(world.db, {
    now: () => new Date(world.clock),
    onerror: (error) => errors.push(error),
  });
  const service = withTraces(world.service, traces);
  const { record } = traces;
  const http = createHttpServer({
    db: world.db,
    service,
    record,
    mcp: createMcpHandler({ service, record }),
  });
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  const clients: Client[] = [];
  t.after(async () => {
    for (const client of clients) await client.close();
    http.closeAllConnections();
    http.close();
    await traces.flush();
    await world.db.destroy();
    assert.deepEqual(errors, []);
  });
  const connect = async (handle: string, session?: string) => {
    const { token } = await createCredential(world.db, handle, "test");
    const headers = {
      authorization: `Bearer ${token}`,
      ...(session && { "signal-session": session }),
    };
    const client = new Client(
      { name: "codex", version: "1.2" },
      { versionNegotiation: { mode: "auto" } },
    );
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { requestInit: { headers } }),
    );
    clients.push(client);
    const call = async (name: string, args: Record<string, unknown>) =>
      (await client.callTool({ name, arguments: args })) as CallToolResult;
    return { client, call, headers };
  };
  const read = async (input = {}) =>
    (await service.query({ memberId: "lead", session: { key: "web" } }, "trace.calls", input)).data
      .items;
  return { world, service, traces, connect, read, url };
}
const lead = { memberId: "lead", session: { key: "web" } };

test("一个会话从查写法到出错都按顺序记下", async (t) => {
  const { service, connect, read } = await start(t);
  const { call } = await connect("codex", "s1");
  await call("signal_find", { query: "issue.get" });
  await call("signal_find", { query: "量子纠缠" });
  await call("signal_read", {
    calls: [
      { operation: "issue.get", input: { issue: "WEB-43" }, select: ["title"] },
      { operation: "issue.get", input: { issue: "WEB-999" } },
    ],
  });
  await call("signal_read", {
    calls: [{ operation: "project.list" }, { operation: "issue.get", input: { isue: "WEB-43" } }],
  });
  await call("signal_write", {
    calls: [
      { operation: "issue.nope", input: {} },
      { operation: "comment.create", input: { issue: "WEB-43", body: "甲" } },
    ],
  });
  await call("comment_create", { issue: "WEB-43", body: "乙" });
  await assert.rejects(call("nope", {}));

  const calls = await read({ trace: "s1" });
  assert.deepEqual(
    calls.map((c) => [
      c.tool,
      ...c.steps.map((s) => [s.operation, s.issue, s.error?.code ?? null, s.skipped]),
    ]),
    [
      ["signal_find", ["signal_find", null, null, false]],
      ["signal_find", ["signal_find", null, "no_match", false]],
      [
        "signal_read",
        ["issue.get", "WEB-43", null, false],
        ["issue.get", null, "not_found", false],
      ],
      [
        "signal_read",
        ["project.list", null, null, true],
        ["issue.get", null, "invalid_input", false],
      ],
      [
        "signal_write",
        ["issue.nope", null, "invalid_input", false],
        ["comment.create", "WEB-43", null, true],
      ],
      ["comment_create", ["comment.create", "WEB-43", null, false]],
      ["nope", ["nope", null, "invalid_input", false]],
    ],
  );
  assert.deepEqual(calls[2]?.steps[0]?.select, ["title"]);
  assert.deepEqual(calls[2]?.steps[0]?.input, { issue: "WEB-43" });
  assert.ok(calls.slice(0, 6).every((c) => c.chars > 0));

  const { items } = (await service.query(lead, "trace.list", { issue: "WEB-43" })).data;
  assert.equal(items.length, 1);
  const [trace] = items;
  assert.equal(trace?.member.handle, "codex");
  assert.equal(trace?.client, "codex 1.2");
  assert.equal(trace?.session, "s1");
  assert.deepEqual([trace?.calls, trace?.failures], [7, 5]);
  assert.deepEqual(
    trace?.issues.map((i) => i.identifier),
    ["WEB-43"],
  );
  assert.equal((await read({ trace: trace?.id ?? "", failed: true })).length, 5);
  assert.equal((await read({ operation: "issue.get", code: "not_found" })).length, 1);
});

test("Agent 能读轨迹和汇总，重复查询从第二次起计数", async (t) => {
  const { connect } = await start(t);
  const { call } = await connect("codex", "s1");
  for (let i = 0; i < 3; i++) await call("signal_read", { calls: [{ operation: "label.list" }] });
  await call("signal_read", { calls: [{ operation: "label.list", select: ["name"] }] });
  const other = await connect("frontend", "s2");
  await other.call("signal_read", { calls: [{ operation: "label.list" }] });
  for (const issue of ["WEB-998", "WEB-999"])
    await other.call("signal_read", { calls: [{ operation: "issue.get", input: { issue } }] });

  const result = await other.call("signal_read", {
    calls: [
      { operation: "trace.stats", select: ["*"] },
      { operation: "trace.calls", input: { trace: "s1", limit: 2 } },
    ],
  });
  const { results } = result.structuredContent as {
    results: [
      { traces: number; calls: number; operations: object[]; failures: object[] },
      { items: { steps: object[] }[]; nextCursor: string },
    ];
  };
  const [stats, page] = results;
  assert.deepEqual([stats.traces, stats.calls], [2, 7]);
  assert.partialDeepStrictEqual(
    stats.operations.find((o) => "operation" in o && o.operation === "label.list"),
    { count: 5, failures: 0, repeats: 2 },
  );
  assert.partialDeepStrictEqual(stats.failures, [
    { operation: "issue.get", code: "not_found", count: 2, traces: 1 },
  ]);
  assert.deepEqual(
    page.items.map(({ steps }) => steps),
    Array(2).fill([{ operation: "label.list", skipped: false }]),
  );
  assert.ok(page.nextCursor);
});

test("没有说明会话的调用也留下记录，人的调用不记", async (t) => {
  const { connect, read, service, url, world } = await start(t);
  const agent = await connect("codex");
  await agent.call("signal_read", { calls: [{ operation: "project.list" }] });
  await agent.call("signal_read", { calls: [{ operation: "project.list" }], session: "own" });
  const human = await createCredential(world.db, "lead", "test");
  const answered = await fetch(`${url}/graphql`, {
    method: "POST",
    headers: { authorization: `Bearer ${human.token}`, "content-type": "application/json" },
    body: JSON.stringify({ query: "{ projectList { data { key } } }" }),
  });
  assert.equal(answered.status, 200);
  const calls = await read();
  assert.deepEqual(
    calls.map((c) => c.steps[0]?.error?.code ?? null),
    ["invalid_input", null],
  );
  const { items } = (await service.query(lead, "trace.list", {})).data;
  assert.deepEqual(new Set(items.map((i) => i.session)), new Set(["own", null]));
});

test("GraphQL、资源和上传同样记录", async (t) => {
  const { connect, read, url } = await start(t);
  const { client, headers } = await connect("codex", "s1");
  const post = (query: string) =>
    fetch(`${url}/graphql`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ query }),
    });
  await post('{ issueGet(input: { issue: "WEB-43" }) { data { title } } }');
  await post("{ nope }");
  await client.readResource({ uri: "issue://WEB-43" });
  const content = "x".repeat(5000);
  await fetch(`${url}/files?name=a.txt`, {
    method: "POST",
    headers: { ...headers, "content-type": "text/plain" },
    body: content,
  });
  const calls = await read({ trace: "s1" });
  assert.deepEqual(
    calls.map((c) => [c.tool, c.steps[0]?.operation, c.steps[0]?.error?.code ?? null]),
    [
      ["graphql", "issue.get", null],
      ["graphql", "graphql", "invalid_input"],
      ["resources/read", "issue://", null],
      ["files", "file.create", null],
    ],
  );
  assert.equal(calls[0]?.steps[0]?.issue, "WEB-43");
  assert.doesNotMatch(JSON.stringify(calls[3]), /eHh4/);
  assert.ok(JSON.stringify(calls).length < 3000);
});

test("密钥不入库，长文字截短，草稿和视图只留字段名", async (t) => {
  const { connect, traces, world } = await start(t);
  const { call } = await connect("codex", "s1");
  const secret = "sgn_Zx8Qw2Rt5Yu7Io9Pa1Sd3Fg6Hj4Kl0Zx8Qw2Rt5Yu7";
  const write = (operation: string, input: object) =>
    call("signal_write", { calls: [{ operation, input }] });
  await write("comment.create", { issue: "WEB-43", body: `令牌 ${secret}，${"长".repeat(900)}` });
  await write("invite.accept", { token: "短令牌" });
  await write("issue.get", { issue: secret });
  await write("draft.save", { kind: "comment", target: "WEB-43", content: { body: "悄悄话" } });
  await write("view.create", { name: "只给自己看", filter: { all: [] } });
  await traces.flush();
  const rows = await world.db.selectFrom("trace_step").selectAll().execute();
  const stored = JSON.stringify(rows);
  assert.equal(rows.length, 5);
  assert.doesNotMatch(stored, /Zx8Qw2|短令牌|悄悄话|只给自己看/);
  assert.match(rows[0]?.input ?? "", /"issue":"WEB-43"/);
  assert.ok((rows[0]?.input.length ?? 0) < 300);

  for (const text of [
    "Authorization: Bearer abc.def",
    "password=hunter22",
    "https://signal.test/join#abc",
    "postgres://me:hunter22@db/x",
    "ghp_abcdefgh12345678",
  ])
    assert.match(safeText(text), /\*\*\*/, text);
  for (const text of ["iss_0123456789abcdef0123456789abcdef", "修改 src/core/traces.ts 的说明"])
    assert.equal(safeText(text), text);
  const many = safeInput({ issues: Array.from({ length: 999 }, (_, i) => `WEB-${i}`) }, 500);
  assert.ok(JSON.stringify(many).length < 1000);
});

test("过期的记录清理掉，会话随之删除", async (t) => {
  const { world, traces, read } = await start(t);
  const caller: Caller = { memberId: "codex", kind: "agent", session: { key: "old" } };
  const call = (key: string, days: number) =>
    traces.record({
      caller: { ...caller, session: { key } },
      tool: "signal_read",
      at: new Date(world.clock - days * 86_400_000),
      ms: 1,
      chars: 1,
      steps: [{ operation: "project.list" }],
    });
  call("old", 31);
  call("both", 31);
  call("both", 1);
  await traces.flush();
  await traces.prune();
  await traces.prune();
  assert.equal((await read()).length, 1);
  const left = await world.db.selectFrom("trace").select("session_key").execute();
  assert.deepEqual(left, [{ session_key: "both" }]);
  assert.equal((await world.db.selectFrom("trace_step").selectAll().execute()).length, 1);
});

test("反馈带上本会话刚做的事和出错，不含别的会话", async (t) => {
  const { connect, service } = await start(t);
  const { call } = await connect("codex", "s1");
  const other = await connect("codex", "s2");
  await other.call("signal_read", { calls: [{ operation: "team.list" }] });
  await call("signal_read", {
    calls: [{ operation: "issue.get", input: { issue: "WEB-999" } }],
  });
  for (let i = 0; i < 6; i++) await call("signal_read", { calls: [{ operation: "label.list" }] });
  await call("signal_read", { calls: [{ operation: "issue.get", input: { issue: "WEB-43" } }] });
  const result = await call("signal_write", {
    calls: [
      { operation: "feedback.submit", input: { problem: "找不到任务", suggestion: "给出相近的" } },
    ],
  });
  const body = result.structuredContent as { results: [{ issue: object; similar: [] }] };
  assert.partialDeepStrictEqual(body.results[0], {
    issue: { identifier: "FB-1", title: "找不到任务", reports: 1 },
    similar: [],
  });
  const { data } = await service.query(lead, "issue.get", { issue: "FB-1" });
  const [one] = data.feedback;
  assert.equal(one?.client, "codex 1.2");
  assert.deepEqual(
    one?.calls.map((step) => [step.operation, step.issue, step.error?.split(":")[0] ?? null]),
    [
      ["issue.get", null, "not_found"],
      ...Array(4).fill(["label.list", null, null]),
      ["issue.get", "WEB-43", null],
    ],
  );
  assert.equal(one?.calls.at(-1)?.input, '{"issue":"WEB-43"}');
  const calls = await service.query(lead, "trace.calls", { trace: one?.trace ?? "" });
  assert.ok(calls.data.items.length >= 8);
});
