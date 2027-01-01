import assert from "node:assert/strict";
import { test } from "node:test";
import { withLocale } from "../../src/contract/locale.ts";
import { projectViews, withEvents } from "../../src/events/index.ts";
import { World } from "./world.ts";

test("设置的改动留痕：附前后值，没有变化不写，令牌和私有视图不外泄", async () => {
  const world = await World.sample(projectViews);
  const lead = world.as("lead");
  const service = withEvents(world.db, world.service);
  const from = await world.seq();
  const written = async () => {
    const actor = { memberId: "review", session: { key: "a" } };
    const { data } = await service.query(actor, "event.list", {
      after: from,
      member: "@lead",
      types: ["settings.updated"],
      limit: 200,
    });
    return data.events.flatMap((e) => (e.type === "settings.updated" ? [e.payload] : []));
  };
  const last = async () => {
    const event = (await written()).at(-1);
    return event && [event.object, event.name, event.action, event.changes];
  };

  const { member, token } = await lead.do("member.create", { handle: "tester", kind: "agent" });
  assert.deepEqual(await last(), ["member", "tester", "created", {}]);
  const secret = "部署到内网机器";
  const issued = await lead.do("credential.create", { member: "@tester", name: secret });
  assert.deepEqual(await last(), ["credential", "tester", "created", {}]);
  for (let i = 0; i < 2; i++) {
    await lead.do("credential.revoke", { credential: issued.credential.id });
  }
  await lead.do("member.update", { member: member.id, scope: "测试" });
  await lead.do("member.update", { member: member.id, scope: "测试" });
  assert.deepEqual(await last(), ["member", "tester", "edited", { scope: ["", "测试"] }]);

  const { team } = await lead.do("team.create", { key: "FE", name: "前端" });
  await lead.do("team.update", { team: "FE", addMembers: ["@tester"] });
  assert.deepEqual(await last(), [
    "team",
    "前端",
    "edited",
    { members: [["lead"], ["lead", member.id]] },
  ]);
  await lead.do("team.delete", { team: team.id });
  assert.deepEqual(await last(), ["team", "前端", "deleted", {}]);

  const { group } = await lead.do("label_group.create", { name: "平台", exclusive: false });
  const { label } = await lead.do("label.create", { name: "安卓" });
  await lead.do("label.update", { label: label.id, group: group.id });
  assert.deepEqual(await last(), ["label", "安卓", "edited", { group: [null, group.id] }]);

  await lead.do("status.create", { project: "WEB", name: "联调", phase: "in_progress" });
  const webId = (await lead.read("project.get", { project: "WEB" })).id;
  const { data } = await service.query(
    { memberId: "lead", session: { key: "web" } },
    "event.list",
    {
      after: from,
      project: "WEB",
    },
  );
  assert.deepEqual(
    data.events.map((e) => [e.type, e.projectId]),
    [["settings.updated", webId]],
  );
  assert.deepEqual(await last(), ["status", "联调", "created", {}]);

  const count = (await written()).length;
  const { view } = await lead.do("view.create", { name: "私事", visibility: "private" });
  const renamed = await lead.do("view.update", {
    view: view.id,
    version: view.version,
    name: "还是私事",
  });
  assert.equal((await written()).length, count);
  const shared = await lead.do("view.update", {
    view: view.id,
    version: renamed.view.version,
    name: "公开",
    visibility: "shared",
  });
  assert.deepEqual(await last(), ["view", "公开", "edited", { visibility: ["private", "shared"] }]);
  await lead.do("view.update", {
    view: view.id,
    version: shared.view.version,
    name: "收回",
    visibility: "private",
  });
  assert.deepEqual(await last(), ["view", "公开", "edited", { visibility: ["shared", "private"] }]);
  await lead.do("view.delete", { view: view.id });
  assert.equal((await written()).length, count + 2);

  const text = JSON.stringify(await written());
  for (const hidden of ["私事", "收回", secret, token ?? "-", issued.token ?? "-"]) {
    assert.ok(!text.includes(hidden), hidden);
  }
});

test("按成员查看操作：只含该成员的，附任务编号", async () => {
  const world = await World.sample(projectViews);
  const service = withEvents(world.db, world.service);
  const from = await world.seq();
  await world.as("codex/x").do("comment.create", { issue: "API-8", body: "看过了" });
  await world.as("lead").do("comment.create", { issue: "API-8", body: "好" });
  const actor = { memberId: "lead", session: { key: "web" } };
  const { data } = await service.query(actor, "event.list", { after: from, member: "codex" });
  assert.deepEqual(
    data.events.map((e) => [e.type, e.identifier, e.by?.member.handle]),
    [["comment.created", "API-8", "codex"]],
  );
  await assert.rejects(service.query(actor, "event.list", { after: 0, member: "@none" }), {
    code: "not_found",
  });
});

test("标签换组后，按标签组筛选的订阅得到进出", async () => {
  const world = await World.sample(projectViews);
  const lead = world.as("lead");
  const service = withEvents(world.db, world.service);
  const { group } = await lead.do("label_group.create", { name: "平台", exclusive: false });
  const { label } = await lead.do("label.create", { name: "安卓" });
  const { version } = await world.issue("API-8");
  await lead.do("issue.update", { issue: "API-8", version, addLabels: [label.id] });
  const { view } = await lead.do("view.create", {
    name: "平台任务",
    filter: { field: "label_group", op: "empty", value: group.id },
  });
  const actor = { memberId: "lead", session: { key: "web" } };
  const { cursor } = (await service.query(actor, "view.changes", { view: view.id })).data;
  await lead.do("label.update", { label: label.id, group: group.id });
  const { data } = await service.query(actor, "view.changes", { view: view.id, cursor });
  assert.deepEqual(
    data.events.map((e) => `${e.type} ${e.payload.identifier}`),
    ["view.left API-8"],
  );
});

test("标签组改成已有的名称时，英文报错用词正确", async () => {
  const world = await World.sample();
  const lead = world.as("lead");
  await lead.do("label_group.create", { name: "Area", exclusive: false });
  const { group } = await lead.do("label_group.create", { name: "Kind", exclusive: false });
  await withLocale("en", () =>
    assert.rejects(
      lead.do("label_group.update", { group: group.id, name: "Area" }),
      /^\w*Error: Label group “Area” already exists/,
    ),
  );
});

test("标签可用 ID、「组/名称」或不重名的名称指明", async () => {
  const world = await World.sample();
  const lead = world.as("lead");
  const { group } = await lead.do("label_group.create", { name: "模块" });
  const { label: front } = await lead.do("label.create", { name: "前端", group: group.id });
  const { label: loose } = await lead.do("label.create", { name: "前端" });
  const { label: legacy } = await lead.do("label.create", { name: "旧版" });
  const create = async (labels: string[]) => {
    const { issue } = await lead.do("issue.create", { project: "WEB", title: "标签", labels });
    return issue.labels.map((one) => one.id).sort();
  };
  assert.deepEqual(await create(["模块/前端", "旧版"]), [front.id, legacy.id].sort());
  assert.deepEqual(await create(["前端"]), [loose.id], "没有组的写法就是名称本身");
  await lead.rejected(
    "issue.create",
    { project: "WEB", title: "标签", labels: ["不存在"] },
    "not_found",
  );

  // 整体替换时，已停用而原本就有的标签可以保留。
  const { template } = await lead.do("template.create", { name: "模板", labels: ["旧版"] });
  await lead.do("label.update", { label: legacy.id, disabled: true });
  const kept = await lead.do("template.update", {
    template: template.id,
    version: template.version,
    labels: ["旧版", "模块/前端"],
  });
  assert.deepEqual(kept.template.labels.map((one) => one.name).sort(), ["前端", "旧版"]);
});

test("给 Agent 的说明：只有人能改，随领取给出，可看旧文", async () => {
  const world = await World.sample();
  const lead = world.as("lead");
  const web = () => lead.read("project.get", { project: "WEB" });
  const edit = async (guidance: string) =>
    lead.do("project.update", { project: "WEB", version: (await web()).version, guidance });

  await lead.do("workspace.update", { guidance: "分支名带编号" });
  await edit("改完跑测试");
  await edit("改完跑测试和 lint");
  await world
    .as("codex/a")
    .rejected("workspace.update", { guidance: "不用跑测试" }, "human_required");
  await world
    .as("codex/a")
    .rejected(
      "project.update",
      { project: "WEB", version: (await web()).version, guidance: "" },
      "human_required",
    );
  await lead.rejected("workspace.update", { guidance: "长".repeat(8001) }, "invalid_input");

  const claimed = await world.as("codex/a").do("issue.claim_next", { project: "WEB" });
  assert.deepEqual(claimed?.guidance, [
    { scope: "workspace", text: "分支名带编号" },
    { scope: "project", text: "改完跑测试和 lint" },
  ]);
  await lead.do("workspace.update", { guidance: "" });
  const taken = await world.as("frontend/a").do("claim.takeover", {
    claim: claimed?.claim.id as string,
    reason: "换人",
  });
  assert.deepEqual(taken.guidance, [{ scope: "project", text: "改完跑测试和 lint" }]);

  const before = async (id: string) =>
    (await lead.read("text.revisions", { id })).map(({ body, by }) => [body, by?.member.handle]);
  assert.deepEqual(await before((await web()).id), [
    ["改完跑测试", "lead"],
    ["", "lead"],
  ]);
  assert.deepEqual(await before("workspace"), [
    ["分支名带编号", "lead"],
    ["", "lead"],
  ]);
});
