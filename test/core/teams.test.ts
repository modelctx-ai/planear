import assert from "node:assert/strict";
import { test } from "node:test";
import { projectViews, withEvents } from "../../src/events/index.ts";
import { World } from "./world.ts";

/** WEB 属于前端团队，当前周期 1 月 5 日至 18 日，另有下一个周期。 */
async function withTeam() {
  const world = await World.sample(projectViews);
  const lead = world.as("lead");
  await lead.do("team.create", { key: "FE", name: "前端", members: ["me", "@frontend"] });
  const { version } = await lead.read("project.get", { project: "WEB" });
  await lead.do("project.update", { project: "WEB", version, team: "FE" });
  const { cycle } = await lead.do("cycle.create", {
    team: "FE",
    startsOn: "2026-01-05",
    endsOn: "2026-01-18",
  });
  return { world, lead, cycle };
}

const put = async (
  world: World,
  issue: string,
  change: { cycle?: string | null; milestone?: string },
) => {
  const { version } = await world.issue(issue);
  return world.as("lead").do("issue.update", { issue, version, ...change });
};

test("待整理的任务放入周期后成为待办，指定了状态的以指定的为准", async () => {
  const { lead, world } = await withTeam();
  const backlog = async (title: string) =>
    (await lead.do("issue.create", { project: "WEB", title, status: "待整理" })).issue;
  const planned = await backlog("放入周期");
  await put(world, planned.identifier, { cycle: "current" });
  assert.equal((await world.issue(planned.identifier)).phase, "todo");
  const kept = await backlog("仍待整理");
  await lead.do("issue.update", {
    issue: kept.identifier,
    version: kept.version,
    cycle: "current",
    status: "待整理",
  });
  assert.equal((await world.issue(kept.identifier)).phase, "backlog");
});

test("周期：默认日期、当前周期与日期约束", async () => {
  const { lead, cycle, world } = await withTeam();
  assert.equal(cycle.state, "current");
  const { cycle: next } = await lead.do("cycle.create", { team: "FE" });
  assert.deepEqual(
    [next.number, next.startsOn, next.endsOn, next.state],
    [2, "2026-01-19", "2026-02-01", "upcoming"],
  );
  await lead.rejected("cycle.create", { team: "FE", startsOn: "2026-01-30" }, "invalid_input");
  await lead.rejected("cycle.close", { team: "FE", cycle: "2" }, "invalid_input");
  // 项目不属于团队时没有周期可放。
  const { version } = await world.issue("API-8");
  await lead.rejected(
    "issue.update",
    { issue: "API-8", version, cycle: "current" },
    "invalid_input",
  );
});

test("结束周期：未完成的移到下一个，结束时的数目保留，已完成的重新打开后移出", async () => {
  const { world, lead } = await withTeam();
  await put(world, "WEB-41", { cycle: "current" });
  await put(world, "WEB-45", { cycle: "1" });
  await lead.rejected("cycle.close", { team: "FE", cycle: "current" }, "invalid_input");
  await lead.do("cycle.create", { team: "FE" });
  const { cycle, moved } = await lead.do("cycle.close", { team: "FE", cycle: "current" });
  assert.equal(moved, 1);
  assert.deepEqual(
    [cycle.state, cycle.endsOn, cycle.completion],
    ["closed", "2026-01-10", { done: 1, total: 2 }],
  );
  assert.equal((await world.issue("WEB-45")).cycle?.number, 2);
  assert.equal((await world.issue("WEB-41")).cycle?.number, 1);
  await lead.rejected(
    "issue.update",
    { issue: "WEB-45", version: (await world.issue("WEB-45")).version, cycle: "1" },
    "invalid_input",
  );
  await lead.do("issue.reopen", { issue: "WEB-41", reason: "样式要改" });
  assert.equal((await world.issue("WEB-41")).cycle, null);
  await world.checkInvariants();
  const [team] = await lead.read("team.list", {});
  assert.equal(team?.currentCycle?.number, 2);
});

test("项目换团队：任务离开原团队未结束的周期", async () => {
  const { world, lead } = await withTeam();
  await put(world, "WEB-45", { cycle: "current" });
  await lead.rejected("team.delete", { team: "FE" }, "invalid_input");
  await lead.do("team.create", { key: "BE", name: "后端" });
  const { version } = await lead.read("project.get", { project: "WEB" });
  await lead.do("project.update", { project: "WEB", version, team: "BE" });
  assert.equal((await world.issue("WEB-45")).cycle, null);
  await world.checkInvariants();
});

test("订阅当前周期：结束周期、项目换团队和改标签都产生进出", async () => {
  const { world, lead } = await withTeam();
  const service = withEvents(world.db, world.service);
  const actor = { memberId: "lead", session: { key: "web" } };
  const { cycle: next } = await lead.do("cycle.create", { team: "FE" });
  await put(world, "WEB-45", { cycle: next.id });
  const watch = async (filter: object) => {
    const { view } = await lead.do("view.create", { name: "订阅", filter: filter as never });
    const { cursor } = (await service.query(actor, "view.changes", { view: view.id })).data;
    return async () =>
      (await service.query(actor, "view.changes", { view: view.id, cursor })).data.events.map(
        (e) => `${e.type} ${e.payload.identifier}`,
      );
  };
  const current = await watch({ field: "cycle", op: "in", values: ["current"] });
  const team = await watch({
    all: [
      { field: "team", op: "in", values: ["FE"] },
      { field: "text", op: "matches", value: "WEB-45" },
    ],
  });
  // WEB-45 自身没有改动，因为所在周期成为当前周期而进入。
  await lead.do("cycle.close", { team: "FE", cycle: "current" });
  assert.deepEqual(await current(), ["view.entered WEB-45"]);
  const { version } = await lead.read("project.get", { project: "WEB" });
  await lead.do("project.update", { project: "WEB", version, team: null });
  assert.deepEqual(await current(), ["view.entered WEB-45", "view.left WEB-45"]);
  assert.deepEqual(await team(), ["view.left WEB-45"]);
});

test("里程碑：属于项目，可筛选和分组，删除后任务保留", async () => {
  const { world, lead } = await withTeam();
  const { milestone } = await lead.do("milestone.create", { project: "WEB", name: "灰度" });
  await lead.do("milestone.create", { project: "WEB", name: "上线" });
  await lead.rejected("milestone.create", { project: "WEB", name: "灰度" }, "invalid_input");
  await put(world, "WEB-45", { milestone: "灰度" });
  await put(world, "WEB-41", { milestone: milestone.id });
  await lead.do("milestone.update", { project: "WEB", milestone: "上线", position: 0 });
  const { milestones } = await lead.read("project.get", { project: "WEB" });
  assert.deepEqual(
    milestones.map((m) => [m.name, m.completion.done, m.completion.total]),
    [
      ["上线", 0, 0],
      ["灰度", 1, 2],
    ],
  );
  const filter = { field: "milestone", op: "in", values: ["WEB/灰度"] } as const;
  assert.equal((await lead.read("issue.list", { filter })).total, 2);
  const { groups } = await lead.read("issue.groups", {
    filter: { field: "project", op: "in", values: ["WEB"] },
    groupBy: { field: "milestone" },
  });
  assert.deepEqual(groups[0], { key: milestone.id, name: "WEB/灰度", count: 2, points: 0 });
  await lead.do("milestone.delete", { project: "WEB", milestone: "灰度" });
  assert.equal((await world.issue("WEB-45")).milestone, null);
});

test("标签：项目与任务共用，单选组和跨组移动对两者都检查", async () => {
  const { lead } = await withTeam();
  const labels = await lead.read("label.list", {});
  const idOf = (name: string) => labels.find((l) => l.name === name)?.id ?? "";
  const update = async (change: object) => {
    const { version } = await lead.read("project.get", { project: "WEB" });
    return (await lead.do("project.update", { project: "WEB", version, ...change })).project;
  };
  await update({ addLabels: [idOf("功能"), idOf("搜索")] });
  const { labels: own } = await update({ addLabels: [idOf("调研")] });
  assert.deepEqual(own.map((l) => l.name).toSorted(), ["搜索", "调研"].toSorted());
  const exclusive = labels.find((l) => l.name === "功能")?.group?.id ?? "";
  const facts = await lead.rejected(
    "label.update",
    { label: idOf("搜索"), group: exclusive },
    "invalid_input",
  );
  assert.ok((facts as { refs?: string[] }).refs?.includes("WEB"));
  const { label } = await lead.do("label.update", { label: idOf("后端"), group: null });
  assert.equal(label.group, null);
  const filter = { field: "project_label", op: "any", values: ["类型/调研"] } as const;
  const { items } = await lead.read("issue.list", { filter });
  assert.ok(items.length > 0 && items.every((i) => i.projectKey === "WEB"));
});

test("项目视图：条件由服务端判断，个人视图只有自己能看到", async () => {
  const { world, lead } = await withTeam();
  const { view } = await lead.do("project_view.create", {
    name: "前端项目",
    filter: { team: ["FE"], lead: ["me"] },
    display: { layout: "board", groupBy: "health" },
  });
  const keys = async (args: object) =>
    (await lead.read("project.list", args)).map((project) => project.key);
  assert.deepEqual(await keys({ view: view.id }), ["WEB"]);
  assert.deepEqual(await keys({ filter: { team: ["none"] } }), ["API"]);
  assert.deepEqual(await keys({ view: view.id, filter: { health: ["at_risk"] } }), []);
  const codex = world.as("codex/a");
  assert.deepEqual(await codex.read("project_view.list", {}), []);
  await codex.rejected(
    "favorite.set",
    { kind: "project_view", id: view.id, favorite: true },
    "not_found",
  );
  const { view: shared } = await lead.do("project_view.update", {
    view: view.id,
    version: view.version,
    visibility: "shared",
  });
  await codex.rejected(
    "project_view.update",
    { view: view.id, version: shared.version, name: "x" },
    "not_allowed",
  );
  await codex.do("favorite.set", { kind: "project_view", id: view.id, favorite: true });
  assert.equal((await codex.read("favorite.list", {}))[0]?.name, "前端项目");
  assert.deepEqual(await lead.read("favorite.list", {}), []);
  await lead.do("project_view.delete", { view: view.id });
  assert.deepEqual(await codex.read("favorite.list", {}), []);
  assert.deepEqual(await codex.read("project_view.list", {}), []);
});

test("成员：只有人能管理，令牌不进幂等记录，停用即撤销凭据且不能再指派", async () => {
  const world = await World.sample();
  const lead = world.as("lead");
  await world
    .as("codex/a")
    .rejected("member.create", { handle: "x", kind: "agent" }, "human_required");
  await assert.rejects(world.as("codex/a").read("credential.list", {}), /只有人/);

  const input = { handle: "tester", kind: "agent" as const };
  const created = await lead.do("member.create", input, { idempotencyKey: "k" });
  assert.match(created.token ?? "", /^sgn_/);
  const again = await lead.do("member.create", input, { idempotencyKey: "k" });
  assert.equal(again.token, null);
  assert.equal(again.member.id, created.member.id);
  const rows = await world.db.selectFrom("idempotency").select("response").execute();
  assert.ok(rows.every((row) => !row.response.includes(created.token ?? "?")));
  await lead.rejected("member.create", input, "invalid_input");

  await lead.do("issue.assign", { issue: "WEB-45", assignee: "@tester" });
  await lead.do("member.update", { member: "@tester", disabled: true });
  const [credential] = await lead.read("credential.list", { member: "@tester" });
  assert.ok(credential?.revokedAt);
  assert.equal((await world.issue("WEB-45")).assignee?.handle, "tester");
  await lead.rejected("issue.assign", { issue: "API-8", assignee: "@tester" }, "invalid_input");
  await lead.rejected("credential.create", { member: "@tester" }, "invalid_input");
  await lead.rejected("member.update", { member: "me", disabled: true }, "not_allowed");
});

test("停用成员：手里的任务和提问交还出去，不留在没人会来的名下", async () => {
  const world = await World.sample();
  const lead = world.as("lead");
  const bob = { id: "bob", handle: "bob", name: "bob", kind: "human" as const };
  const at = "2026-01-10T00:00:00.000Z";
  await world.db
    .insertInto("member")
    .values({ ...bob, created_at: at })
    .execute();
  await lead.do("project.update", { project: "WEB", version: 1, lead: "@bob" });

  // 正在做的退回待办；还没做的仍指给它，但别人能领取。
  const claim = await world.claim("codex/a", "API-8");
  await lead.do("issue.assign", { issue: "WEB-45", assignee: "@codex" });
  await lead.do("member.update", { member: "@codex", disabled: true });
  await world.checkInvariants();
  assert.equal((await world.issue("API-8")).status.phase, "todo");
  const lost = await world
    .as("codex/a")
    .rejected("claim.release", { claim, note: "x" }, "claim_lost");
  assert.match(String(lost.note), /@codex 已停用/);
  await world.claim("frontend/a", "WEB-45");
  const next = await world.as("frontend/b").do("issue.claim_next", {});
  assert.equal(next?.issue.identifier, "API-8");

  // 交付后才停用的，退回时不再指给它。
  await lead.do("member.update", { member: "@backend", disabled: true });
  await lead.do("review.reject", { delivery: await world.pending("API-7"), reason: "缺字段" });
  assert.equal((await world.issue("API-7")).assignee, null);

  // 等他答复的提问、他负责的项目里的新提问，都改为人人可答。
  const ask = async () =>
    (
      await world
        .as("frontend/a")
        .do("question.ask", { issue: "WEB-42", body: "用哪种？", blocking: false })
    ).question;
  const before = await ask();
  assert.equal(before.addressee?.handle, "bob");
  const waiting = async () => (await lead.read("overview", {})).awaitingAnswer.count;
  const own = await waiting();
  await lead.do("member.update", { member: "@bob", disabled: true });
  assert.equal(await waiting(), own + 1);
  assert.equal((await ask()).addressee, null);
  const inbox = world.db.selectFrom("inbox_item").select("id").where("member_id", "=", "bob");
  assert.equal((await inbox.execute()).length, 1);
});

test("批量修改项目：全部成功，或全部不改并指出是哪个", async () => {
  const w = await World.sample();
  const lead = w.as("lead");
  const { projects } = await w.step(
    () =>
      lead.do("project.update_many", {
        projects: ["WEB", "API", "WEB"],
        priority: "high",
        lead: null,
      }),
    ["project.updated", "project.updated"],
  );
  assert.deepEqual(
    projects.map((p) => [p.key, p.priority, p.lead]),
    [
      ["API", "high", null],
      ["WEB", "high", null],
    ],
  );
  await lead.do("project.create", { key: "OLD", name: "旧项目", state: "completed" });
  await lead.do("project.archive", { project: "OLD" });
  await lead.rejected(
    "project.update_many",
    { projects: ["WEB", "OLD"], priority: "low" },
    "not_allowed",
  );
  assert.equal((await lead.read("project.get", { project: "WEB" })).priority, "high");
  await lead.rejected("project.update_many", { projects: ["WEB"] }, "invalid_input");
});

test("合并标签：任务、项目、视图和模板都改用保留的，只有人能做", async () => {
  const world = await World.sample();
  const lead = world.as("lead");
  const { label: kept } = await lead.do("label.create", { name: "搜索体验" });
  const { label: typo } = await lead.do("label.create", { name: "搜素体验" });
  const { label: other } = await lead.do("label.create", { name: "查找体验" });
  for (const [issue, addLabels] of [
    ["WEB-45", [typo.id]],
    ["WEB-42", [typo.id, kept.id]],
    ["API-8", [other.id]],
  ] as const) {
    const { version } = await world.issue(issue);
    await lead.do("issue.update", { issue, version, addLabels: [...addLabels] });
  }
  const { version } = await lead.read("project.get", { project: "WEB" });
  await lead.do("project.update", { project: "WEB", version, addLabels: [typo.id] });
  const { view } = await lead.do("view.create", {
    name: "搜索体验",
    filter: { field: "label", op: "any", values: [typo.id] },
  });
  await lead.do("template.create", { name: "体验", labels: [other.id] });

  const merge = { labels: [typo.id, other.id], into: kept.id };
  await world.as("codex/a").rejected("label.merge", merge, "human_required");
  await lead.rejected("label.merge", { labels: [kept.id], into: kept.id }, "invalid_input");
  const merged = await lead.do("label.merge", merge);
  assert.deepEqual([merged.label.id, merged.issues], [kept.id, 3]);

  const names = (await lead.read("label.list", {})).map(({ name }) => name);
  assert.ok(names.includes("搜索体验") && !names.includes("搜素体验"));
  const shown = await lead.read("view.issues", { view: view.id });
  assert.deepEqual(shown.items.map(({ identifier }) => identifier).toSorted(), [
    "API-8",
    "WEB-42",
    "WEB-45",
  ]);
  const has = (labels: { id: string }[]) => labels.filter(({ id }) => id === kept.id).length;
  assert.equal(has((await world.issue("WEB-42")).labels), 1);
  assert.equal(has((await lead.read("project.get", { project: "WEB" })).labels), 1);
  assert.equal(has((await lead.read("template.list", {})).at(-1)?.labels ?? []), 1);
});

test("合并标签：单选组里会同时挂两个时拒绝，并指出是哪条", async () => {
  const world = await World.sample();
  const lead = world.as("lead");
  const { group } = await lead.do("label_group.create", { name: "平台", exclusive: true });
  const { label: ios } = await lead.do("label.create", { name: "苹果", group: group.id });
  const { label: android } = await lead.do("label.create", { name: "安卓", group: group.id });
  const { label: loose } = await lead.do("label.create", { name: "iOS" });
  const { version } = await world.issue("WEB-45");
  await lead.do("issue.update", {
    issue: "WEB-45",
    version,
    addLabels: [android.id, loose.id],
  });
  const facts = await lead.rejected(
    "label.merge",
    { labels: [loose.id], into: ios.id },
    "invalid_input",
  );
  assert.deepEqual((facts as { refs?: string[] }).refs, ["WEB-45"]);
});
