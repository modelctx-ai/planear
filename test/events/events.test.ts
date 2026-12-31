import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { EventsClientExtension } from "@modelcontextprotocol/client/ext/events";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import type { Actor, Filter, QueryInput, SignalService } from "../../src/contract/index.ts";
import { createEventsExtension, projectViews, withEvents } from "../../src/events/index.ts";
import { World } from "../core/world.ts";

const lead: Actor = { memberId: "lead", session: { key: "web" } };
const codex: Actor = { memberId: "codex", session: { key: "a" } };

let w: World;
let service: SignalService;
/** 测试用名到视图 ID。 */
let views: Record<string, string>;

const saveView = async (filter: Filter) =>
  (await w.as("lead").do("view.create", { name: "测试", visibility: "shared", filter })).view;

async function changes(input: QueryInput<"view.changes">, actor = lead) {
  const { data } = await service.query(actor, "view.changes", {
    ...input,
    view: views[input.view] ?? input.view,
  });
  const list = data.events.map((e) => `${e.type.slice(5)} ${e.payload.identifier}`);
  return { ...data, list };
}

async function snapshot(input: QueryInput<"view.snapshot">, actor = lead) {
  const { data } = await service.query(actor, "view.snapshot", {
    ...input,
    view: views[input.view] ?? input.view,
  });
  return { ...data, list: data.items.map((i) => i.identifier).sort() };
}

beforeEach(async () => {
  w = await World.sample(projectViews);
  service = withEvents(w.db, w.service);
  views = {
    claimable: "claimable",
    mine: (await saveView({ field: "assignee", op: "in", values: ["me"] })).id,
    leaf: (await saveView({ field: "leaf", op: "is", value: true })).id,
  };
});
afterEach(() => w.db.destroy());

test("断线期间的进出按序补读（S22）", async () => {
  const start = await snapshot({ view: "claimable" });
  assert.deepEqual(start.list, ["API-8", "WEB-45"]);
  const claim = await w.claim("codex/a", "API-8");
  await w.as("codex/a").do("claim.release", { claim, note: "先放下" });
  const { position } = await w.as("codex/b").write("issue.claim", { issue: "API-8" });

  const all = await changes({ view: "claimable", cursor: start.cursor });
  assert.deepEqual(all.list, ["left API-8", "entered API-8", "left API-8"]);
  assert.equal(all.events.at(-1)?.seq, position);
  assert.deepEqual((await changes({ view: "claimable", cursor: all.cursor })).list, []);
  assert.deepEqual((await snapshot({ view: "claimable" })).list, ["WEB-45"]);
});

test("依赖条件的重放验收", async () => {
  views.fe = (
    await saveView({
      all: [
        { field: "phase", op: "in", values: ["todo"] },
        { field: "label", op: "any", values: ["领域/前端"] },
        { field: "dependencies_satisfied", op: "is", value: true },
      ],
    })
  ).id;
  const start = await snapshot({ view: "fe" });
  assert.deepEqual(start.list, ["WEB-45"]);
  const accept = async (verdict: string) =>
    w.as("review/a").write("review.accept", {
      delivery: await w.pending("API-7"),
      result: { verdict },
    });
  await accept("fail");
  await w.as("lead").do("issue.reopen", { issue: "API-7", reason: "重测" });
  await w.as("lead").do("issue.assign", { issue: "API-7", assignee: null });
  await w.deliver("backend/a", await w.claim("backend/a", "API-7"), { reviewer: "review" });
  const accepted = await accept("pass");
  await w.as("lead").do("comment.create", { issue: "WEB-42", body: "加油" });
  await w.claim("frontend/a", "WEB-42");

  const replay = await changes({ view: "fe", cursor: start.cursor });
  assert.deepEqual(replay.list, ["entered WEB-42", "left WEB-42"]);
  const { events } = (
    await service.query(lead, "event.list", { after: 0, types: ["delivery.accepted"], limit: 200 })
  ).data;
  assert.equal(replay.events[0]?.causeId, events.at(-1)?.id);
  assert.equal(replay.events[0]?.commitId, accepted.commitId);
  assert.deepEqual((await snapshot({ view: "fe" })).list, ["WEB-45"]);
});

test("分批读取不丢不重，普通更新只在要求时返回", async () => {
  const first = await snapshot({ view: "claimable", limit: 1 });
  assert.ok(first.nextPage);
  await w.as("lead").do("comment.create", { issue: "API-8", body: "注意兼容" });
  await w.claim("codex/a", "API-8");
  const rest = await snapshot({ view: "claimable", page: first.nextPage });
  assert.equal(rest.cursor, first.cursor);

  const view = "claimable";
  const members = new Set([...first.list, ...rest.list]);
  for (const change of (await changes({ view, cursor: first.cursor })).list) {
    const [type, id = ""] = change.split(" ");
    if (type === "left") members.delete(id);
    else members.add(id);
  }
  assert.deepEqual([...members], ["WEB-45"]);

  const { cursor } = first;
  const page = await changes({ view, cursor, types: ["left", "changed"], limit: 1 });
  assert.equal(page.hasMore, true);
  assert.deepEqual(page.list, ["changed API-8"]);
  assert.deepEqual((await changes({ view, cursor: page.cursor })).list, ["left API-8"]);
});

test("子任务增减时重算父任务的叶子身份", async () => {
  const { cursor } = await changes({ view: "leaf" });
  const move = async (issue: string, parent: string | null) => {
    const { version } = await w.issue(issue);
    await w.as("lead").do("issue.update", { issue, version, parent });
  };
  await move("WEB-41", null);
  await move("WEB-42", "WEB-45");
  assert.deepEqual((await changes({ view: "leaf", cursor })).list.sort(), [
    "entered WEB-40",
    "left WEB-45",
  ]);
  const next = await changes({ view: "leaf" });
  await w.as("lead").do("issue.cancel", { issue: "WEB-42", reason: "不做了" });
  assert.deepEqual((await changes({ view: "leaf", cursor: next.cursor })).list, ["entered WEB-45"]);
});

test("「我」按订阅者区分", async () => {
  const [forLead, forCodex] = [
    await snapshot({ view: "mine" }),
    await snapshot({ view: "mine" }, codex),
  ];
  assert.deepEqual(forCodex.list, []);
  await w.as("lead").do("issue.assign", { issue: "WEB-43", assignee: "@codex" });
  assert.deepEqual((await changes({ view: "mine", cursor: forLead.cursor })).list, ["left WEB-43"]);
  assert.deepEqual((await changes({ view: "mine", cursor: forCodex.cursor }, codex)).list, [
    "entered WEB-43",
  ]);
});

test("条件变化要求重新读取，不伪装成任务变更", async () => {
  const saved = await saveView({ field: "claimable", op: "is", value: true });
  const view = saved.id;
  const { cursor } = await changes({ view });
  const update = async (input: { name?: string; filter?: Filter }) => {
    const version = (await w.as("lead").read("view.get", { view })).version;
    await w.as("lead").do("view.update", { view, version, ...input });
  };
  await update({ name: "改名不影响订阅" });
  assert.equal((await changes({ view, cursor })).resync, false);
  await update({ filter: { field: "project", op: "in", values: ["WEB"] } });
  await w.claim("codex/a", "API-8");
  const stale = await changes({ view, cursor });
  assert.equal(stale.resync, true);
  assert.deepEqual(stale.list, []);
  assert.equal((await changes({ view, cursor: stale.cursor })).resync, false);
  await assert.rejects(changes({ view, cursor: "abc" }), { code: "invalid_input" });
});

test("失效或已删除的视图不影响业务写入", async () => {
  const { mine: broken = "", leaf: deleted = "" } = views;
  await changes({ view: broken });
  await changes({ view: deleted });
  const filter = JSON.stringify({ field: "project", op: "in", values: ["GONE"] });
  await w.db.updateTable("saved_view").set({ filter }).where("id", "=", broken).execute();
  await w.as("lead").do("view.delete", { view: deleted });
  await w.claim("codex/a", "API-8");
  await assert.rejects(changes({ view: deleted }), { code: "not_found" });
  await assert.rejects(changes({ view: broken }), { code: "not_found" });
  assert.deepEqual(await w.db.selectFrom("view_watch").selectAll().execute(), []);
});

test("含停滞或相对日期的视图不能订阅", async () => {
  await assert.rejects(changes({ view: "stalled" }), { code: "invalid_input" });
  const due = async (to: string) => {
    const filter = { any: [{ field: "due", op: "between", to } as const] };
    return (await w.as("lead").do("view.create", { name: to, filter })).view.id;
  };
  await assert.rejects(changes({ view: await due("today") }), { code: "invalid_input" });
  await changes({ view: await due("2026-01-10") });
});

test("操作事件按位置增量读取，不含视图事件", async () => {
  await changes({ view: "claimable" });
  const { position } = (await service.query(lead, "event.list", {})).data;
  await w.claim("codex/a", "API-8");
  await w.as("lead").do("comment.create", { issue: "WEB-45", body: "先看这条" });
  const read = async (input: QueryInput<"event.list">) => {
    const { data } = await service.query(lead, "event.list", { after: position, ...input });
    return { types: data.events.map((e) => e.type), ...data };
  };
  assert.deepEqual((await read({})).types, ["claim.created", "comment.created"]);
  assert.deepEqual((await read({ issue: "WEB-45" })).types, ["comment.created"]);
  assert.deepEqual((await read({ project: "API" })).types, ["claim.created"]);
  const first = await read({ limit: 1 });
  assert.equal(first.hasMore, true);
  assert.deepEqual((await read({ after: first.position })).types, ["comment.created"]);
  await assert.rejects(read({ issue: "WEB-999" }), { code: "not_found" });
  await assert.rejects(read({ after: 1e6 }), { code: "invalid_input" });
});

test("收件箱事件只给接收人，他人的个人视图不可订阅", async () => {
  const { position } = (await service.query(codex, "event.list", {})).data;
  await w.as("lead").do("comment.create", { issue: "WEB-45", body: "@codex 看一下" });
  await w.as("lead").do("comment.create", { issue: "WEB-45", body: "被提及后自动关注" });
  const inbox = async (actor: Actor) => {
    const input = { after: position, inbox: true };
    const { data } = await service.query(actor, "event.list", input);
    return data.events.map((e) => e.type);
  };
  assert.deepEqual(await inbox(codex), ["mention.created", "comment.created"]);
  assert.deepEqual(await inbox({ memberId: "review", session: { key: "a" } }), []);

  const { view } = await w.as("lead").do("view.create", { name: "个人" });
  await assert.rejects(changes({ view: view.id }, codex), { code: "not_found" });
});

test("MCP Events：轮询与推送得到相同事件", async () => {
  const extension = createEventsExtension({ service, checkIntervalMs: 20 });
  const handler = createMcpHandler(
    () => new McpServer({ name: "signal", version: "0" }, { extensions: [extension] }),
  );
  const events = new EventsClientExtension({ pollIntervalFloorMs: 20 });
  const client = new Client(
    { name: "test", version: "0" },
    { versionNegotiation: { mode: "auto" }, extensions: [events] },
  );
  const authInfo = { token: "", clientId: "codex", scopes: [], extra: { caller: codex } };
  await client.connect(
    new StreamableHTTPClientTransport(new URL("http://localhost/mcp"), {
      fetch: (url, init) => handler.fetch(new Request(url, init), { authInfo }),
    }),
  );

  const { cursor } = await changes({ view: "claimable" });
  const claim = await w.claim("codex/a", "API-8");
  await w.as("codex/a").do("claim.release", { claim, note: "先放下" });
  const ids = [];
  for (const delivery of ["poll", "push"] as const) {
    const subscription = await events.subscribe({
      name: "view.entered",
      arguments: { view: "claimable" },
      delivery,
      cursor,
    });
    for await (const event of subscription) {
      ids.push(event.eventId);
      break;
    }
  }
  assert.equal(ids[0], ids[1]);

  const activity = await events.subscribe({
    name: "issue.activity",
    arguments: { issue: "API-8" },
    delivery: "push",
  });
  await w.as("codex/a").do("comment.create", { issue: "API-8", body: "自己的评论" });
  await w.as("lead").do("comment.create", { issue: "API-8", body: "人的评论" });
  for await (const event of activity) {
    assert.equal((event.data.by as { key: string }).key, "web");
    break;
  }
  await assert.rejects(
    events.subscribe({ name: "issue.activity", arguments: { issue: "WEB-999" }, delivery: "push" }),
    { kind: "notFound" },
  );
  await client.close();
  await handler.close();
});

test("活动回顾由近到远翻页，未知事件类型被拒绝", async () => {
  const { position } = (await service.query(codex, "event.list", { project: "WEB" })).data;
  const all = await service.query(codex, "event.list", { project: "WEB", after: 0, limit: 200 });
  const seen: number[] = [];
  for (let before = position + 1, more = true; more; ) {
    const { data } = await service.query(codex, "event.list", { project: "WEB", before, limit: 7 });
    seen.push(...data.events.map((e) => e.seq));
    before = data.position;
    more = data.hasMore;
  }
  assert.deepEqual(seen, all.data.events.map((e) => e.seq).reverse());
  for (const input of [{ types: ["question.answer" as never] }, { after: 0, before: 9 }]) {
    await assert.rejects(service.query(codex, "event.list", input), { code: "invalid_input" });
  }
});
