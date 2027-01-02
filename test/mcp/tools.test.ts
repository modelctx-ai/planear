import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { type TestContext, test } from "node:test";
import {
  type CallToolResult,
  Client,
  type ClientOptions,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import type { Caller } from "../../src/contract/index.ts";
import { type Actor, SignalError, type SignalService } from "../../src/contract/index.ts";
import { createMcpHandler } from "../../src/mcp/index.ts";
import { INSTRUCTIONS } from "../../src/mcp/server.ts";
import { listTools } from "../../src/mcp/tools.ts";

type Call = { actor: Actor; name: string; input: unknown; options?: unknown };

const agent: Caller = { memberId: "m1", session: { key: "codex/a" } };

/** 只检查接口层的转换，业务规则另行对真实服务测试。 */
function stub(respond: (name: string) => unknown = () => null) {
  const calls: Call[] = [];
  const service = {
    async execute(actor: Actor, name: string, input: unknown, options: unknown) {
      calls.push({ actor, name, input, options });
      return { data: respond(name), commitId: null, position: 7, unread: 0, notices: null };
    },
    async query(actor: Actor, name: string, input: unknown) {
      calls.push({ actor, name, input });
      return { data: respond(name), position: 7, unread: 0 };
    },
  } as unknown as SignalService;
  return { service, calls };
}

async function connect(
  t: TestContext,
  service: SignalService,
  caller = agent,
  options: ClientOptions = { versionNegotiation: { mode: "auto" } },
) {
  const errors: unknown[] = [];
  const handler = createMcpHandler({ service, onerror: (error) => errors.push(error) });
  const http = createServer((req, res) => handler(req, res, caller)).listen(0, "127.0.0.1");
  await new Promise((resolve) => http.once("listening", resolve));
  const { port } = http.address() as AddressInfo;
  const client = new Client({ name: "test", version: "1" }, options);
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/`)));
  t.after(async () => {
    await client.close();
    http.closeAllConnections();
    http.close();
  });
  const call = async (name: string, args: Record<string, unknown>, meta = {}) =>
    (await client.callTool({ name, arguments: args, _meta: meta })) as CallToolResult;
  return { client, call, errors };
}

const failure = (result: CallToolResult) => {
  assert.equal(result.isError, true);
  return JSON.parse((result.content[0] as { text: string }).text);
};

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

test("新旧协议的客户端得到同一份清单", async (t) => {
  const expected = listTools(agent).map((tool) => tool.name);
  for (const mode of ["auto", "legacy"] as const) {
    const { client } = await connect(t, stub().service, agent, { versionNegotiation: { mode } });
    const { tools } = await client.listTools();
    assert.deepEqual(
      tools.map((tool) => tool.name),
      expected,
    );
    for (const tool of tools) assert.match(tool.name, /^[a-zA-Z0-9_-]{1,64}$/);
    assert.equal(client.getInstructions(), INSTRUCTIONS);
  }
});

test("以前的工具名仍可调用，返回也与当时相同", async (t) => {
  const { service, calls } = stub((name) => ({ name, note: null }));
  const { client, call } = await connect(t, service);
  const { structuredContent } = await call("issue_history", { issue: "API-8" });
  assert.deepEqual(structuredContent, {
    data: { name: "issue.history", note: null },
    position: 7,
    unread: 0,
  });
  assert.equal(calls[0]?.name, "issue.history");
  await assert.rejects(client.callTool({ name: "nope", arguments: {} }), /没有工具 nope/);
});

test("一次执行多步，后面的步骤引用前面的返回", async (t) => {
  const { service, calls } = stub((name) =>
    name === "issue.list"
      ? { items: [{ identifier: "API-1" }, { identifier: "API-2" }], total: 2, nextCursor: null }
      : {
          issue: {
            id: "i9",
            identifier: "API-9",
            status: { id: "s", name: "待办", phase: "todo" },
          },
        },
  );
  const { call } = await connect(t, service);
  const result = await call("signal_write", {
    calls: [
      { operation: "issue.list", as: "found", select: ["identifier"] },
      { operation: "issue.create", as: "a", input: { project: "API", title: "甲" } },
      {
        operation: "issue.create",
        input: { project: "API", title: "乙", parent: "$a.issue.identifier", idempotencyKey: "k" },
      },
      {
        operation: "issue_update_many",
        input: '{"issues":"$found.items.identifier","priority":"high"}',
      },
      { operation: "comment.create", input: { issue: "$found.items.1.identifier", body: "$5.00" } },
    ],
  });
  assert.deepEqual(
    calls.map(({ name, input, options }) => ({ name, input, options })),
    [
      { name: "issue.list", input: {}, options: undefined },
      { name: "issue.create", input: { project: "API", title: "甲" }, options: {} },
      {
        name: "issue.create",
        input: { project: "API", title: "乙", parent: "API-9" },
        options: { idempotencyKey: "k" },
      },
      {
        name: "issue.update_many",
        input: { issues: ["API-1", "API-2"], priority: "high" },
        options: {},
      },
      { name: "comment.create", input: { issue: "API-2", body: "$5.00" }, options: {} },
    ],
  );
  const receipt = { issue: { identifier: "API-9", status: "待办" } };
  assert.deepEqual(result.structuredContent, {
    results: [
      { items: [{ identifier: "API-1" }, { identifier: "API-2" }], total: 2 },
      ...Array(4).fill(receipt),
    ],
    position: 7,
    unread: 0,
  });
});

test("写错时说明怎样改正，整批都不执行", async (t) => {
  const { service, calls } = stub();
  const { call } = await connect(t, service);
  const good = { operation: "issue.archive", input: { issue: "API-8" } };
  const write = async (...steps: unknown[]) =>
    failure(await call("signal_write", { calls: [good, ...steps] }));
  assert.match((await write({ operation: "issue.delete" })).message, /signal_delete/);
  assert.match((await write({ operation: "label.lst" })).message, /label\.list/);
  const select = await write({ operation: "issue.list", select: ["items.titel"] });
  assert.match(select.message, /没有字段 items\.titel。可选：.*title/);
  const ahead = { operation: "issue.archive", as: "b", input: { issue: "$c.issue.identifier" } };
  assert.match((await write(ahead)).message, /没有名为 c 的步骤/);
  const partial = { operation: "issue.claim", input: { issue: "API-8" }, select: ["claim.id"] };
  assert.match((await write(partial)).message, /完整阅读/);
  assert.match(failure(await call("signal_read", {})).message, /operation/);
  const wrong = await call("signal_write", {
    calls: [good, { operation: "issue.move", input: { id: "API-8" } }],
  });
  assert.equal(failure(wrong).code, "invalid_input");
  assert.match((wrong.content[1] as { text: string }).text, /issue\.move：[\s\S]*issue: string/);
  assert.match((wrong.content[2] as { text: string }).text, /第 2 步写错，整次调用都没有执行/);
  assert.deepEqual(calls, []);
  await call("signal_write", { calls: [{ ...partial, select: ["*"] }] });
  assert.equal(calls.length, 1);
});

test("执行中出错：查询互不影响，写操作停在出错处并说明还剩几步", async (t) => {
  const { service, calls } = stub((name) => {
    if (name === "issue.get") throw new SignalError("not_found", "没有这条");
    if (name === "issue.archive") throw new Error("SQLITE 内部细节");
    return { id: "p1", name: "接口", description: "" };
  });
  const { call, errors } = await connect(t, service);
  const get = { operation: "issue.get", input: { issue: "API-8" } };
  const project = { operation: "project.get", input: { project: "API" } };
  const read = failure(await call("signal_read", { calls: [get, project] }));
  assert.deepEqual(read.results, [
    { error: { code: "not_found", message: "没有这条" } },
    { id: "p1", name: "接口" },
  ]);
  const archive = { operation: "issue.archive", input: { issue: "API-8" } };
  const write = failure(await call("signal_write", { calls: [project, archive, archive, get] }));
  assert.deepEqual(write.results[1], {
    error: { code: "internal_error", message: "服务内部错误" },
  });
  assert.equal(write.skipped, 2);
  assert.equal(calls.length, 4);
  assert.match(String(errors[0]), /SQLITE/);
});

test("列表太长时不返回，提示缩小范围", async (t) => {
  const items = Array.from({ length: 200 }, (_, i) => ({ id: `${i}`, body: "长".repeat(200) }));
  const { call } = await connect(t, stub(() => items).service);
  const list = (extra = {}) =>
    call("signal_read", {
      calls: [{ operation: "comment.list", input: { issue: "API-8" }, ...extra }],
    });
  assert.match(failure(await list()).results[0].error.message, /select/);
  assert.equal((await list({ select: ["id"] })).isError, undefined);
});

test("写操作的重试键和已读位置与业务参数分开传递", async (t) => {
  const { service, calls } = stub();
  const { call } = await connect(t, service);
  await call("progress_report", { claim: "c1", text: "在做", idempotencyKey: "k", readUpTo: 3 });
  await call("delivery_submit", { claim: "c1", readUpTo: 5, note: "完成" });
  assert.deepEqual(calls, [
    {
      actor: { memberId: "m1", session: { key: "codex/a" } },
      name: "progress.report",
      input: { claim: "c1", text: "在做" },
      options: { idempotencyKey: "k", readUpTo: 3 },
    },
    {
      actor: { memberId: "m1", session: { key: "codex/a" } },
      name: "delivery.submit",
      input: { claim: "c1", readUpTo: 5, note: "完成" },
      options: { readUpTo: 5 },
    },
  ]);
});

test("业务拒绝原样返回，意外错误不泄露细节", async (t) => {
  const { service } = stub((name) => {
    if (name === "issue.claim") {
      throw new SignalError("already_claimed", "已被领取", { holder: HOLDER });
    }
    throw new Error("SQLITE 内部细节");
  });
  const { call, errors } = await connect(t, service);
  assert.deepEqual(failure(await call("issue_claim", { issue: "API-8" })), {
    code: "already_claimed",
    message: "已被领取",
    facts: { holder: HOLDER },
  });
  await assert.rejects(call("issue_archive", { issue: "API-8" }), /服务内部错误/);
  assert.match(String(errors[0]), /SQLITE/);
});

test("参数错误指出位置，未知参数被拒绝，且不调用业务层", async (t) => {
  const { service, calls } = stub();
  const { call } = await connect(t, service);
  const unknown = failure(await call("issue_claim", { issue: "API-8", force: true }));
  assert.equal(unknown.code, "invalid_input");
  assert.match(unknown.message, /force.*可用参数：issue、/s);

  const filter = { all: [{ field: "phase", op: "in", values: ["doing"] }] };
  const nested = failure(await call("issue_list", { filter }));
  assert.equal(nested.facts.issues[0].path, "filter.all.0.values.0");
  const wrongOp = { field: "priority", op: "is", value: "high" };
  const mismatch = failure(await call("issue_list", { filter: wrongOp }));
  assert.equal(mismatch.facts.issues[0].path, "filter.op", "按 field 选出要报告的那一支");
  assert.deepEqual(calls, []);
});

test("列表默认精简，可用 fields 改选", async (t) => {
  const issue = { identifier: "API-8", title: "错误码", stalled: false, claim: null, id: "i1" };
  const { service, calls } = stub(() => ({ items: [issue], total: 1, nextCursor: null }));
  const { call } = await connect(t, service);
  const items = async (args: Record<string, unknown>) =>
    ((await call("issue_list", args)).structuredContent as { data: { items: unknown } }).data.items;
  assert.deepEqual(await items({}), [{ identifier: "API-8", title: "错误码" }]);
  assert.deepEqual(await items({ fields: ["stalled"] }), [{ identifier: "API-8", stalled: false }]);
  assert.deepEqual(calls[1]?.input, {});
});

test("会话标识：Codex 随调用附带，其他客户端用参数，缺少时拒绝", async (t) => {
  const { service, calls } = stub(() => []);
  const { client, call } = await connect(t, service, { memberId: "m1", session: null });
  const { tools } = await client.listTools();
  assert.ok(tools.every((tool) => tool.inputSchema.properties?.session));

  const codex = { "x-codex-turn-metadata": { session_id: "thread-1", turn_id: "t" } };
  await call("claim_mine", {}, codex);
  await call("claim_mine", { session: "mine-1" });
  assert.deepEqual(
    calls.map((c) => [c.actor.session, c.input]),
    [
      [{ key: "thread-1" }, {}],
      [{ key: "mine-1" }, {}],
    ],
  );
  assert.match(failure(await call("claim_mine", {})).message, /会话标识/);
  assert.equal(failure(await call("claim_mine", { session: "web" })).code, "invalid_input");
  assert.equal(calls.length, 2);
});

test("请求头已给出会话时，不展示也不接受冒用的会话参数", async (t) => {
  const { service, calls } = stub(() => []);
  const { client, call } = await connect(t, service);
  const { tools } = await client.listTools();
  assert.ok(tools.every((tool) => !tool.inputSchema.properties?.session));
  await call("claim_mine", { session: "other" });
  assert.deepEqual(calls[0]?.actor.session, { key: "codex/a" });
});
