import assert from "node:assert/strict";
import { test } from "node:test";
import { closeness, matchKey } from "../../src/core/ops/shared/similar.ts";
import { World } from "./world.ts";

/** 规则见 docs/design/feedback.md。 */

const say = (problem: string, suggestion = "改好它") => ({ problem, suggestion });

test("第一次提交新建项目，之后人可以改到别处", async () => {
  const world = await World.sample();
  const [lead, codex] = [world.as("lead"), world.as("codex")];
  assert.equal((await lead.read("workspace.get", {})).feedbackProject, null);
  await lead.do("project.create", { key: "FB", name: "已有的" });

  const { issue, similar } = await codex.do("feedback.submit", say("筛选写法难猜", "给个例子"));
  assert.deepEqual([issue.identifier, issue.phase, issue.reports], ["FB2-1", "backlog", 1]);
  assert.deepEqual([issue.title, issue.claimable, similar], ["筛选写法难猜", false, []]);
  const detail = await world.issue("FB2-1");
  assert.equal(detail.description, "给个例子");
  assert.deepEqual(
    detail.feedback.map((one) => [one.by.member.handle, one.suggestion, one.calls]),
    [["codex", "给个例子", []]],
  );
  assert.equal((await lead.read("workspace.get", {})).feedbackProject, "FB2");

  await codex.rejected("workspace.update", { feedbackProject: "WEB" }, "human_required");
  await lead.do("workspace.update", { feedbackProject: "WEB" });
  const moved = await codex.do("feedback.submit", say("附件上传总是失败"));
  assert.equal(moved.issue.projectKey, "WEB");

  const { project } = await lead.do("project.create", { key: "OLD", name: "旧的" });
  await lead.do("workspace.update", { feedbackProject: project.key });
  await lead.do("project.update", {
    project: project.key,
    version: project.version,
    state: "completed",
  });
  await lead.do("project.archive", { project: project.key });
  await codex.rejected("feedback.submit", say("归档后还提"), "not_allowed");
  await lead.rejected("workspace.update", { feedbackProject: "NOPE" }, "not_found");
});

test("文字相同的合并，同一会话只算一次，次数多的排前面", async () => {
  const world = await World.sample();
  const first = await world.as("codex/a").do("feedback.submit", say("issue.list 筛选写法难猜"));
  const other = await world.as("codex/a").do("feedback.submit", say("附件上传不了"));
  const before = await world.issue(first.issue.identifier);

  await world.as("codex/a").do("feedback.submit", say("Issue.List  筛选写法难猜！"));
  assert.equal((await world.issue(first.issue.identifier)).reports, 1);
  const again = await world
    .as("codex/b")
    .do("feedback.submit", say("Issue.List  筛选写法难猜！", "报错里附例子"));
  assert.deepEqual([again.issue.id, again.issue.reports], [first.issue.id, 2]);
  // 正在编辑它的人不会因此冲突。
  await world.as("lead").do("issue.update", {
    issue: before.id,
    version: before.version,
    priority: "none",
    title: "筛选要有例子",
  });
  assert.equal(
    (await world.as("frontend").do("feedback.submit", say("issue.list 筛选写法难猜"))).issue
      .reports,
    3,
  );
  assert.deepEqual(
    (await world.issue(first.issue.identifier)).feedback.map((one) => one.suggestion),
    ["改好它", "报错里附例子", "改好它"],
  );

  await world.as("lead").do("comment.create", { issue: other.issue.id, body: "更近的活动" });
  const { items } = await world.as("lead").read("issue.list", {
    filter: { field: "project", op: "in", values: ["FB"] },
    limit: 1,
  });
  assert.equal(items[0]?.id, first.issue.id);
  const history = await world.as("lead").read("issue.history", { issue: first.issue.id });
  assert.partialDeepStrictEqual(history.at(-1), {
    type: "issue.updated",
    payload: { changes: { reports: [2, 3] } },
  });
});

test("相近的只提示，标为重复后次数相加，之后再提也归到保留的那条", async () => {
  const world = await World.sample();
  const { issue: kept } = await world
    .as("codex/a")
    .do("feedback.submit", say("issue.list 按项目筛选时总写错"));
  await world.as("codex/a").do("feedback.submit", say("看板拖动很卡"));
  const { issue, similar } = await world
    .as("codex/b")
    .do("feedback.submit", say("用 issue.list 查某个项目的任务，不知道条件怎么写"));
  assert.notEqual(issue.id, kept.id);
  assert.deepEqual(similar, [{ issue: kept.identifier, title: kept.title, phase: "backlog" }]);
  await world
    .as("codex/b")
    .do("issue.mark_duplicate", { issue: issue.identifier, duplicateOf: kept.identifier });
  const merged = await world.issue(kept.identifier);
  assert.deepEqual([merged.reports, merged.feedback.length], [2, 2]);
  const third = await world.as("codex/c").do("feedback.submit", say(issue.title));
  assert.deepEqual([third.issue.id, third.issue.reports], [kept.id, 3]);
});

test("不做的只加次数，做完又出现的新建一条并关联，已删除的当作没有", async () => {
  const world = await World.sample();
  const lead = world.as("lead");
  const submit = async (session: string, text: string) =>
    (await world.as(session).do("feedback.submit", say(text))).issue;

  const declined = await submit("codex/a", "想要语音输入");
  await lead.do("issue.cancel", { issue: declined.id, reason: "不做" });
  await lead.do("issue.archive", { issue: declined.id });
  const asked = await submit("codex/b", "想要语音输入");
  assert.deepEqual([asked.id, asked.phase, asked.reports], [declined.id, "canceled", 2]);

  const fixed = await submit("codex/a", "导出乱码");
  await world.db
    .updateTable("issue")
    .set((eb) => ({
      status_id: eb
        .selectFrom("status")
        .select("id")
        .where("project_id", "=", fixed.projectId)
        .where("phase", "=", "done"),
      ended_at: new Date(world.clock).toISOString(),
    }))
    .where("id", "=", fixed.id)
    .execute();
  const back = await submit("codex/b", "导出乱码");
  assert.notEqual(back.id, fixed.id);
  const { related } = await world.issue(back.id);
  assert.deepEqual(
    related.map((one) => one.id),
    [fixed.id],
  );
  assert.equal((await submit("codex/c", "导出乱码")).id, back.id);

  const gone = await submit("codex/a", "误提的一条");
  await lead.do("issue.delete", { issues: [gone.id] });
  assert.notEqual((await submit("codex/b", "误提的一条")).id, gone.id);
});

test("判断相同和相近", () => {
  assert.equal(matchKey("Issue.List 筛选，难猜！"), matchKey("issue list 筛选难猜"));
  assert.equal(matchKey("？？"), "？？");
  assert.ok(closeness("筛选条件的写法难猜", "筛选条件写法不清楚") > 0);
  assert.ok(closeness("graph.query 很慢", "不明白 graph.query 怎么写") > 0);
  assert.equal(closeness("附件上传失败", "看板拖动很卡"), 0);
});
