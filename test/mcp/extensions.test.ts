import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { type TestContext, test } from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { SkillsClient } from "@modelcontextprotocol/client/ext/skills";
import { TasksClientExtension } from "@modelcontextprotocol/client/ext/tasks";
import type { Caller } from "../../src/contract/index.ts";
import { createMcpHandler, createWaits, loadSignalSkills } from "../../src/mcp/index.ts";
import { World } from "../core/world.ts";

/** Tasks、Skills、资源和工具清单，对真实业务服务验证。 */
async function connect(t: TestContext, w: World, caller: Caller) {
  const { service } = w;
  const handler = createMcpHandler({
    service,
    extensions: [await loadSignalSkills()],
    waits: createWaits(service),
  });
  const http = createServer((req, res) => handler(req, res, caller)).listen(0, "127.0.0.1");
  await new Promise((resolve) => http.once("listening", resolve));
  const { port } = http.address() as AddressInfo;
  const tasks = new TasksClientExtension();
  const client = new Client(
    { name: "test", version: "1" },
    { versionNegotiation: { mode: "auto" }, extensions: [tasks] },
  );
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/`)));
  t.after(async () => {
    await client.close();
    http.closeAllConnections();
    http.close();
  });
  return { client, tasks, skills: new SkillsClient(client) };
}

const agent = (memberId: string, key: string): Caller => ({
  memberId,
  kind: "agent",
  session: { key },
});

test("等待人答复：未决时挂起，网页答复后得到同一结构的结果", async (t) => {
  const w = await World.empty();
  await w.as("lead").do("project.create", { key: "WEB", name: "网页" });
  await w.as("lead").do("issue.create", { project: "WEB", title: "写文案" });
  await w.claim("codex/a", "WEB-1");
  const asked = await w
    .as("codex/a")
    .do("question.ask", { issue: "WEB-1", body: "用哪版？", blocking: true });
  const { tasks, client } = await connect(t, w, agent("codex", "a"));
  const args = { question: asked.question.id, wait: true };

  const started = await tasks.callTool({ name: "question_get", arguments: args });
  assert.equal(started.kind, "task");
  assert.ok(started.kind === "task");
  const { taskId } = started.task;
  assert.equal((await tasks.get(taskId)).status, "working");

  // 取消只是不再等，提问仍然有效。
  await tasks.cancel(taskId);
  assert.equal((await tasks.get(taskId)).status, "working");

  await w.as("lead").do("question.answer", { question: asked.question.id, text: "简短版" });
  const done = await tasks.waitFor(taskId, { pollIntervalMs: 10 });
  assert.equal(done.status, "completed");
  assert.ok(done.status === "completed");
  const settled = await tasks.callTool({ name: "question_get", arguments: args });
  assert.ok(settled.kind === "result", "已有结果时直接返回");
  assert.deepEqual(done.result.structuredContent, settled.result.structuredContent);
  const { data } = settled.result.structuredContent as { data: { state: string } };
  assert.equal(data.state, "answered");
  const batch = { calls: [{ operation: "question.get", input: args }] };
  const once = await client.callTool({ name: "signal_read", arguments: batch });
  const waited = await tasks.get(`${taskId}:calls`);
  assert.ok(waited.status === "completed");
  assert.deepEqual(waited.result.structuredContent, once.structuredContent);
  await assert.rejects(tasks.get("question.get:nope"), { code: -32602 });
  await assert.rejects(tasks.get("issue.get:WEB-1"), { code: -32602 });
  await client.listTools();
});

test("等待验收：退回后得到原因", async (t) => {
  const w = await World.empty();
  await w.as("lead").do("project.create", { key: "WEB", name: "网页" });
  await w.as("lead").do("issue.create", { project: "WEB", title: "写文案" });
  const delivery = await w.deliver("codex/a", await w.claim("codex/a", "WEB-1"));
  const { tasks } = await connect(t, w, agent("codex", "a"));
  const started = await tasks.callTool({
    name: "delivery_get",
    arguments: { delivery, wait: true },
  });
  assert.ok(started.kind === "task");
  await w.as("lead").do("review.reject", { delivery, reason: "缺少标题" });
  const done = await tasks.waitFor(started.task.taskId, { pollIntervalMs: 10 });
  assert.ok(done.status === "completed");
  const { data } = done.result.structuredContent as {
    data: { state: string; review: { note: string } };
  };
  assert.deepEqual([data.state, data.review.note], ["rejected", "缺少标题"]);
});

test("只有人能用的操作不介绍给 Agent，直接调用仍被拒绝", async (t) => {
  const w = await World.empty();
  await w.as("lead").do("project.create", { key: "WEB", name: "网页" });
  await w.as("lead").do("issue.create", { project: "WEB", title: "写文案" });
  await w.claim("codex/a", "WEB-1");
  const { question } = await w
    .as("codex/a")
    .do("question.ask", { issue: "WEB-1", body: "用哪版？" });
  const { client } = await connect(t, w, agent("frontend", "f"));
  const { tools } = await client.listTools();
  assert.ok(tools.every((tool) => tool._meta?.["anthropic/alwaysLoad"]));
  const listed = await client.callTool({ name: "signal_find", arguments: {} });
  assert.doesNotMatch(JSON.stringify(listed.content), /question\.answer|claim\.revoke/);
  const refused = await client.callTool({
    name: "signal_write",
    arguments: {
      calls: [{ operation: "question.answer", input: { question: question.id, text: "我来答" } }],
    },
  });
  assert.equal(refused.isError, true);
  assert.match(JSON.stringify(refused.content), /human_required/);
});

test("Skills 与资源", async (t) => {
  const w = await World.sample();
  const { client, skills } = await connect(t, w, agent("frontend", "f"));
  const listed = await skills.list();
  assert.deepEqual(listed.skills.map((s) => s.frontmatter.name).sort(), ["plan", "review", "work"]);
  for (const { uri } of listed.skills) {
    const { contents } = await client.readResource({ uri });
    const [file] = contents;
    assert.ok(file && "text" in file && file.text);
  }
  const { resources } = await client.listResources();
  const uris = resources.map((r) => r.uri);
  assert.ok(uris.includes("issue://WEB-42") && uris.includes("project://API"));
  const read = async (uri: string) => JSON.stringify((await client.readResource({ uri })).contents);
  assert.match(await read("issue://WEB-42"), /API-7 完成且 verdict = pass（未满足/);
  assert.match(await read("project://WEB"), /WEB-45 修复移动端菜单/);
  const created = await client.callTool({
    name: "document_create",
    arguments: { project: "WEB", title: "高亮规范", body: "WEB-42 按区间渲染", session: "s" },
  });
  const { document } = (created.structuredContent as { data: { document: { id: string } } }).data;
  assert.match(await read(`document://${document.id}`), /按区间渲染/);
  assert.match(await read("issue://WEB-42"), new RegExp(`document://${document.id}`));
  assert.match(await read("project://WEB"), /高亮规范/);
  const { completion } = await client.complete({
    ref: { type: "ref/resource", uri: "issue://{key}" },
    argument: { name: "key", value: "高亮" },
  });
  assert.ok(completion.values.includes("WEB-42"));
  await assert.rejects(client.readResource({ uri: "issue://WEB-999" }));
});

test("经通用入口返回的内容精简，没读过的评论不会因此算作已读", async (t) => {
  const w = await World.empty();
  await w.as("lead").do("project.create", { key: "WEB", name: "网页" });
  const { group } = await w.as("lead").do("label_group.create", { name: "模块" });
  await w.as("lead").do("label.create", { name: "前端", group: group.id });
  await w.as("lead").do("issue.create", { project: "WEB", title: "写文案" });
  const { client } = await connect(t, w, agent("codex", "a"));
  const run = async (name: string, ...calls: unknown[]) => {
    const { structuredContent } = await client.callTool({ name, arguments: { calls } });
    return structuredContent as { results: Record<string, never>[]; position: number };
  };

  const update = { issue: "WEB-1", version: 1, addLabels: ["模块/前端"] };
  const claimed = await run(
    "signal_write",
    { operation: "issue.update", input: update },
    { operation: "issue.claim", input: { issue: "WEB-1" } },
  );
  assert.deepEqual(claimed.results[0], {
    issue: { identifier: "WEB-1", title: "写文案", status: "待办", version: 2 },
  });
  const { issue, project } = claimed.results[1] as never as Record<string, Record<string, unknown>>;
  assert.deepEqual(
    [issue?.status, issue?.labels, issue?.assignee, issue?.dueDate, project],
    ["进行中", ["模块/前端"], "@codex", undefined, { key: "WEB", name: "网页" }],
  );

  await w.as("lead").do("comment.create", { issue: "WEB-1", body: "改成短句" });
  const get = { operation: "issue.get", input: { issue: "WEB-1" } };
  // 多写了一层 issue 也认。
  const part = await run("signal_read", { ...get, select: ["issue.title"] });
  assert.deepEqual(part.results, [{ title: "写文案" }]);
  const full = await run("signal_read", get, { operation: "member.me" });
  assert.match(JSON.stringify(full.results), /改成短句/);
  assert.ok(part.position < full.position, "只取标题时没有带出评论");
});
