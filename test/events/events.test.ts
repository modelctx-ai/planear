import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { EventsClientExtension } from "@modelcontextprotocol/client/ext/events";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import type { Actor, Filter, Issue, PlanearService } from "../../src/contract/index.ts";
import { compileFilter, isTimeDependent } from "../../src/core/filter/index.ts";
import type { Db } from "../../src/db/open.ts";
import { createEventsExtension, viewProjector, withEvents } from "../../src/events/index.ts";
import type { ViewSource, WatchedView } from "../../src/events/views.ts";
import { openSample, T0 } from "../filter/sample.ts";

const lead: Actor = { memberId: "lead", session: { key: "web" } };
const codex: Actor = { memberId: "codex", session: { key: "a" } };

let db: Db;
let service: PlanearService;
let views: Record<string, { version: number; filter: Filter }>;
let commits = 0;

const source: ViewSource = {
  async find(tx, _memberId, id) {
    const view = await source.load(tx, id);
    assert.ok(view);
    return view;
  },
  async load(_tx, id): Promise<WatchedView | undefined> {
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
  async issues(_tx, ids) {
    return ids.map((id) => ({ id }) as Issue);
  },
};

/** 以直接写表代替业务操作，只检查事件本身的行为。 */
async function commit(
  issueId: string,
  type: string,
  phase?: string,
  payload: object = {},
  by = "codex/s",
) {
  commits += 1;
  const commitId = `c${commits}`;
  await db.transaction().execute(async (tx) => {
    if (phase) {
      const status_id = `${issueId.split("-")[0]}-${phase}`;
      await tx.updateTable("issue").set({ status_id }).where("id", "=", issueId).execute();
    }
    const { seq } = await tx
      .selectFrom("event")
      .select((eb) => eb.fn.max("seq").as("seq"))
      .executeTakeFirstOrThrow();
    const event = {
      seq: Number(seq ?? 0) + 1,
      id: `e${commits}`,
      commit_id: commitId,
      type,
      project_id: issueId.split("-")[0] ?? null,
      issue_id: issueId,
      session_id: by,
      cause_id: null,
      payload: JSON.stringify(payload),
      created_at: T0,
    };
    await tx.insertInto("event").values(event).execute();
    await viewProjector(source)(tx, { commitId, events: [event] });
  });
}

async function changes(view: string, cursor?: string, types?: ("entered" | "left" | "changed")[]) {
  const { data } = await service.query(lead, "view.changes", { view, cursor, types });
  return { ...data, list: data.events.map((e) => `${e.type.slice(5)} ${e.issueId}`) };
}

beforeEach(async () => {
  db = await openSample();
  views = {
    claimable: { version: 1, filter: { field: "claimable", op: "is", value: true } },
    mine: { version: 1, filter: { field: "assignee", op: "in", values: ["me"] } },
    leaf: { version: 1, filter: { field: "leaf", op: "is", value: true } },
  };
  const unused = () => Promise.reject(new Error("未使用"));
  service = withEvents(db, { execute: unused, query: unused }, source);
});
afterEach(() => db.destroy());

test("断线期间的进出按序补读（S22）", async () => {
  const { data } = await service.query(lead, "view.snapshot", { view: "claimable" });
  assert.deepEqual(
    data.items.map((i) => i.id),
    ["API-8", "WEB-45"],
  );
  await commit("API-8", "claim.created", "in_progress");
  await commit("API-8", "claim.ended", "todo");
  await commit("API-8", "claim.created", "in_progress");

  const all = await changes("claimable", data.cursor);
  assert.deepEqual(all.list, ["left API-8", "entered API-8", "left API-8"]);
  assert.deepEqual(
    all.events.map((e) => e.causeId),
    ["e1", "e2", "e3"],
  );
  assert.deepEqual((await changes("claimable", all.cursor)).list, []);
});

test("分批读取不丢不重，普通更新只在要求时返回", async () => {
  const { data } = await service.query(lead, "view.snapshot", { view: "claimable", limit: 1 });
  assert.ok(data.nextPage);
  await commit("API-8", "comment.created");
  await commit("API-8", "claim.created", "in_progress");
  const next = await service.query(lead, "view.snapshot", {
    view: "claimable",
    page: data.nextPage,
  });
  assert.deepEqual(
    next.data.items.map((i) => i.id),
    ["WEB-45"],
  );
  assert.equal(next.data.cursor, data.cursor);

  assert.deepEqual((await changes("claimable", data.cursor)).list, ["left API-8"]);
  const first = await service.query(lead, "view.changes", {
    view: "claimable",
    cursor: data.cursor,
    types: ["left", "changed"],
    limit: 1,
  });
  assert.equal(first.data.hasMore, true);
  assert.equal(first.data.events[0]?.type, "view.changed");
  assert.deepEqual((await changes("claimable", first.data.cursor)).list, ["left API-8"]);
});

test("上游变化使下游进入，子任务取消使父任务成为叶子", async () => {
  await db.updateTable("dependency").set({ field: "", expected: null }).execute();
  const claimable = (await changes("claimable")).cursor;
  const leaf = (await changes("leaf")).cursor;
  await commit("API-7", "delivery.accepted", "done");
  assert.deepEqual((await changes("claimable", claimable)).list, ["entered WEB-42"]);

  await commit("WEB-41", "issue.updated", "canceled");
  await commit("WEB-42", "issue.updated", "canceled");
  assert.deepEqual((await changes("leaf", leaf)).list, ["entered WEB-40"]);
});

test("移走子任务时旧父任务也重算", async () => {
  const { cursor } = await changes("leaf");
  await db.updateTable("issue").set({ parent_id: null }).where("id", "=", "WEB-41").execute();
  await db.updateTable("issue").set({ parent_id: "API-8" }).where("id", "=", "WEB-42").execute();
  await commit("WEB-42", "issue.updated", undefined, { changes: { parent: ["WEB-40", "API-8"] } });
  assert.deepEqual((await changes("leaf", cursor)).list, ["left API-8", "entered WEB-40"]);
});

test("「我」按订阅者区分", async () => {
  const mine = async (actor: Actor) =>
    (await service.query(actor, "view.snapshot", { view: "mine" })).data;
  const [forLead, forCodex] = [await mine(lead), await mine(codex)];
  assert.equal(forLead.items.length, 2);
  assert.equal(forCodex.items.length, 0);
  await db.updateTable("issue").set({ assignee_id: "codex" }).where("id", "=", "WEB-43").execute();
  await commit("WEB-43", "issue.assigned");
  assert.deepEqual((await changes("mine", forLead.cursor)).list, ["left WEB-43"]);
  const { data } = await service.query(codex, "view.changes", {
    view: "mine",
    cursor: forCodex.cursor,
  });
  assert.deepEqual(
    data.events.map((e) => e.type),
    ["view.entered"],
  );
});

test("条件变化要求重新读取，不伪装成任务变更", async () => {
  const { cursor } = await changes("claimable");
  views.claimable = { version: 2, filter: { field: "project", op: "in", values: ["WEB"] } };
  await commit("API-8", "claim.created", "in_progress");
  const stale = await changes("claimable", cursor);
  assert.equal(stale.resync, true);
  assert.deepEqual(stale.list, []);
  assert.equal((await changes("claimable", stale.cursor)).resync, false);
  await assert.rejects(changes("claimable", "abc"), { code: "invalid_input" });
});

test("失效或已删除的视图不影响业务写入", async () => {
  await changes("claimable");
  await changes("leaf");
  views.claimable = { version: 1, filter: { field: "project", op: "in", values: ["GONE"] } };
  delete views.leaf;
  await commit("API-8", "claim.created", "in_progress");
  assert.deepEqual(await db.selectFrom("view_watch").selectAll().execute(), []);
});

test("含停滞的视图不能订阅", async () => {
  views.claimable = { version: 1, filter: { field: "stalled", op: "is", value: true } };
  await assert.rejects(changes("claimable"), { code: "invalid_input" });
});

test("操作事件按位置增量读取，不含视图事件", async () => {
  await changes("claimable");
  const start = (await service.query(lead, "event.list", {})).data;
  assert.deepEqual(start, { events: [], position: 0, hasMore: false });
  await commit("API-8", "claim.created", "in_progress");
  await commit("WEB-45", "comment.created");
  const read = async (input: object) => {
    const { data } = await service.query(lead, "event.list", { after: 0, ...input });
    return { types: data.events.map((e) => e.type), ...data };
  };
  assert.deepEqual((await read({})).types, ["claim.created", "comment.created"]);
  assert.deepEqual((await read({ issue: "WEB-45" })).types, ["comment.created"]);
  assert.deepEqual((await read({ project: "API" })).types, ["claim.created"]);
  const first = await read({ limit: 1 });
  assert.equal(first.hasMore, true);
  assert.deepEqual((await read({ after: first.position })).types, ["comment.created"]);
  await assert.rejects(read({ issue: "WEB-999" }), { code: "not_found" });
});

test("MCP Events：发现、轮询与推送", async () => {
  const extension = createEventsExtension({ service, checkIntervalMs: 20 });
  const handler = createMcpHandler(
    () => new McpServer({ name: "planear", version: "0" }, { extensions: [extension] }),
  );
  const events = new EventsClientExtension({ pollIntervalFloorMs: 20 });
  const client = new Client(
    { name: "test", version: "0" },
    { versionNegotiation: { mode: "auto" }, extensions: [events] },
  );
  const authInfo = { token: "t", clientId: "c", scopes: [], extra: { caller: codex } };
  await client.connect(
    new StreamableHTTPClientTransport(new URL("http://localhost/mcp"), {
      fetch: (url, init) => handler.fetch(new Request(url, init), { authInfo }),
    }),
  );

  const { cursor } = await changes("claimable");
  await commit("API-8", "claim.created", "in_progress");
  await commit("API-8", "claim.ended", "todo");
  for (const delivery of ["poll", "push"] as const) {
    const subscription = await events.subscribe({
      name: "view.entered",
      arguments: { view: "claimable" },
      delivery,
      cursor,
    });
    for await (const event of subscription) {
      assert.equal(event.data.issueId, "API-8");
      break;
    }
  }

  const activity = await events.subscribe({
    name: "issue.activity",
    arguments: { issue: "API-8" },
    delivery: "push",
  });
  await commit("API-8", "progress.reported");
  await commit("API-8", "comment.created", undefined, {}, "lead/s");
  for await (const event of activity) {
    assert.equal(event.data.type, "comment.created");
    break;
  }
  await assert.rejects(
    events.subscribe({ name: "issue.activity", arguments: { issue: "WEB-999" }, delivery: "push" }),
    { kind: "notFound" },
  );
  await client.close();
  await handler.close();
});
