import assert from "node:assert/strict";
import { type ChildProcess, execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { promisify } from "node:util";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { EventsClientExtension } from "@modelcontextprotocol/client/ext/events";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

/**
 * 真实进程的端到端验收：人经 GraphQL 派活、答复、验收，多个 Agent 会话分别经
 * HTTP MCP、stdio MCP 和 GraphQL 工作，全部落在同一个数据库文件。
 */

// biome-ignore lint/suspicious/noExplicitAny: 响应形状由各接口的测试负责，这里只断言用到的字段。
type Json = any;

const main = new URL("../../src/server/main.ts", import.meta.url).pathname;
const run = promisify(execFile);
const tokens: Record<string, { id: string; token: string }> = {};
const cleanup: (() => Promise<unknown>)[] = [];
let directory: string;
let env: NodeJS.ProcessEnv;
let base: string;
let server: ChildProcess;

async function startServer(port: string) {
  server = spawn(process.execPath, [main, "serve"], {
    env: { ...env, PORT: port },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const [line] = await once(server.stdout as NodeJS.ReadableStream, "data");
  base = /http:\/\/[^/]+/.exec(String(line))?.[0] ?? "";
}

async function stopServer() {
  const exited = once(server, "exit");
  server.kill("SIGTERM");
  await exited;
}

async function planear(...args: string[]) {
  const { stdout } = await run(process.execPath, [main, ...args], { env });
  const [, id = "", token = ""] = /凭据 (\S+)\n令牌 (\S+)/.exec(stdout) ?? [];
  return { id, token };
}

/** GraphQL 调用。返回业务层的 data，被拒绝时抛出 { code, facts }。 */
async function graphql(who: string, field: string, input: Json, select: string) {
  const [handle = "", session] = who.split("/");
  const type = `${field[0]?.toUpperCase()}${field.slice(1)}Input!`;
  const kind = select.startsWith("query ") ? "query" : "mutation";
  const response = await fetch(`${base}/graphql`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${tokens[handle]?.token}`,
      ...(session && { "planear-session": session }),
    },
    body: JSON.stringify({
      query: `${kind} ($input: ${type}) { r: ${field}(input: $input) { data ${select.replace("query ", "")} } }`,
      variables: { input },
    }),
  });
  const body = (await response.json()) as Json;
  if (body.errors) throw body.errors[0].extensions ?? new Error(JSON.stringify(body.errors));
  return body.data.r.data;
}

/** MCP 工具调用。返回 data 与 position、notices，被拒绝时抛出 { code, facts }。 */
async function tool(client: Client, name: string, args: Json = {}, _meta?: Json) {
  const result = await client.callTool({ name, arguments: args, ...(_meta && { _meta }) });
  if (result.isError) throw JSON.parse((result.content as Json)[0].text);
  return result.structuredContent as Json;
}

async function connect(client: Client, transport: Json) {
  await client.connect(transport);
  await client.listTools();
  cleanup.push(() => client.close());
  return client;
}

function overHttp(handle: string, events?: EventsClientExtension) {
  const client = new Client(
    { name: "e2e", version: "0" },
    events ? { versionNegotiation: { mode: "auto" }, extensions: [events] } : {},
  );
  const headers = { authorization: `Bearer ${tokens[handle]?.token}` };
  const url = new URL(`${base}/mcp`);
  return connect(client, new StreamableHTTPClientTransport(url, { requestInit: { headers } }));
}

function overStdio(handle: string, session: string) {
  return connect(
    new Client({ name: "e2e", version: "0" }),
    new StdioClientTransport({
      command: process.execPath,
      args: [main, "mcp"],
      env: {
        PLANEAR_DB: env.PLANEAR_DB as string,
        PLANEAR_TOKEN: tokens[handle]?.token as string,
        CLAUDE_CODE_SESSION_ID: session,
      },
    }),
  );
}

const codexMeta = (id: string) => ({ "x-codex-turn-metadata": { session_id: id } });

before(async () => {
  directory = await mkdtemp(join(tmpdir(), "planear-e2e-"));
  env = { ...process.env, PLANEAR_DB: join(directory, "planear.db") };
  tokens.lead = await planear("member", "create", "lead", "--kind", "human", "--name", "负责人");
  for (const handle of ["codex", "claude", "review"]) {
    tokens[handle] = await planear("member", "create", handle, "--kind", "agent");
  }
  await startServer("0");
});

after(async () => {
  await Promise.allSettled(cleanup.map((close) => close()));
  await stopServer();
  await rm(directory, { recursive: true });
});

test("派活、领取、问答、交付、验收、接续与补读，跨接口衔接", async () => {
  // Agent 建档，人派活。
  const claude = await overStdio("claude", "cc-1");
  const { data: created } = await tool(claude, "project_create", {
    key: "API",
    name: "接口建设",
    lead: "@lead",
  });
  assert.equal(created.project.lead.handle, "lead");
  const issue = async (title: string, extra: Json = {}) =>
    (await tool(claude, "issue_create", { project: "API", title, ...extra })).data.issue.identifier;
  const [codes, client] = [await issue("统一错误码", { priority: "high" }), await issue("客户端")];
  const docs = await issue("补充文档", {
    dependencies: { conditions: [{ upstream: codes, field: "verdict", equals: "pass" }] },
  });
  const assigned = await graphql(
    "lead",
    "issueAssign",
    { issue: codes, assignee: "@codex" },
    "{ issue { unattendedSince claimable } }",
  );
  assert.ok(assigned.issue.unattendedSince);
  const codex = await overHttp("codex");
  const { data: start } = await tool(codex, "view_snapshot", { view: "claimable" }, codexMeta("a"));
  assert.deepEqual(start.items.map((i: Json) => i.identifier).sort(), [codes, client]);

  // 两个会话抢同一条，另一成员领不到指给别人的任务。
  await assert.rejects(tool(claude, "issue_claim", { issue: codes }), {
    code: "assigned_to_other",
  });
  const race = await Promise.allSettled(
    ["a", "b"].map((id) => tool(codex, "issue_claim", { issue: codes }, codexMeta(id))),
  );
  const winner = race[0]?.status === "fulfilled" ? "a" : "b";
  const loser = winner === "a" ? "b" : "a";
  const won = race.find((r) => r.status === "fulfilled") as Json;
  const lost = race.find((r) => r.status === "rejected") as Json;
  assert.equal(lost.reason.code, "already_claimed");
  assert.equal(lost.reason.facts.holder.session.key, winner);
  const claim = won.value.data.claim.id;

  // 提问经 MCP，答复经 GraphQL，Agent 不能代答。
  const asked = await tool(
    codex,
    "question_ask",
    { issue: codes, body: "数字还是字符串？", options: ["数字", "字符串"], blocking: true },
    codexMeta(winner),
  );
  const question = asked.data.question.id;
  await assert.rejects(tool(claude, "question_answer", { question, option: 1 }), {
    code: "human_required",
  });
  const inbox = await graphql(
    "lead",
    "inboxList",
    {},
    "query { unread topics { issue { identifier } items { reason } } }",
  );
  assert.equal(inbox.topics[0].issue.identifier, codes);
  assert.equal(inbox.topics[0].items[0].reason, "question");
  const submit = (readUpTo: number, extra: Json = {}) =>
    tool(
      codex,
      "delivery_submit",
      { claim, readUpTo, note: "已统一", ...extra },
      codexMeta(winner),
    );
  await assert.rejects(submit(asked.position), { code: "question_open" });
  await graphql("lead", "questionAnswer", { question, option: 1 }, "{ question { state } }");

  // 未读的答复挡住交付，读到位置后放行；重试得到同一次交付。
  const unseen = await submit(asked.position).then(
    () => assert.fail("应提示未读"),
    (e) => e,
  );
  assert.equal(unseen.code, "unseen_changes");
  assert.equal(unseen.facts.unseen[0].content.option, 1);
  const report = await tool(
    codex,
    "progress_report",
    { claim, text: "改用字符串" },
    codexMeta(winner),
  );
  assert.equal(report.notices.unseen[0].type, "answer");
  const delivered = await submit(report.position, { idempotencyKey: "d1" });
  const again = await submit(report.position, { idempotencyKey: "d1" });
  assert.equal(again.data.delivery.id, delivered.data.delivery.id);
  const delivery = delivered.data.delivery.id;

  // 自己不能验收；另一成员经 GraphQL 退回；换会话重做后由人通过，解锁下游。
  await assert.rejects(tool(codex, "review_accept", { delivery }, codexMeta(winner)), {
    code: "self_review",
  });
  await graphql(
    "review/r1",
    "reviewReject",
    { delivery, reason: "缺少迁移说明" },
    "{ delivery { state } }",
  );
  const redo = await tool(codex, "issue_claim_next", {}, codexMeta(loser));
  assert.equal(redo.data.issue.identifier, codes);
  assert.equal(redo.data.issue.deliveries[0].review.note, "缺少迁移说明");
  assert.equal(redo.data.issue.questions[0].answers[0].option, 1);
  const second = await tool(
    codex,
    "delivery_submit",
    {
      claim: redo.data.claim.id,
      readUpTo: redo.position,
      note: "补上迁移说明",
      result: { verdict: "pass" },
      evidence: [{ title: "PR", url: "https://example.com/pr/1" }],
      reviewer: "@lead",
    },
    codexMeta(loser),
  );
  await graphql(
    "lead",
    "reviewAccept",
    { delivery: second.data.delivery.id },
    "{ issue { phase } delivery { review { by { member { kind } } } } }",
  );
  const unlocked = await graphql("lead", "issueGet", { issue: docs }, "query { claimable }");
  assert.equal(unlocked.claimable, true);

  // 中断接续：stdio 会话消失，新的 stdio 会话先查到旧领取，再明确接管；旧会话回来被拒绝。
  const taken = await tool(claude, "issue_claim", { issue: docs });
  await tool(claude, "progress_report", { claim: taken.data.claim.id, text: "写到第二节" });
  const next = await overStdio("claude", "cc-2");
  assert.deepEqual((await tool(next, "claim_mine")).data, []);
  const [left] = (await tool(next, "claim_mine", { scope: "member" })).data;
  assert.equal(left.claim.session.key, "cc-1");
  const takeover = await tool(next, "claim_takeover", {
    claim: left.claim.id,
    reason: "原会话已退出",
  });
  assert.equal(takeover.data.issue.progress.text, "写到第二节");
  const gone = await tool(claude, "progress_report", {
    claim: taken.data.claim.id,
    text: "我回来了",
  }).then(
    () => assert.fail("旧会话应被拒绝"),
    (e) => e,
  );
  assert.deepEqual([gone.code, gone.facts.reason], ["claim_lost", "taken_over"]);
  assert.equal(gone.facts.holder.session.key, "cc-2");

  // 服务重启后，从最初的游标按序补读每一次进出。
  await codex.close();
  const port = new URL(base).port;
  await stopServer();
  await startServer(port);
  const resumed = await overHttp("codex");
  const { data: changes } = await tool(
    resumed,
    "view_changes",
    { view: "claimable", cursor: start.cursor },
    codexMeta("c"),
  );
  assert.equal(changes.resync, false);
  assert.deepEqual(
    changes.events.map((e: Json) => `${e.type} ${e.payload.identifier}`),
    [
      `view.left ${codes}`,
      `view.entered ${codes}`,
      `view.left ${codes}`,
      `view.entered ${docs}`,
      `view.left ${docs}`,
    ],
  );

  // 同一份事实在两种接口上一致。
  const input = { issue: codes, limit: 200 };
  const viaMcp = (await tool(next, "issue_history", input)).data;
  const viaGraphql = await graphql(
    "lead",
    "issueHistory",
    input,
    "query { seq id commitId type payload at }",
  );
  const same = ["seq", "id", "commitId", "type", "payload", "at"];
  assert.deepEqual(
    viaGraphql,
    viaMcp.map((e: Json) => Object.fromEntries(same.map((key) => [key, e[key]]))),
  );
  assert.deepEqual(
    viaMcp.map((e: Json) => e.type),
    [
      "issue.created",
      "issue.assigned",
      "claim.created",
      "question.opened",
      "question.answered",
      "progress.reported",
      "claim.ended",
      "delivery.submitted",
      "delivery.rejected",
      "claim.created",
      "claim.ended",
      "delivery.submitted",
      "delivery.accepted",
    ],
  );
});

test("推送：另一进程的写入送达订阅者，撤销凭据后停止", async () => {
  const events = new EventsClientExtension({ pollIntervalFloorMs: 20 });
  await overHttp("review", events);
  const subscription = await events.subscribe({
    name: "issue.activity",
    arguments: { project: "API", types: ["comment.created"] },
    delivery: "push",
  });
  const stream = subscription[Symbol.asyncIterator]();
  const writer = await overStdio("claude", "cc-3");
  await tool(writer, "comment_create", { issue: "API-1", body: "撤销之前" });
  assert.equal((await stream.next()).value.data.type, "comment.created");
  await planear("credential", "revoke", tokens.review?.id as string);
  await tool(writer, "comment_create", { issue: "API-1", body: "撤销之后" });
  await assert.rejects(stream.next(), { kind: "forbidden" });

  // 已启动的 stdio 进程同样失效。
  await planear("credential", "revoke", tokens.claude?.id as string);
  await assert.rejects(tool(writer, "member_me"), { code: "not_allowed" });
});
