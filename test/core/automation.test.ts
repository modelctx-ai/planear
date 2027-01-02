import assert from "node:assert/strict";
import { test } from "node:test";
import { sql } from "kysely";
import { createAutomation } from "../../src/core/index.ts";
import { projectViews } from "../../src/events/index.ts";
import { World } from "./world.ts";

/** 样例从 1 月 10 日（周六）开始，时区按样例的工作空间。 */
async function start() {
  const world = await World.sample(projectViews);
  const run = createAutomation({
    db: world.db,
    now: () => new Date(world.clock),
    onCommit: projectViews,
  });
  const goTo = async (day: string) => {
    world.clock = Date.parse(`${day}T04:00:00.000Z`);
    await run();
  };
  return { world, lead: world.as("lead"), run, goTo };
}

const events = async (world: World, type: string) =>
  (await world.db.selectFrom("event").selectAll().where("type", "=", type).execute()).length;

test("定时任务：截止日过后新建下一条，停机期间只补最近一条，月底不漂移", async () => {
  const { world, lead, run, goTo } = await start();
  const { recurrence } = await lead.do("recurrence.create", {
    issue: "WEB-45",
    every: { unit: "month" },
    firstDue: "2026-01-31",
  });
  assert.equal(recurrence.nextDue, "2026-02-28");
  assert.equal((await world.issue("WEB-45")).dueDate, "2026-01-31");
  assert.deepEqual((await world.issue("WEB-45")).recurrence?.every, { unit: "month", count: 1 });
  await lead.rejected(
    "recurrence.create",
    { issue: "WEB-45", every: { unit: "day" } },
    "invalid_input",
  );
  const copies = async () =>
    (
      await lead.read("issue.list", { sort: [{ field: "created", direction: "asc" }] })
    ).items.filter((issue) => issue.title === recurrence.title);
  await goTo("2026-01-31");
  assert.equal((await copies()).length, 1);
  await goTo("2026-02-01");
  await run();
  const [, second] = await copies();
  assert.equal(second?.dueDate, "2026-02-28");
  assert.equal(second?.creator.handle, "lead");
  assert.deepEqual(second?.labels, recurrence.labels);

  await goTo("2026-06-15");
  assert.deepEqual(
    (await copies()).map((issue) => issue.dueDate),
    ["2026-01-31", "2026-02-28", "2026-06-30"],
  );
  const [current] = await lead.read("recurrence.list", { project: "WEB" });
  assert.equal(current?.nextDue, "2026-07-31");

  // 改内容只影响以后的；停止后不再新建。
  await lead.do("recurrence.update", {
    recurrence: recurrence.id,
    version: current?.version ?? 0,
    title: "新标题",
    every: { unit: "week", count: 2 },
  });
  const [changed] = await lead.read("recurrence.list", {});
  assert.deepEqual([changed?.title, changed?.nextDue], ["新标题", "2026-07-14"]);
  await lead.do("recurrence.delete", { recurrence: recurrence.id });
  await goTo("2026-09-01");
  assert.equal((await copies()).length, 3);
  assert.equal((await world.issue("WEB-45")).recurrence, null);
});

test("周期自动排期：补足以后的周期，到期结束并移走未完成的，开工的任务自动放入", async () => {
  const { world, lead, run, goTo } = await start();
  await lead.do("team.create", { key: "FE", name: "前端" });
  const { version } = await lead.read("project.get", { project: "WEB" });
  await lead.do("project.update", { project: "WEB", version, team: "FE" });
  const { team } = await lead.do("team.update", {
    team: "FE",
    cycleSchedule: { weeks: 2, cooldownWeeks: 1, collect: true },
  });
  assert.equal(team.cycleSchedule?.upcoming, 2);
  const cycles = async () =>
    (await lead.read("cycle.list", { team: "FE" })).map((c) => [c.startsOn, c.endsOn, c.state]);
  assert.deepEqual(await cycles(), [
    ["2026-01-12", "2026-01-25", "current"],
    ["2026-02-02", "2026-02-15", "upcoming"],
  ]);
  await goTo("2026-01-12");
  const before = await world.seq();
  await run();
  assert.equal(await world.seq(), before);
  assert.equal((await cycles()).length, 3);

  await world.claim("frontend/a", "WEB-45");
  assert.equal((await world.issue("WEB-45")).cycle?.number, 1);
  await goTo("2026-01-25");
  assert.equal((await cycles())[0]?.[2], "current");
  await goTo("2026-01-26");
  assert.deepEqual(
    (await cycles()).map((c) => c[2]),
    ["closed", "current", "upcoming"],
  );
  assert.equal((await world.issue("WEB-45")).cycle?.number, 2);
  // 停用后不再新建，也不再结束。
  await lead.do("team.update", { team: "FE", cycleSchedule: null });
  await goTo("2026-05-01");
  assert.equal((await cycles()).length, 3);
  // 很久以后再启用：结束过期的，从现在接着排，不补中间的。
  await lead.do("team.update", { team: "FE", cycleSchedule: { weeks: 1, upcoming: 1 } });
  const after = await cycles();
  assert.deepEqual(
    after.map((c) => c[2]),
    ["closed", "closed", "closed", "current", "upcoming"],
  );
  assert.deepEqual(after.at(-2)?.slice(0, 2), ["2026-04-27", "2026-05-03"]);
  await world.checkInvariants();
});

test("到期通知经办人一次，改期后重新通知；自定提醒只送给本人", async () => {
  const { world, lead, run, goTo } = await start();
  const { version } = await world.issue("WEB-45");
  await lead.do("issue.update", { issue: "WEB-45", version, dueDate: "2026-01-12" });
  await lead.do("issue.assign", { issue: "WEB-45", assignee: "frontend" });
  await lead.do("reminder.set", { issues: ["WEB-45"], at: "2026-01-12T03:00:00Z" });
  await lead.rejected(
    "reminder.set",
    { issues: ["WEB-45"], at: "2020-01-01T00:00:00Z" },
    "invalid_input",
  );
  const reasons = async (who: string) =>
    (await world.as(who).read("inbox.list", {})).topics
      .flatMap((topic) => topic.items)
      .map((item) => item.reason)
      .filter((reason) => reason === "due" || reason === "reminder");
  await goTo("2026-01-11");
  assert.deepEqual([await reasons("frontend"), await reasons("lead")], [[], []]);
  await goTo("2026-01-12");
  await run();
  assert.deepEqual([await reasons("frontend"), await reasons("lead")], [["due"], ["reminder"]]);
  assert.deepEqual(await lead.read("reminder.list", {}), []);
  const current = await world.issue("WEB-45");
  await lead.do("issue.update", {
    issue: "WEB-45",
    version: current.version,
    dueDate: "2026-01-13",
  });
  await goTo("2026-01-13");
  assert.equal(await events(world, "issue.due"), 2);
});

test("自动归档：结束满时间且上下级都已结束才归档，默认不开", async () => {
  const { world, lead, goTo } = await start();
  await goTo("2026-06-01");
  assert.equal((await world.issue("WEB-41")).archivedAt, null);
  await lead.do("workspace.update", { archiveMonths: 3 });
  // WEB-41 的上级 WEB-40 没有结束。
  await goTo("2026-06-02");
  assert.equal((await world.issue("WEB-41")).archivedAt, null);
  const progress = await world.progress("WEB");
  const { version } = await world.issue("WEB-41");
  await lead.do("issue.update", { issue: "WEB-41", version, parent: null });
  await goTo("2026-06-03");
  assert.equal((await world.issue("WEB-41")).archivedAt, null);
  await goTo("2026-10-01");
  assert.notEqual((await world.issue("WEB-41")).archivedAt, null);
  // 归档已完成的不降低进度。
  assert.equal(await world.progress("WEB"), progress);
});

test("删除：连同下级，只有人能删，恢复后依赖照旧", async () => {
  const { world, lead } = await start();
  await world.as("codex").rejected("issue.delete", { issues: ["API-7"] }, "human_required");
  assert.equal((await world.issue("WEB-42")).blocked, true);
  await lead.do("issue.delete", { issues: ["API-7"] });
  assert.equal((await world.issue("WEB-42")).blocked, false);
  const list = async (value: "only" | "all" | "deleted") =>
    (await lead.read("issue.list", { filter: { field: "archived", op: "is", value } })).items.map(
      (issue) => issue.identifier,
    );
  assert.deepEqual(await list("deleted"), ["API-7"]);
  assert.deepEqual(await list("only"), []);
  assert.ok(!(await list("all")).includes("API-7"));
  assert.deepEqual(await lead.read("search", { query: "高亮字段" }), []);
  await lead.rejected("issue.cancel", { issue: "API-7", reason: "不做" }, "invalid_phase");
  await lead.do("issue.restore", { issue: "API-7" });
  assert.equal((await world.issue("WEB-42")).blocked, true);

  await lead.rejected("issue.delete", { issues: ["WEB-40"] }, "invalid_phase");
  const { children: under } = await world.issue("WEB-40");
  for (const issue of ["WEB-40", ...under.map((child) => child.id)]) {
    const { claim } = await world.issue(issue);
    if (claim) await lead.do("claim.revoke", { claim: claim.id, reason: "改做别的" });
  }
  const children = under.length;
  assert.ok(children > 0);
  await lead.do("issue.delete", { issues: ["WEB-40"] });
  assert.equal((await list("deleted")).length, children + 1);
  // 单独恢复下级时离开仍已删除的上级。
  await lead.do("issue.restore", { issue: "WEB-41" });
  assert.equal((await world.issue("WEB-41")).parentId, null);
  await lead.do("issue.restore", { issue: "WEB-40" });
  assert.deepEqual(await list("deleted"), []);
  assert.equal((await world.issue("WEB-40")).children.length, children - 1);
  await world.checkInvariants();
});

test("项目归档：须已结束且没有未结束的任务，归档后不能新建任务", async () => {
  const { lead } = await start();
  await lead.rejected("project.archive", { project: "API" }, "not_allowed");
  const { version } = await lead.read("project.get", { project: "API" });
  await lead.do("project.update", { project: "API", version, state: "completed" });
  await lead.rejected("project.archive", { project: "API" }, "invalid_input");
  for (const issue of ["API-7", "API-8"]) await lead.do("issue.cancel", { issue, reason: "不做" });
  await lead.do("project.archive", { project: "API" });
  const keys = async (archived: boolean) =>
    (await lead.read("project.list", { archived })).map((project) => project.key);
  assert.deepEqual([await keys(false), await keys(true)], [["WEB"], ["API"]]);
  await lead.rejected("issue.create", { project: "API", title: "再来一条" }, "not_allowed");
  await lead.do("project.restore", { project: "API" });
  assert.deepEqual(await keys(true), []);
});

/** 开启自动清理，并把 API 项目结束归档。从 2026-01-11 起。 */
async function archived() {
  const started = await start();
  const { lead, goTo } = started;
  await goTo("2026-01-11");
  await lead.do("workspace.update", { cleanup: true });
  for (const issue of ["API-7", "API-8"]) await lead.do("issue.cancel", { issue, reason: "不做" });
  const { version } = await lead.read("project.get", { project: "API" });
  await lead.do("project.update", { project: "API", version, state: "completed" });
  const archive = async () => {
    for (const issue of ["API-7", "API-8"]) await lead.do("issue.archive", { issue });
    await lead.do("project.archive", { project: "API" });
  };
  const keys = async (where: { archived?: boolean; deleted?: boolean }) =>
    (await lead.read("project.list", where)).map((project) => project.key);
  return { ...started, archive, keys };
}
/** 让 WEB-42 不再依赖 API-7。 */
async function detach(world: World) {
  const { version } = await world.issue("WEB-42");
  await world.as("lead").do("issue.update", {
    issue: "WEB-42",
    version,
    description: "不再引用",
    dependencies: { mode: "all", conditions: [] },
  });
}

test("自动清理：默认关闭，只有人能开；仍被未完成任务依赖的不清", async () => {
  const { world, lead, goTo, archive, keys } = await archived();
  await world.as("codex").rejected("workspace.update", { cleanup: false }, "human_required");
  await lead.do("workspace.update", { cleanup: false });
  await archive();
  await goTo("2026-06-01");
  assert.deepEqual(await keys({ deleted: true }), []);
  await lead.do("workspace.update", { cleanup: true });
  // WEB-42 依赖 API-7。
  await goTo("2026-06-02");
  assert.deepEqual(await keys({ deleted: true }), []);
  await detach(world);
  await goTo("2026-06-03");
  assert.deepEqual(await keys({ deleted: true }), ["API"]);
  assert.deepEqual(await keys({ archived: true }), []);
});

test("自动清理：归档满 3 个月删除，可整体恢复，30 天后彻底清除", async () => {
  const { world, lead, goTo, archive, keys } = await archived();
  await detach(world);
  const { file } = await lead.do("file.create", {
    name: "a.txt",
    type: "text/plain",
    data: Buffer.from("仅此处引用").toString("base64"),
  });
  const { file: shared } = await lead.do("file.create", {
    name: "b.txt",
    type: "text/plain",
    data: Buffer.from("别处也引用").toString("base64"),
  });
  const { comment } = await lead.do("comment.create", {
    issue: "API-7",
    body: `见 [a](${file.url}) 和 [b](${shared.url})`,
  });
  await lead.do("comment.create", { issue: "API-7", parent: comment.id, body: "@frontend 看看" });
  await lead.do("comment.create", { issue: "WEB-45", body: `[b](${shared.url})` });
  const { discussion } = await lead.do("discussion.create", {
    project: "API",
    title: "接口取舍",
    body: "@frontend 见 API-7",
  });
  await lead.do("discussion.reply", { discussion: discussion.id, body: "同意" });
  const { document } = await lead.do("document.create", {
    project: "API",
    title: "接口说明",
    body: "API-8",
  });
  const scoped = { visibility: "shared" as const, filter: { all: [] } };
  const { view: only } = await lead.do("view.create", {
    ...scoped,
    name: "只看 API",
    projects: ["API"],
  });
  const { view: both } = await lead.do("view.create", {
    ...scoped,
    name: "两个项目",
    projects: ["API", "WEB"],
  });
  await lead.do("favorite.set", { kind: "project", id: "API", favorite: true });
  // 移走的任务留在别的项目。
  const { issue: moved } = await lead.do("issue.create", { project: "API", title: "移走" });
  await lead.do("issue.move", { issue: moved.id, project: "WEB" });
  await archive();

  await goTo("2026-04-10");
  assert.deepEqual(await keys({ archived: true }), ["API"]);
  await goTo("2026-04-12");
  // 还有未归档的文档。
  assert.deepEqual(await keys({ deleted: true }), []);
  await lead.do("document.archive", { document: document.id });
  // 归档文档也是动静，重新计时。
  await goTo("2026-04-13");
  assert.deepEqual(await keys({ deleted: true }), []);
  await goTo("2026-07-13");
  assert.deepEqual(await keys({ deleted: true }), ["API"]);
  assert.notEqual((await world.issue("API-7")).deletedAt, null);
  assert.deepEqual(await lead.read("search", { query: "接口取舍" }), []);
  await lead.rejected("issue.restore", { issue: "API-7" }, "not_allowed");
  await lead.rejected("document.restore", { document: document.id }, "not_allowed");

  // 恢复后回到项目目录，不会马上又被清理。
  await lead.do("project.restore", { project: "API" });
  assert.deepEqual(await keys({}), ["API", "WEB"]);
  const back = await world.issue("API-7");
  assert.deepEqual([back.deletedAt, back.archivedAt !== null], [null, true]);
  await goTo("2026-07-14");
  assert.deepEqual(await keys({}), ["API", "WEB"]);
  await lead.do("project.archive", { project: "API" });

  await goTo("2026-10-15");
  assert.deepEqual(await keys({ deleted: true }), ["API"]);
  await goTo("2026-11-13");
  assert.equal((await lead.read("project.get", { project: "API" })).key, "API");
  await goTo("2026-11-15");
  await assert.rejects(lead.read("project.get", { project: "API" }), { code: "not_found" });
  await assert.rejects(world.issue("API-7"), { code: "not_found" });
  await assert.rejects(lead.read("file.get", { file: file.id }), { code: "not_found" });
  assert.equal((await lead.read("file.get", { file: shared.id })).file.id, shared.id);
  assert.equal((await world.issue(moved.id)).projectKey, "WEB");
  await assert.rejects(lead.read("view.get", { view: only.id }), { code: "not_found" });
  assert.equal((await lead.read("view.get", { view: both.id })).projects.length, 1);
  const purged = await world.db
    .selectFrom("event")
    .select(["type", "payload"])
    .where("type", "like", "%.purged")
    .execute();
  assert.deepEqual(
    purged.map((event) => [event.type, JSON.parse(event.payload)]),
    [["project.purged", { key: "API", name: "接口建设" }]],
  );
  // 各处都还能读，没有留下指向它的引用。
  for (const member of ["lead", "frontend"]) await world.as(member).read("inbox.list", {});
  await lead.read("issue.history", { issue: moved.id });
  await lead.read("issue.list", {});
  await lead.read("favorite.list", {});
  await world.checkInvariants();
  const { rows } = await sql`pragma foreign_key_check`.execute(world.db);
  assert.deepEqual(rows, []);
});

test("自动清理：手动删除的任务从开启时起算 30 天，下级和别处的关联一并解除", async () => {
  const { world, lead, run, goTo } = await start();
  const { issue: gone } = await lead.do("issue.create", { project: "WEB", title: "多余的" });
  const { issue: child } = await lead.do("issue.create", {
    project: "WEB",
    title: "它的下级",
    parent: gone.id,
  });
  const { issue: found } = await lead.do("issue.create", {
    project: "WEB",
    title: "由它发现",
    discoveredFrom: gone.id,
  });
  await lead.do("issue.delete", { issues: [gone.id] });
  await goTo("2026-03-01");
  await lead.do("workspace.update", { cleanup: true });
  await goTo("2026-03-30");
  await world.issue(gone.id);
  // 开启已满 30 天，但「由它发现」还没有结束。
  await goTo("2026-04-02");
  await world.issue(gone.id);
  await world.issue(child.id);
  await lead.do("issue.cancel", { issue: found.id, reason: "不做" });
  const before = await world.seq();
  await run();
  await assert.rejects(world.issue(gone.id), { code: "not_found" });
  await assert.rejects(world.issue(child.id), { code: "not_found" });
  assert.equal((await world.issue(found.id)).id, found.id);
  // 位置只增不减，按位置增量读取的不会漏。
  assert.equal(await world.seq(), before + 2);
  const { rows } = await sql`pragma foreign_key_check`.execute(world.db);
  assert.deepEqual(rows, []);
});

test("自动清理：只被图谱节点引用的附件留下，被清除的正文不再算作提到节点", async () => {
  const { world, lead, goTo } = await start();
  const { file } = await lead.do("file.create", {
    name: "a.txt",
    type: "text/plain",
    data: Buffer.from("图纸").toString("base64"),
  });
  await lead.do("graph.create", { name: "供应链", types: [{ name: "零件" }] });
  await lead.do("graph.apply", {
    graph: "供应链",
    nodes: [{ key: "P1", type: "零件", name: "屏幕", body: `[图纸](${file.url})` }],
  });
  const node = await lead.read("graph.node", { graph: "供应链", node: "P1" });
  const { issue } = await lead.do("issue.create", {
    project: "WEB",
    title: "换供应商",
    description: `[屏幕](/node/${node.id})，[图纸](${file.url})`,
  });
  const references = () => world.db.selectFrom("node_reference").selectAll().execute();
  assert.equal((await references()).length, 1);
  await lead.do("workspace.update", { cleanup: true });
  await lead.do("issue.delete", { issues: [issue.id] });
  await goTo("2026-03-01");
  await assert.rejects(world.issue(issue.id), { code: "not_found" });
  assert.deepEqual(await references(), []);
  assert.equal((await lead.read("file.get", { file: file.id })).file.id, file.id);
});

test("自动清理：存放反馈的项目清除后，反馈一并清除，去处空出来", async () => {
  const { world, lead, goTo, archive } = await archived();
  await detach(world);
  await lead.do("workspace.update", { feedbackProject: "API" });
  const { issue } = await world
    .as("codex")
    .do("feedback.submit", { problem: "筛选难写", suggestion: "给例子" });
  await lead.do("issue.cancel", { issue: issue.id, reason: "不做" });
  await lead.do("issue.archive", { issue: issue.id });
  await archive();
  await goTo("2026-06-01");
  await goTo("2026-07-15");
  assert.deepEqual(await world.db.selectFrom("feedback").selectAll().execute(), []);
  assert.equal((await lead.read("workspace.get", {})).feedbackProject, null);
});
