import assert from "node:assert/strict";
import { test } from "node:test";
import type { Filter } from "../../src/contract/index.ts";
import { World } from "./world.ts";

const unfinished: Filter = { field: "phase", op: "not_in", values: ["done", "canceled"] };
const search: Filter = { field: "label", op: "any", values: ["领域/搜索"] };
const high: Filter = { field: "priority", op: "in", values: ["high"] };
const names = (page: { items: { identifier: string }[] }) =>
  page.items.map((i) => i.identifier).sort();

async function searchView(w: World) {
  const { view } = await w.as("lead").do("view.create", {
    name: "跨项目 · 搜索",
    visibility: "shared",
    filter: { all: [unfinished, search] },
    display: { layout: "table", groupBy: { field: "project" } },
  });
  return view;
}

test("保存可复用视图：临时条件只收窄，另存互不影响", async () => {
  const w = await World.sample();
  const view = await searchView(w);
  const codex = w.as("codex/a");
  const open = (filter?: Filter) =>
    codex.read("view.issues", { view: view.id, ...(filter && { filter }) });

  const page = await open();
  assert.deepEqual(names(page), ["API-7", "WEB-40", "WEB-42", "WEB-43"]);
  assert.deepEqual(page.completion, { done: 0, total: 3 });
  assert.deepEqual(names(await open(high)), ["API-7", "WEB-40", "WEB-42"]);

  const { view: copy } = await codex.do("view.copy", { view: view.id, name: "搜索 · 高优" });
  assert.equal(copy.visibility, "private");
  assert.equal(copy.owner?.handle, "codex");
  await codex.do("view.update", {
    view: copy.id,
    version: copy.version,
    filter: { all: [unfinished, search, high] },
  });

  const { version } = await w.issue("WEB-45");
  const label = (await codex.read("label.list", {})).find((l) => l.name === "搜索");
  await codex.do("issue.update", { issue: "WEB-45", version, addLabels: [label?.id ?? ""] });
  assert.deepEqual(names(await open()), ["API-7", "WEB-40", "WEB-42", "WEB-43", "WEB-45"]);
  assert.deepEqual(names(await codex.read("view.issues", { view: copy.id })), [
    "API-7",
    "WEB-40",
    "WEB-42",
  ]);

  await codex.do("view.delete", { view: copy.id });
  await assert.rejects(codex.read("view.get", { view: copy.id }), { code: "not_found" });
  assert.equal((await w.issue("WEB-45")).labels.length, 3);
});

test("临时条件不能把归档的 Issue 带进视图", async () => {
  const w = await World.sample();
  const lead = w.as("lead");
  const { view } = await lead.do("view.create", { name: "全部" });
  await lead.do("issue.archive", { issue: "WEB-45" });
  const open = async (value: "only" | "all") =>
    (
      await lead.read("view.issues", {
        view: view.id,
        filter: { field: "archived", op: "is", value },
      })
    ).total;
  assert.equal(await open("all"), 7);
  assert.equal(await open("only"), 0);
  const listed = await lead.read("issue.list", {
    filter: { field: "archived", op: "is", value: "only" },
  });
  assert.deepEqual(names(listed), ["WEB-45"]);
});

test("可见性与维护权", async () => {
  const w = await World.sample();
  const lead = w.as("lead");
  const codex = w.as("codex/a");
  const shared = await searchView(w);
  const { view: mine } = await lead.do("view.create", { name: "只给自己", projects: ["WEB"] });

  await codex.rejected("view.update", { view: shared.id, version: 1, name: "x" }, "not_allowed");
  await codex.rejected("view.delete", { view: mine.id }, "not_found");
  await codex.rejected("view.favorite", { view: mine.id, favorite: true }, "not_found");
  await lead.rejected("view.update", { view: "claimable", version: 1 }, "not_allowed");
  await lead.rejected("view.update", { view: mine.id, version: 9 }, "version_conflict");

  const list = async (who: typeof lead, input = {}) =>
    (await who.read("view.list", input)).map((v) => v.name);
  assert.equal((await list(codex)).includes("只给自己"), false);
  assert.deepEqual(await list(lead, { project: "WEB" }), ["只给自己"]);
  await codex.do("view.favorite", { view: shared.id, favorite: true });
  assert.deepEqual(await list(codex, { favorite: true }), ["跨项目 · 搜索"]);
  assert.deepEqual(await list(lead, { favorite: true }), []);
});

test("查询版本只随范围和筛选变化", async () => {
  const w = await World.sample();
  const lead = w.as("lead");
  let view = await searchView(w);
  const update = async (patch: object) => {
    view = (await lead.do("view.update", { view: view.id, version: view.version, ...patch })).view;
    return view.queryVersion;
  };
  assert.equal(await update({ name: "搜索", display: { layout: "board" } }), 1);
  assert.equal(await update({ filter: { all: [unfinished, search] } }), 1);
  assert.equal(await update({ projects: ["WEB"] }), 2);
  assert.equal(
    await update({ filter: { field: "created", op: "between", from: "2026-01-01" } }),
    3,
  );
  await lead.do("workspace.update", { timeZone: "Asia/Shanghai" });
  assert.equal((await lead.read("view.get", { view: view.id })).queryVersion, 4);
  await lead.rejected("workspace.update", { timeZone: "Mars/Base" }, "invalid_input");
});

test("内置视图按查看者解析", async () => {
  const w = await World.sample();
  const open = async (who: string, view: string) =>
    names(await w.as(who).read("view.issues", { view }));
  assert.deepEqual(await open("codex/a", "claimable"), ["API-8", "WEB-45"]);
  assert.deepEqual(await open("codex/a", "unattended"), []);
  assert.deepEqual(await open("lead", "awaiting-answer"), ["WEB-43"]);
  assert.deepEqual(await open("review/a", "awaiting-answer"), []);
  assert.deepEqual(await open("lead", "pending-review"), ["API-7", "WEB-43"]);
  assert.deepEqual(await open("lead", "blocked-high"), ["WEB-42"]);
  w.clock += 3 * 3_600_000;
  assert.deepEqual(await open("lead", "stalled"), ["WEB-40"]);
});

test("解释为何未命中", async () => {
  const w = await World.sample();
  const view = await searchView(w);
  const explain = await w.as("lead").read("view.explain", { view: view.id, issue: "WEB-41" });
  assert.partialDeepStrictEqual(explain, {
    matched: false,
    all: [
      { matched: true },
      {
        matched: false,
        all: [
          { matched: false, condition: { field: "phase" } },
          { matched: true, condition: { field: "label" } },
        ],
      },
    ],
  });
});

test("分组计数，多值标签可重复计入", async () => {
  const w = await World.sample();
  const groups = async (groupBy: {
    field: "phase" | "assignee" | "label" | "label_group";
    labelGroup?: string;
  }) => {
    const result = await w.as("lead").read("issue.groups", { groupBy });
    assert.equal(result.total, 8);
    return result.groups.map((g) => [g.name, g.count]);
  };
  assert.deepEqual(await groups({ field: "phase" }), [
    ["todo", 3],
    ["in_progress", 1],
    ["in_review", 2],
    ["done", 1],
    ["canceled", 1],
  ]);
  assert.deepEqual(Object.fromEntries(await groups({ field: "label_group", labelGroup: "领域" })), {
    前端: 3,
    后端: 2,
    搜索: 5,
    "": 1,
  });
  const byLabel = await groups({ field: "label" });
  assert.equal(byLabel.length, 7);
  assert.deepEqual(byLabel.at(-1), ["", 1]);
  assert.deepEqual((await groups({ field: "assignee" })).at(-1), ["", 3]);
  for (const field of ["project", "status", "priority"] as const) {
    const { groups: found } = await w.as("lead").read("issue.groups", { groupBy: { field } });
    assert.equal(
      found.reduce((sum, g) => sum + g.count, 0),
      8,
    );
  }
});

test("总览的每个数字与明细一致，并给出上次查看后的变化", async () => {
  const w = await World.sample();
  const lead = w.as("lead");
  const since = new Date(w.clock).toISOString();
  await lead.do("review.accept", {
    delivery: await w.pending("API-7"),
    result: { verdict: "pass" },
  });
  await w.as("codex/a").do("issue.create", { project: "WEB", title: "新发现", assignee: "codex" });
  await lead.do("issue.cancel", { issue: "WEB-45", reason: "不做了" });

  const overview = await lead.read("overview", { since });
  const attention = [
    "awaitingAnswer",
    "pendingReview",
    "unattended",
    "stalled",
    "blocked",
  ] as const;
  for (const scope of [overview, ...overview.projects]) {
    for (const name of attention) {
      const { count, filter } = scope[name];
      assert.equal((await lead.read("issue.list", { filter })).total, count, name);
    }
  }
  assert.deepEqual(overview.completion, { done: 2, total: 6 });
  assert.deepEqual(
    attention.map((name) => overview[name].count),
    [1, 1, 2, 0, 0],
  );
  assert.deepEqual(
    overview.projects.map((p) => [p.project.key, p.changes]),
    [
      ["API", { completed: 1, added: 0, canceled: 0 }],
      ["WEB", { completed: 0, added: 1, canceled: 1 }],
    ],
  );
});

test("列表与总览直接给出被哪条任务、被谁卡住", async () => {
  const w = await World.sample();
  const lead = w.as("lead");
  await lead.do("issue.create", {
    project: "API",
    title: "接入",
    dependencies: { mode: "any", conditions: [{ upstream: "API-7" }, { upstream: "API-8" }] },
  });
  await w.claim("codex/a", "API-8");
  const blockedBy = async () => {
    const { items } = await lead.read("issue.list", {
      filter: { field: "blocked", op: "is", value: true },
      sort: [{ field: "identifier", direction: "asc" }],
    });
    return items.map((i) => [
      i.identifier,
      ...i.blockedBy.map((b) => [b.identifier, b.reason, b.assignee?.handle, b.session?.key]),
    ]);
  };
  const api7 = ["API-7", "not_done", "review", undefined];
  assert.deepEqual(await blockedBy(), [
    ["API-9", api7, ["API-8", "not_done", "codex", "a"]],
    ["WEB-42", api7],
  ]);
  const { blockers } = await lead.read("overview", {});
  assert.deepEqual(
    blockers.map((b) => [b.identifier, b.blocks.map((i) => i.identifier)]),
    [
      ["API-7", ["API-9", "WEB-42"]],
      ["API-8", ["API-9"]],
    ],
  );

  // 完成但结果不符，仍指出是哪条。ANY 已满足的不再列出。
  const delivery = await w.pending("API-7");
  await lead.do("review.accept", { delivery, result: { verdict: "fail" } });
  assert.deepEqual(await blockedBy(), [
    ["WEB-42", ["API-7", "result_mismatch", "review", undefined]],
  ]);
  assert.deepEqual(
    (await w.issue("WEB-43")).awaitingAnswerFrom.map((m) => m.handle),
    ["lead"],
  );
});

test("删除状态：同阶段迁移，引用它的视图须由维护者处理", async () => {
  const w = await World.sample();
  const lead = w.as("lead");
  const web = { project: "WEB" };
  await lead.rejected("status.delete", { ...web, status: "进行中" }, "invalid_input");
  const { status } = await lead.do("status.create", {
    ...web,
    name: "联调中",
    phase: "in_progress",
    position: 0,
  });
  const statuses = (await lead.read("project.get", web)).statuses;
  assert.deepEqual([statuses[0]?.name, statuses.length], ["联调中", 7]);
  await lead.rejected("status.update", { ...web, status: "联调中", name: "待办" }, "invalid_input");

  const { view } = await lead.do("view.create", {
    name: "进行中的",
    visibility: "shared",
    filter: { field: "status", op: "in", values: ["WEB/进行中"] },
  });
  await lead.rejected("status.delete", { ...web, status: "进行中" }, "invalid_input");
  await lead.rejected(
    "status.delete",
    { ...web, status: "进行中", moveTo: "已完成" },
    "invalid_input",
  );
  const result = await w.step(
    () => lead.do("status.delete", { ...web, status: "进行中", moveTo: "联调中" }),
    ["issue.updated", "settings.updated"],
  );
  assert.deepEqual(result, { moved: 1, affectedViews: [{ id: view.id, name: view.name }] });
  assert.equal((await w.issue("WEB-40")).status.id, status.id);
  assert.deepEqual(
    (await lead.read("view.get", { view: view.id })).problems.map((p) => p.kind),
    ["invalid"],
  );
  await assert.rejects(lead.read("view.issues", { view: view.id }), { code: "not_found" });
});

test("标签：改名不影响视图，停用后保留引用并标明，改单选须先消除冲突", async () => {
  const w = await World.sample();
  const lead = w.as("lead");
  const view = await searchView(w);
  const label = (await lead.read("label.list", {})).find((l) => l.name === "搜索");
  const id = label?.id ?? "";
  await lead.rejected("label.update", { label: id, name: "前端" }, "invalid_input");
  await lead.do("label.update", {
    label: id,
    name: "检索",
    description: "搜索相关",
    disabled: true,
  });
  assert.equal((await lead.read("view.issues", { view: view.id })).total, 4);
  const { problems } = await lead.read("view.get", { view: view.id });
  assert.deepEqual(problems, [
    { kind: "disabled_label", message: "标签已停用：检索", path: "all[1]." },
  ]);
  const { version } = await w.issue("WEB-45");
  await lead.rejected(
    "issue.update",
    { issue: "WEB-45", version, addLabels: [id] },
    "invalid_input",
  );

  const groups = await lead.read("label_group.list", {});
  const area = groups.find((g) => g.name === "领域")?.id ?? "";
  const facts = await lead.rejected(
    "label_group.update",
    { group: area, exclusive: true },
    "invalid_input",
  );
  assert.deepEqual([...(facts.refs ?? [])].sort(), ["API-7", "WEB-41", "WEB-42"]);
  const type = groups.find((g) => g.name === "类型")?.id ?? "";
  const { group } = await lead.do("label_group.update", {
    group: type,
    name: "性质",
    exclusive: false,
  });
  assert.deepEqual(group, { id: type, name: "性质", exclusive: false });
});
