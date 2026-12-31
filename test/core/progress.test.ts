import assert from "node:assert/strict";
import { test } from "node:test";
import { World } from "./world.ts";

const DAY = 86_400_000;
const brief = (days: { day: string; total: number; started: number; done: number }[]) =>
  days.map(({ day, total, started, done }) => `${day.slice(5)} ${done}/${started}/${total}`);

test("项目进度图：按天还原总量、已开始、已完成，取消、删除、拆分和移走都算当天", async () => {
  const world = await World.sample();
  const lead = world.as("lead");
  const chart = async (project = "WEB") => lead.read("progress.chart", { project });
  const first = await chart();
  const { completion } = await lead.read("project.get", { project: "WEB" });
  assert.deepEqual(
    [first.unit, first.days.at(-1)?.done, first.days.at(-1)?.total],
    ["issues", completion.done, completion.total],
    "最后一天与完成率一致",
  );
  const before = brief(first.days);

  world.clock += DAY;
  const { issue } = await lead.do("issue.create", { project: "WEB", title: "新任务" });
  world.clock += DAY;
  await lead.do("issue.create", { project: "WEB", title: "子任务一", parent: issue.identifier });
  await lead.do("issue.create", { project: "WEB", title: "子任务二", parent: issue.identifier });
  world.clock += DAY;
  await lead.do("issue.delete", { issues: ["WEB-45"] });
  await lead.do("issue.move", { issue: issue.identifier, project: "API" });
  const total = (list: string[]) => list.map((line) => Number(line.split("/").at(-1)));
  const { days } = await chart();
  assert.deepEqual(brief(days).slice(0, before.length), before, "过去的数目不变");
  assert.deepEqual(total(brief(days)), [4, 5, 6, 3]);
  const api = await chart("API");
  assert.equal(api.days.at(-1)?.total, 4);
  assert.equal(api.days.at(0)?.total, 2, "移来之前不算");
  const sums = api.assignees.reduce((sum, { completion: c }) => sum + c.total, 0);
  assert.equal(sums, 4);
});

test("周期进度图：结束后停在移走之前；点数随团队，也可指定", async () => {
  const world = await World.sample();
  const lead = world.as("lead");
  await lead.do("team.create", { key: "FE", name: "前端" });
  await lead.do("team.update", { team: "FE", estimates: true });
  const { version } = await lead.read("project.get", { project: "WEB" });
  await lead.do("project.update", { project: "WEB", version, team: "FE" });
  const { cycle } = await lead.do("cycle.create", { team: "FE" });
  const next = (await lead.do("cycle.create", { team: "FE" })).cycle;
  const upcoming = await lead.read("progress.chart", { cycle: next.id });
  assert.deepEqual([upcoming.days, upcoming.endsOn], [[], next.endsOn]);
  await lead.do("issue.update_many", { issues: ["WEB-41", "WEB-45"], cycle: cycle.id });
  await lead.do("issue.update_many", { issues: ["WEB-45"], estimate: 5 });
  world.clock += DAY;
  await lead.do("cycle.close", { cycle: cycle.id });
  const chart = await lead.read("progress.chart", { cycle: cycle.id });
  assert.deepEqual([chart.unit, brief(chart.days)], ["points", ["01-10 0/0/5", "01-11 0/0/5"]]);
  const counted = await lead.read("progress.chart", { cycle: cycle.id, unit: "issues" });
  assert.deepEqual(brief(counted.days), ["01-10 1/1/2", "01-11 1/1/2"]);
  await assert.rejects(lead.read("progress.chart", {}));
});
