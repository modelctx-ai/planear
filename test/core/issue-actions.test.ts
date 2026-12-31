import assert from "node:assert/strict";
import { test } from "node:test";
import { projectViews, withEvents } from "../../src/events/index.ts";
import { World } from "./world.ts";

const labelId = async (w: World, name: string) => {
  const label = (await w.as("lead").read("label.list", {})).find((l) => l.name === name);
  assert.ok(label);
  return label.id;
};

test("批量修改：全部成功，或指出哪条被拒绝且全部不改", async () => {
  const w = await World.sample();
  const lead = w.as("lead");
  const search = await labelId(w, "搜索");
  const { issues } = await w.step(
    () =>
      lead.do("issue.update_many", {
        issues: ["WEB-42", "API-8", "WEB-42"],
        priority: "low",
        assignee: "@backend",
        addLabels: [search],
        dueDate: "2026-02-01",
      }),
    ["issue.updated", "issue.assigned", "issue.updated", "issue.assigned"],
  );
  assert.deepEqual(
    issues.map((i) => [i.identifier, i.priority, i.assignee?.handle, i.dueDate]),
    [
      ["WEB-42", "low", "backend", "2026-02-01"],
      ["API-8", "low", "backend", "2026-02-01"],
    ],
  );
  // 已结束的任务不能改经办人，前面已改的一并退回。
  await lead.rejected(
    "issue.update_many",
    { issues: ["WEB-45", "WEB-41"], priority: "high", assignee: "me" },
    "invalid_phase",
  );
  // 里程碑只在自己的项目内存在。
  await lead.do("milestone.create", { project: "WEB", name: "上线" });
  const input = { issues: ["WEB-45", "API-8"], milestone: "上线" };
  await lead.rejected("issue.update_many", input, "not_found");
  await lead.rejected("issue.update_many", { issues: ["WEB-45"] }, "invalid_input");
});

test("批量改派结束他人的领取", async () => {
  const w = await World.sample();
  const claim = await w.claim("codex/a", "WEB-45");
  await w.step(
    () => w.as("lead").do("issue.update_many", { issues: ["WEB-45"], assignee: "@design" }),
    ["issue.assigned", "claim.ended reassigned", "+WEB-45"],
  );
  await w.as("codex/a").rejected("progress.report", { claim, text: "继续" }, "claim_lost");
});

test("标为重复：取消并指向保留的那条，不形成一串，重新打开后清除", async () => {
  const w = await World.sample();
  const lead = w.as("lead");
  await lead.rejected(
    "issue.mark_duplicate",
    { issue: "WEB-45", duplicateOf: "WEB-45" },
    "invalid_input",
  );
  await lead.rejected(
    "issue.mark_duplicate",
    { issue: "WEB-41", duplicateOf: "WEB-45" },
    "invalid_phase",
  );
  // API-7 待验收，被 WEB-42 依赖。
  await w.step(
    () => lead.do("issue.mark_duplicate", { issue: "API-7", duplicateOf: "API-8" }),
    ["delivery.withdrawn", "issue.updated", "issue.dependencies_changed 42"],
  );
  const facts = await lead.rejected(
    "issue.mark_duplicate",
    { issue: "WEB-45", duplicateOf: "API-7" },
    "invalid_input",
  );
  assert.deepEqual(facts.candidates, ["API-8"]);

  await lead.do("issue.mark_duplicate", { issue: "API-8", duplicateOf: "WEB-45" });
  assert.equal((await w.issue("API-7")).duplicateOf?.identifier, "WEB-45");
  assert.deepEqual(
    (await w.issue("WEB-45")).duplicates.map((i) => i.identifier),
    ["API-7", "API-8"],
  );
  await lead.do("issue.reopen", { issue: "API-7", reason: "并不重复" });
  assert.equal((await w.issue("API-7")).duplicateOf, null);
  // 已取消的补标原因，不再重复取消。
  await w.step(
    () => lead.do("issue.mark_duplicate", { issue: "WEB-44", duplicateOf: "WEB-45" }),
    ["issue.updated"],
  );
});

test("移到其他项目：子任务随行，旧编号有效，移回恢复原编号", async () => {
  const w = await World.sample();
  const lead = w.as("lead");
  await lead.do("milestone.create", { project: "WEB", name: "上线" });
  const { version } = await w.issue("WEB-40");
  await lead.do("issue.update", { issue: "WEB-40", version, milestone: "上线" });
  await lead.do("comment.create", { issue: "WEB-45", body: "先看 WEB-42" });

  const { issue } = await w.step(
    () => lead.do("issue.move", { issue: "WEB-40", project: "API" }),
    ["issue.updated", "issue.updated", "issue.updated"],
  );
  assert.equal(issue.identifier, "API-9");
  assert.equal(issue.milestone, null);
  assert.equal(issue.phase, "in_progress");
  const child = await w.issue("web-42");
  assert.deepEqual([child.identifier, child.parent?.identifier], ["API-11", "API-9"]);
  assert.equal(child.status.phase, "todo");

  // 旧编号在正文、筛选和搜索中仍指向它。
  await lead.do("comment.create", { issue: "WEB-45", body: "见 WEB-42" });
  const references = await lead.read("issue.references", { issue: "API-11" });
  assert.equal(references.length, 2);
  for (const filter of [
    { field: "parent", op: "in", values: ["WEB-40"] },
    { field: "parent", op: "in", values: ["API-9"] },
  ] as const) {
    assert.equal((await lead.read("issue.list", { filter })).total, 2);
  }
  const named = await lead.read("issue.list", {
    filter: { field: "issue", op: "in", values: ["WEB-42", "WEB-45"] },
  });
  assert.deepEqual(named.items.map((i) => i.identifier).toSorted(), ["API-11", "WEB-45"]);
  const found = await lead.read("issue.list", {
    filter: { field: "text", op: "matches", value: "WEB-42" },
  });
  assert.deepEqual(
    found.items.map((i) => i.identifier),
    ["API-11"],
  );
  // 新任务不占用旧编号。
  const { issue: next } = await lead.do("issue.create", { project: "WEB", title: "新任务" });
  assert.equal(next.identifier, "WEB-46");

  await lead.do("issue.move", { issue: "API-9", project: "WEB" });
  assert.equal((await w.issue("API-9")).identifier, "WEB-40");
  assert.equal((await w.issue("API-11")).identifier, "WEB-42");
  await w.step(() => lead.do("issue.move", { issue: "WEB-40", project: "WEB" }), []);
  // 单独移走子任务会离开父任务。
  await lead.do("issue.move", { issue: "WEB-42", project: "API" });
  assert.equal((await w.issue("WEB-42")).parent, null);
});

test("移到验收更宽松的项目：沿用原来的验收方式", async () => {
  const w = await World.sample();
  const lead = w.as("lead");
  const { version } = await lead.read("project.get", { project: "API" });
  await lead.do("project.update", { project: "API", version, reviewMode: "none" });
  await w.as("codex/a").do("issue.move", { issue: "WEB-45", project: "API" });
  assert.deepEqual((await w.issue("WEB-45")).reviewMode, { override: "peer", effective: "peer" });
});

test("移到其他团队的项目：离开原团队的周期，视图随之进出", async () => {
  const w = await World.sample(projectViews);
  const lead = w.as("lead");
  const events = withEvents(w.db, w.service);
  const actor = { memberId: "lead", session: { key: "web" } };
  await lead.do("team.create", { key: "FE", name: "前端" });
  const { version } = await lead.read("project.get", { project: "WEB" });
  await lead.do("project.update", { project: "WEB", version, team: "FE" });
  await lead.do("cycle.create", { team: "FE", startsOn: "2026-01-05", endsOn: "2026-01-18" });
  await lead.do("issue.update_many", { issues: ["WEB-45"], cycle: "current" });
  const { view } = await lead.do("view.create", {
    name: "网页",
    projects: ["WEB"],
    filter: { all: [] },
  });
  const { cursor } = (await events.query(actor, "view.snapshot", { view: view.id })).data;
  const { issue } = await lead.do("issue.move", { issue: "WEB-45", project: "API" });
  assert.equal(issue.cycle, null);
  const changes = await events.query(actor, "view.changes", { view: view.id, cursor });
  assert.deepEqual(
    changes.data.events.map((e) => [e.type, e.payload.identifier]),
    [["view.left", "API-9"]],
  );
  await w.checkInvariants();
});

test("手动排序：新任务在最后，claim_next 在同一优先级内按它领取", async () => {
  const w = await World.empty();
  const lead = w.as("lead");
  await lead.do("project.create", { key: "WEB", name: "网页" });
  for (const title of ["一", "二", "三"]) await lead.do("issue.create", { project: "WEB", title });
  const order = async () =>
    (await lead.read("issue.list", { sort: [{ field: "manual", direction: "asc" }] })).items
      .map((i) => i.title)
      .join("");
  assert.equal(await order(), "一二三");
  const before = await w.issue("WEB-3");
  await w.step(
    () => lead.do("issue.reorder", { issue: "WEB-3", before: "WEB-1" }),
    ["issue.reordered"],
  );
  assert.equal(await order(), "三一二");
  assert.deepEqual(
    [before.version, before.updatedAt],
    [(await w.issue("WEB-3")).version, (await w.issue("WEB-3")).updatedAt],
  );
  await lead.do("issue.reorder", { issue: "WEB-3", after: "WEB-2" });
  assert.equal(await order(), "一二三");
  await lead.rejected("issue.reorder", { issue: "WEB-3", after: "WEB-3" }, "invalid_input");
  await lead.rejected("issue.reorder", { issue: "WEB-3" }, "invalid_input");
  // 反复插到同一处，直到浮点数不够用，次序仍正确。
  for (let i = 0; i < 60; i += 1) {
    await lead.do("issue.reorder", { issue: i % 2 ? "WEB-3" : "WEB-2", after: "WEB-1" });
  }
  assert.equal(await order(), "一三二");

  const claimed = await w.as("codex/a").do("issue.claim_next", {});
  assert.equal(claimed?.issue.title, "一");
  assert.equal((await w.as("codex/a").do("issue.claim_next", {}))?.issue.title, "三");
});

test("模板：预填属性，填写的优先，标签合并，停用的略过", async () => {
  const w = await World.sample();
  const lead = w.as("lead");
  const [bug, front, feature] = await Promise.all(
    ["缺陷", "前端", "功能"].map((n) => labelId(w, n)),
  );
  assert.ok(bug && front && feature);
  const { template } = await w.step(
    () =>
      lead.do("template.create", {
        name: "缺陷",
        project: "WEB",
        description: "复现步骤",
        acceptance: "补上测试",
        priority: "high",
        labels: [bug],
        assignee: "@frontend",
      }),
    ["settings.updated"],
  );
  await lead.rejected("template.create", { name: "缺陷", project: "WEB" }, "invalid_input");
  await lead.do("template.create", { name: "缺陷" });
  const available = async (project: string) =>
    (await lead.read("template.list", { project })).length;
  assert.deepEqual([await available("WEB"), await available("API")], [2, 1]);

  const input = { project: "WEB", title: "按钮失灵", template: template.id };
  const { issue } = await w
    .as("codex/a")
    .do("issue.create", { ...input, priority: "urgent", labels: [front] });
  const detail = await w.issue(issue.identifier);
  assert.deepEqual(
    [detail.description, detail.acceptance, detail.priority, detail.assignee?.handle],
    ["复现步骤", "补上测试", "urgent", "frontend"],
  );
  assert.deepEqual(detail.labels.map((l) => l.name).toSorted(), ["前端", "缺陷"]);
  // 同一单选组以填写的为准。
  const other = await lead.do("issue.create", { ...input, labels: [feature], description: "" });
  assert.deepEqual(
    other.issue.labels.map((l) => l.name),
    ["功能"],
  );
  assert.equal((await w.issue(other.issue.id)).description, "");
  await lead.rejected("issue.create", { ...input, project: "API" }, "invalid_input");

  await lead.do("label.update", { label: bug, disabled: true });
  await lead.do("member.update", { member: "@frontend", disabled: true });
  const plain = await lead.do("issue.create", input);
  assert.deepEqual([plain.issue.labels, plain.issue.assignee], [[], null]);

  const { template: renamed } = await lead.do("template.update", {
    template: template.id,
    version: 1,
    name: "线上缺陷",
    labels: [front],
  });
  assert.deepEqual([renamed.version, renamed.labels.map((l) => l.name)], [2, ["前端"]]);
  await lead.rejected(
    "template.update",
    { template: template.id, version: 1, name: "旧" },
    "version_conflict",
  );
  await lead.do("template.delete", { template: template.id });
  await lead.rejected("issue.create", input, "not_found");
});

test("链接：按网址去重，增减写入历史", async () => {
  const w = await World.sample();
  const lead = w.as("lead");
  const link = (title: string, url = "https://example.com/1") => ({ title, url });
  const { issue } = await lead.do("issue.create", {
    project: "WEB",
    title: "带链接",
    links: [link("设计稿"), link("设计稿二版")],
  });
  assert.deepEqual((await w.issue(issue.id)).links, [link("设计稿二版")]);
  const change = { issue: issue.id, version: 1 };
  await w.step(() => lead.do("issue.update", { ...change, addLinks: [link("设计稿二版")] }), []);
  await lead.do("issue.update", {
    ...change,
    addLinks: [link("PR", "https://example.com/2")],
    removeLinks: ["https://example.com/1"],
  });
  assert.deepEqual((await w.issue(issue.id)).links, [link("PR", "https://example.com/2")]);
  const unsafe = { ...change, version: 2, addLinks: [link("坏", "javascript:alert(1)")] };
  await lead.rejected("issue.update", unsafe, "invalid_input");
});
