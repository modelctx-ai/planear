import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { EventsClientExtension } from "@modelcontextprotocol/client/ext/events";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import type { Actor, Filter, PlanearService, QueryInput } from "../../src/contract/index.ts";
import { compileFilter, isTimeDependent } from "../../src/core/filter/index.ts";
import { loadIssues } from "../../src/core/index.ts";
import { createEventsExtension, viewProjector, withEvents } from "../../src/events/index.ts";
import type { ViewSource } from "../../src/events/views.ts";
import { World } from "../core/world.ts";

const lead: Actor = { memberId: "lead", session: { key: "web" } };
const codex: Actor = { memberId: "codex", session: { key: "a" } };

let w: World;
let service: PlanearService;
let views: Record<string, { version: number; filter: Filter }>;

const source: ViewSource = {
  async find(tx, _memberId, id) {
    const view = await source.load(tx, id);
    assert.ok(view);
    return view;
  },
  async load(_tx, id) {
    const view = views[id];
    return (
      view && {
        id,
        queryVersion: view.version,
        personal: JSON.stringify(view.filter).includes('"me"'),
        timeDependent: isTimeDependent(view.filter),
      }
    );
  },
  async match(tx, view, memberId, issueIds) {
    const where = await compileFilter(tx, views[view.id]?.filter, { memberId, now: new Date() });
    let query = tx.selectFrom("issue").select("issue.id").where(where);
    if (issueIds) query = query.where("issue.id", "in", issueIds);
    return (await query.execute()).map((row) => row.id);
  },
  issues: (tx, ids) => loadIssues(tx, ids, new Date()),
};

async function changes(input: QueryInput<"view.changes">, actor = lead) {
  const { data } = await service.query(actor, "view.changes", input);
  const list = data.events.map((e) => `${e.type.slice(5)} ${e.payload.identifier}`);
  return { ...data, list };
}

async function snapshot(input: QueryInput<"view.snapshot">, actor = lead) {
  const { data } = await service.query(actor, "view.snapshot", input);
  return { ...data, list: data.items.map((i) => i.identifier).sort() };
}

beforeEach(async () => {
  views = {
    claimable: { version: 1, filter: { field: "claimable", op: "is", value: true } },
    mine: { version: 1, filter: { field: "assignee", op: "in", values: ["me"] } },
    leaf: { version: 1, filter: { field: "leaf", op: "is", value: true } },
  };
  w = await World.sample(viewProjector(source));
  service = withEvents(w.db, w.service, source);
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
  views.fe = {
    version: 1,
    filter: {
      all: [
        { field: "phase", op: "in", values: ["todo"] },
        { field: "label", op: "any", values: ["领域/前端"] },
        { field: "dependencies_satisfied", op: "is", value: true },
      ],
    },
  };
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
  const view = "claimable";
  const { cursor } = await changes({ view });
  views[view] = { version: 2, filter: { field: "project", op: "in", values: ["WEB"] } };
  await w.claim("codex/a", "API-8");
  const stale = await changes({ view, cursor });
  assert.equal(stale.resync, true);
  assert.deepEqual(stale.list, []);
  assert.equal((await changes({ view, cursor: stale.cursor })).resync, false);
  await assert.rejects(changes({ view, cursor: "abc" }), { code: "invalid_input" });
});

test("失效或已删除的视图不影响业务写入", async () => {
  await changes({ view: "claimable" });
  await changes({ view: "leaf" });
  views.claimable = { version: 1, filter: { field: "project", op: "in", values: ["GONE"] } };
  delete views.leaf;
  await w.claim("codex/a", "API-8");
  assert.deepEqual(await w.db.selectFrom("view_watch").selectAll().execute(), []);
});

test("含停滞的视图不能订阅", async () => {
  views.claimable = { version: 1, filter: { field: "stalled", op: "is", value: true } };
  await assert.rejects(changes({ view: "claimable" }), { code: "invalid_input" });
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

test("MCP Events：轮询与推送得到相同事件", async () => {
  const extension = createEventsExtension({ service, checkIntervalMs: 20 });
  const handler = createMcpHandler(
    () => new McpServer({ name: "planear", version: "0" }, { extensions: [extension] }),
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
