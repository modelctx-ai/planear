import assert from "node:assert/strict";
import { test } from "node:test";
import { World } from "./world.ts";

test("预估：只收固定点数，可筛选、排序、分组求和，并随定时任务带到下一条", async () => {
  const world = await World.sample();
  const lead = world.as("lead");
  const create = async (title: string, estimate?: number) =>
    (await lead.do("issue.create", { project: "WEB", title, estimate })).issue;
  const small = await create("小任务", 1);
  const large = await create("大任务", 8);
  const none = await create("没估");
  assert.deepEqual([small.estimate, none.estimate], [1, null]);
  await lead.rejected("issue.create", { project: "WEB", title: "x", estimate: 4 }, "invalid_input");

  const list = async (filter: object, sort: object[] = []) =>
    (
      await lead.read("issue.list", {
        filter: {
          all: [
            { field: "issue", op: "in", values: [small.id, large.id, none.id] },
            ...(Object.keys(filter).length ? [filter] : []),
          ],
        },
        sort,
      } as never)
    ).items.map((issue) => issue.title);
  assert.deepEqual(await list({ field: "estimate", op: "in", values: [8] }), ["大任务"]);
  assert.deepEqual((await list({ field: "estimate", op: "not_in", values: [8] })).toSorted(), [
    "小任务",
    "没估",
  ]);
  assert.deepEqual(await list({ field: "estimate", op: "empty" }), ["没估"]);
  assert.deepEqual(await list({}, [{ field: "estimate", direction: "desc" }]), [
    "大任务",
    "小任务",
    "没估",
  ]);

  await lead.do("issue.update_many", { issues: [none.id, small.id], estimate: 3 });
  const totals = async () => {
    const { groups } = await lead.read("issue.groups", {
      filter: { field: "issue", op: "in", values: [small.id, large.id, none.id] },
      groupBy: { field: "project" },
    });
    return groups.map((group) => [group.count, group.points]);
  };
  assert.deepEqual(await totals(), [[3, 0]], "没有团队使用预估时不计");
  const { recurrence } = await lead.do("recurrence.create", {
    issue: large.id,
    every: { unit: "week" },
  });
  assert.equal(recurrence.estimate, 8);

  const { team } = await lead.do("team.create", { key: "PT", name: "点数" });
  assert.equal(team.estimates, false);
  const updated = await lead.do("team.update", { team: "PT", estimates: true });
  assert.equal(updated.team.estimates, true);
  const { version } = await lead.read("project.get", { project: "WEB" });
  await lead.do("project.update", { project: "WEB", version, team: "PT" });
  assert.deepEqual(await totals(), [[3, 14]]);
});

test("图标与颜色：可设可清空，随团队引用带出", async () => {
  const lead = (await World.sample()).as("lead");
  await lead.do("team.create", { key: "PT", name: "点数", icon: "rocket", color: "teal" });
  const web = await lead.read("project.get", { project: "WEB" });
  const { project } = await lead.do("project.update", {
    project: "WEB",
    version: web.version,
    icon: "globe",
    color: "blue",
    team: "PT",
  });
  assert.deepEqual(
    [project.icon, project.color, project.team?.icon, project.team?.color],
    ["globe", "blue", "rocket", "teal"],
  );
  const cleared = await lead.do("project.update", {
    project: "WEB",
    version: project.version,
    icon: null,
  });
  assert.deepEqual([cleared.project.icon, cleared.project.color], [null, "blue"]);
  const { view } = await lead.do("view.create", { name: "前端", icon: "star" });
  assert.equal((await lead.do("view.copy", { view: view.id, name: "副本" })).view.icon, "star");
});

test("收藏：各类对象都能收藏，次序只属于自己，归档的不列出", async () => {
  const world = await World.sample();
  const lead = world.as("lead");
  const { view } = await lead.do("view.create", { name: "前端" });
  const { document } = await lead.do("document.create", { project: "WEB", title: "说明" });
  const { issue } = await lead.do("issue.create", { project: "WEB", title: "看板" });
  await lead.do("team.create", { key: "PT", name: "点数" });
  const { cycle } = await lead.do("cycle.create", {
    team: "PT",
    startsOn: "2026-01-05",
    endsOn: "2026-01-18",
  });
  const targets = [
    { kind: "view", id: view.id },
    { kind: "document", id: document.id },
    { kind: "issue", id: issue.identifier },
    { kind: "project", id: "WEB" },
    { kind: "team", id: "PT" },
    { kind: "cycle", id: cycle.id },
  ] as const;
  for (const target of targets) await lead.do("favorite.set", { ...target, favorite: true });
  await lead.do("favorite.set", { ...targets[0], favorite: true });

  const list = async () =>
    (await lead.read("favorite.list", {})).map((favorite) => favorite.key ?? favorite.name);
  assert.deepEqual(await list(), ["前端", "说明", issue.identifier, "WEB", "PT", "PT/1"]);
  assert.deepEqual(await world.as("codex/a").read("favorite.list", {}), []);

  await lead.do("favorite.move", { ...targets[5], before: targets[1] });
  assert.deepEqual(await list(), ["前端", "PT/1", "说明", issue.identifier, "WEB", "PT"]);
  await lead.do("favorite.move", { ...targets[0], before: null });
  assert.deepEqual(await list(), ["PT/1", "说明", issue.identifier, "WEB", "PT", "前端"]);
  await lead.rejected("favorite.move", { kind: "project", id: "API", before: null }, "not_found");

  await lead.do("issue.archive", { issue: issue.id });
  await lead.do("cycle.delete", { team: "PT", cycle: cycle.id });
  await lead.do("favorite.set", { kind: "project", id: "WEB", favorite: false });
  assert.deepEqual(await list(), ["说明", "PT", "前端"]);
  await lead.do("issue.restore", { issue: issue.id });
  assert.deepEqual(await list(), ["说明", issue.identifier, "PT", "前端"]);
});

test("描述的历史版本从修改记录中取，写明是谁改的", async () => {
  const world = await World.sample();
  const edit = async (who: string, description: string) => {
    const { version } = await world.issue("WEB-45");
    await world.as(who).do("issue.update", { issue: "WEB-45", version, description });
  };
  assert.deepEqual(await world.as("lead").read("text.revisions", { id: "WEB-45" }), []);
  await edit("lead", "第一版");
  await edit("frontend", "第二版");
  const revisions = await world.as("lead").read("text.revisions", { id: "WEB-45" });
  assert.deepEqual(
    revisions.map(({ body, by }) => [body, by?.member.handle]),
    [
      ["第一版", "frontend"],
      ["", "lead"],
    ],
  );
});
