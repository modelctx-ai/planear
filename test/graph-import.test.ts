import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type { CallRecord } from "../src/contract/index.ts";
import { createMember, createService, revokeToken } from "../src/core/index.ts";
import { type Db, openDatabase } from "../src/db/open.ts";
import { createMcpHandler } from "../src/mcp/index.ts";
import { createHttpServer } from "../src/server/http.ts";

/** Agent 用 graph.import 取得网址，再从文件写入，数据不经过对话。 */

let db: Db;
let server: ReturnType<typeof createHttpServer>;
let base: string;
let client: Client;
let agent: Awaited<ReturnType<typeof createMember>>;
let clock = Date.now();
const traces: CallRecord[] = [];

before(async () => {
  db = await openDatabase(":memory:");
  agent = await createMember(db, { handle: "codex", kind: "agent" });
  const service = createService({ db, now: () => new Date(clock) });
  const record = (trace: CallRecord) => void traces.push(trace);
  server = createHttpServer({ db, service, mcp: createMcpHandler({ service }), record });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  client = new Client({ name: "test", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
      requestInit: {
        headers: { authorization: `Bearer ${agent.token}`, "signal-session": "a" },
      },
    }),
  );
});
after(async () => {
  await client.close();
  server.close();
  server.closeAllConnections();
  await db.destroy();
});

async function call(tool: string, calls: object[]) {
  const { content } = await client.callTool({ name: tool, arguments: { calls } });
  const [first] = content as { text: string }[];
  return JSON.parse(first?.text ?? "");
}
const send = async (url: string, body: unknown) => {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  const response = await fetch(url, { method: "POST", body: text });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
};

test("从文件写入图谱：网址自带域名，写错可改好再传，过期和撤销后失效", async () => {
  const { results } = await call("signal_write", [
    { operation: "graph.create", input: { name: "供应链", types: [{ name: "零件" }] }, as: "g" },
    { operation: "graph.import", input: { graph: "$g.graph.id" } },
  ]);
  const { url } = results[1] as { url: string };
  assert.ok(url.startsWith(`${base}/graph-import/gim_`), url);

  const nodes = Array.from({ length: 1200 }, (_, i) => ({ key: `P${i}`, type: "零件" }));
  const wrong = await send(url, { nodes: [...nodes, { key: "X", type: "配件" }] });
  assert.equal(wrong.status, 400);
  assert.equal(wrong.body.code, "invalid_input");
  assert.match(String(wrong.body.message), /零件/);
  assert.equal((await send(url, "不是 JSON")).status, 400);

  const written = await send(url, { source: "erp.csv", complete: true, nodes });
  assert.equal(written.status, 200);
  assert.deepEqual(written.body.nodes, { created: 1200, updated: 0, unchanged: 0 });
  const [graph] = (await call("signal_read", [{ operation: "graph.list" }])).results[0];
  assert.equal(graph.nodes, 1200);

  // 轨迹只留条数。
  const trace = traces.findLast(({ tool }) => tool === "graph-import");
  assert.deepEqual(trace?.steps[0]?.input, {
    graph: graph.id,
    source: "erp.csv",
    complete: true,
    nodes: 1200,
    links: undefined,
  });
  assert.equal(trace?.caller.session?.key, "a");

  assert.equal((await send(`${url}x`, { nodes: [] })).status, 404);
  clock -= 2 * 60 * 60 * 1000;
  const old = await call("signal_write", [
    { operation: "graph.import", input: { graph: "供应链" } },
  ]);
  assert.equal((await send(old.results[0].url, { nodes: [] })).status, 404);
  await revokeToken(db, agent.token);
  assert.equal((await send(url, { nodes: [] })).status, 400);
});
