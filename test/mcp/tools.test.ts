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

test("没有直接列出的操作经通用入口调用，结果与直接调用相同", async (t) => {
  const { service, calls } = stub((name) => ({ name }));
  const { client, call } = await connect(t, service);
  const direct = await call("issue_history", { issue: "API-8" });
  const through = await call("signal_read", {
    operation: "issue.history",
    input: { issue: "API-8" },
  });
  assert.deepEqual(through, direct);
  // 有些模型把 input 写成字符串，或沿用下划线写法。
  await call("signal_read", { operation: "issue_history", input: '{"issue":"API-8"}' });
  await call("signal_write", {
    operation: "issue.archive",
    input: { issue: "API-8", idempotencyKey: "k" },
  });
  await call("signal_delete", { operation: "issue.delete", input: { issues: ["API-8"] } });
  assert.deepEqual(
    calls.map(({ name, input, options }) => ({ name, input, options })),
    [
      ...Array(3).fill({ name: "issue.history", input: { issue: "API-8" }, options: undefined }),
      { name: "issue.archive", input: { issue: "API-8" }, options: { idempotencyKey: "k" } },
      { name: "issue.delete", input: { issues: ["API-8"] }, options: {} },
    ],
  );
  const found = await call("signal_find", { query: "归档项目" });
  assert.match(
    (found.content[0] as { text: string }).text,
    /^project\.archive：.*\n.*signal_write/,
  );
  await assert.rejects(client.callTool({ name: "nope", arguments: {} }), /没有工具 nope/);
});

test("通用入口调用有误时，说明怎样改正，且不调用业务层", async (t) => {
  const { service, calls } = stub();
  const { call } = await connect(t, service);
  const read = (operation: string, input = {}) => call("signal_read", { operation, input });
  assert.match(failure(await read("issue.delete")).message, /signal_delete/);
  assert.match(failure(await read("label.lst")).message, /label\.list/);
  assert.match(failure(await call("signal_read", {})).message, /operation/);
  const wrong = await call("signal_write", { operation: "issue.move", input: { id: "API-8" } });
  assert.equal(failure(wrong).code, "invalid_input");
  assert.match((wrong.content[1] as { text: string }).text, /issue\.move：[\s\S]*issue: string/);
  assert.deepEqual(calls, []);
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
