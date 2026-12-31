import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import type { OperationInput } from "../../src/contract/index.ts";
import { createService } from "../../src/core/index.ts";
import { openDatabase } from "../../src/db/open.ts";
import { World } from "./world.ts";

test("并发修改：后提交者得到当前版本和冲突字段", async () => {
  const w = await World.sample();
  const { version } = await w.issue("API-8");
  const update = { issue: "API-8", version };
  await w.as("codex/a").do("issue.update", { ...update, title: "统一错误码格式" });
  const facts = await w
    .as("codex/b")
    .rejected("issue.update", { ...update, priority: "high" }, "version_conflict");
  assert.partialDeepStrictEqual(facts, {
    version: version + 1,
    changedFields: ["title"],
    current: { title: "统一错误码格式" },
  });
});

test("没有实际变化的修改不产生事件", async () => {
  const w = await World.sample();
  const { version, title } = await w.issue("API-8");
  const update = { issue: "API-8", version, title, related: [], addLabels: [] };
  const result = await w.step(() => w.as("codex/a").write("issue.update", update), []);
  assert.equal(result.commitId, null);
  assert.equal(result.data.issue.version, version);
});

test("状态：只能在待整理与待办之间移动", async () => {
  const w = await World.sample();
  const move = async (issue: string, status: string) => ({
    issue,
    status,
    version: (await w.issue(issue)).version,
  });
  const lead = w.as("lead");
  for (const status of ["进行中", "待审核", "已完成", "已取消"]) {
    await lead.rejected("issue.update", await move("API-8", status), "invalid_phase");
  }
  await lead.rejected("issue.update", await move("WEB-40", "待办"), "invalid_phase");
  const back = await move("API-8", "待整理");
  await w.step(() => lead.do("issue.update", back), ["issue.updated", "-API-8"]);
  await w.as("codex/a").rejected("issue.claim", { issue: "API-8" }, "invalid_phase");
  const todo = await move("API-8", "待办");
  await w.step(() => lead.do("issue.update", todo), ["issue.updated", "+API-8"]);
});

test("依赖与父子关系拒绝环路并给出路径", async () => {
  const w = await World.sample();
  const facts = await w.as("lead").rejected(
    "issue.update",
    {
      issue: "API-7",
      version: (await w.issue("API-7")).version,
      dependencies: { mode: "any", conditions: [{ upstream: "API-8" }, { upstream: "WEB-42" }] },
    },
    "dependency_cycle",
  );
  assert.deepEqual(facts.path, ["API-7", "WEB-42", "API-7"]);
  const { version } = await w.issue("WEB-40");
  const parent = { issue: "WEB-40", version };
  await w.as("lead").rejected("issue.update", { ...parent, parent: "WEB-41" }, "dependency_cycle");
  await w.as("lead").rejected("issue.update", { ...parent, parent: "WEB-40" }, "dependency_cycle");
  await w.as("lead").rejected("issue.update", { ...parent, parent: "API-8" }, "invalid_input");
});

test("依赖：任一满足、结果严格区分类型", async () => {
  const w = await World.sample();
  const lead = w.as("lead");
  const dependencies = {
    mode: "any" as const,
    conditions: [{ upstream: "API-7", field: "score", equals: 1 }, { upstream: "WEB-45" }],
  };
  await lead.do("issue.create", { project: "API", title: "下游", dependencies });
  await lead.do("review.accept", { delivery: await w.pending("API-7"), result: { score: "1" } });
  const blocked = await w.issue("API-9");
  assert.deepEqual(
    [blocked.claimable, ...blocked.dependencies.conditions.map((c) => c.reason)],
    [false, "result_mismatch", "not_done"],
  );
  await lead.do("issue.cancel", { issue: "WEB-45", reason: "不修" });
  assert.equal((await w.issue("API-9")).dependencies.conditions[1]?.reason, "canceled");
  await lead.do("issue.reopen", { issue: "API-7", reason: "分数类型不对" });
  const delivery = await w.deliver("backend/a", await w.claim("backend/a", "API-7"), {
    result: { score: 1 },
  });
  await lead.do("review.accept", { delivery });
  const { claimable, dependencies: facts } = await w.issue("API-9");
  assert.deepEqual([claimable, facts.satisfied], [true, true]);
});

test("标签：单选组替换，互斥值整次拒绝", async () => {
  const w = await World.sample();
  const lead = w.as("lead");
  const all = await lead.read("label.list", {});
  const id = (name: string) => all.find((l) => l.name === name)?.id ?? "";
  const { version } = await w.issue("API-8");
  const update = { issue: "API-8", version };
  await lead.rejected(
    "issue.update",
    { ...update, title: "不应生效", addLabels: [id("缺陷"), id("调研")] },
    "invalid_input",
  );
  const { issue } = await lead.do("issue.update", {
    ...update,
    addLabels: [id("缺陷"), id("搜索")],
  });
  assert.deepEqual(issue.labels.map((l) => l.name).toSorted(), ["后端", "搜索", "缺陷"].toSorted());
});

test("验收方式：Agent 只能改得更严格，免验收即完成", async () => {
  const w = await World.sample();
  const mode = async (reviewMode: "human" | "none" | "peer" | null) => ({
    issue: "API-8",
    version: (await w.issue("API-8")).version,
    reviewMode,
  });
  const codex = w.as("codex/a");
  await codex.rejected("issue.update", await mode("none"), "human_required");
  await codex.do("issue.update", await mode("human"));
  await codex.rejected("issue.update", await mode(null), "human_required");
  await w.as("lead").do("issue.update", await mode("none"));
  const claim = await w.claim("codex/a", "API-8");
  await w.step(
    () => w.deliver("codex/a", claim, { result: { ok: true } }),
    ["claim.ended delivered", "delivery.submitted", "delivery.accepted"],
  );
  const done = await w.issue("API-8");
  assert.partialDeepStrictEqual(done.deliveries[0]?.review, { exempt: true, by: null });
  assert.deepEqual(done.result?.fields, { ok: true });
});

test("验收方式：Agent 预先设的值不能绕过后来收紧的项目默认值", async () => {
  const w = await World.sample();
  const issue = { project: "API", title: "x", reviewMode: "peer" as const };
  await w.as("codex/a").do("issue.create", issue);
  const { version } = await w.as("lead").read("project.get", { project: "API" });
  await w.as("lead").do("project.update", { project: "API", version, reviewMode: "human" });
  assert.equal((await w.issue("API-9")).reviewMode.effective, "human");
});

test("验收：阻塞提问挡住通过，验收者只能补充结果", async () => {
  const w = await World.sample();
  const web43 = await w.pending("WEB-43");
  await w.as("lead").rejected("review.accept", { delivery: web43 }, "question_open");
  const claim = await w.claim("codex/a", "API-8");
  const delivery = await w.deliver("codex/a", claim, { result: { count: 3 } });
  await w.as("lead").rejected("review.accept", { delivery, result: { count: 4 } }, "invalid_input");
  await w.as("lead").do("review.accept", { delivery, result: { count: 3, verdict: "pass" } });
  assert.deepEqual((await w.issue("API-8")).result?.fields, { count: 3, verdict: "pass" });
});

test("归档：有领取或待验收时拒绝，恢复后事实不变", async () => {
  const w = await World.sample();
  const lead = w.as("lead");
  await lead.rejected("issue.archive", { issue: "WEB-40" }, "invalid_phase");
  await lead.rejected("issue.archive", { issue: "API-7" }, "invalid_phase");
  await w.step(() => lead.do("issue.archive", { issue: "API-8" }), ["issue.updated", "-API-8"]);
  assert.equal(await w.progress("API"), "0/1");
  await w.as("codex/a").rejected("issue.claim", { issue: "API-8" }, "invalid_phase");
  await w.step(() => lead.do("issue.restore", { issue: "API-8" }), ["issue.updated", "+API-8"]);
});

test("取消待审核的任务会撤回交付并通知下游", async () => {
  const w = await World.sample();
  await w.step(
    () => w.as("lead").do("issue.cancel", { issue: "API-7", reason: "不需要" }),
    ["delivery.withdrawn", "issue.updated", "issue.dependencies_changed 42"],
  );
  const { deliveries } = await w.issue("API-7");
  await w
    .as("review/a")
    .rejected("review.accept", { delivery: deliveries[0]?.id ?? "" }, "delivery_closed");
});

test("人的会话固定为 web，不同标签页共用领取", async () => {
  const w = await World.sample();
  const claim = await w.claim("lead/tab1", "API-8").catch((e) => e.code);
  assert.ok(claim.startsWith("clm_"));
  await w.as("lead/tab2").do("progress.report", { claim, text: "继续" });
});

test("提交钩子在事务内：可追加事件，抛错则整体回滚", async () => {
  const w = await World.empty(async (tx, { commitId, events }) => {
    const last = events.at(-1);
    assert.ok(last);
    if (JSON.parse(last.payload).title === "失败") throw new Error("钩子失败");
    await tx
      .insertInto("event")
      .values({ ...last, seq: last.seq + 1, id: `${last.id}-view`, commit_id: commitId })
      .execute();
  });
  const created = await w.as("lead").write("project.create", { key: "WEB", name: "x" });
  assert.equal(created.position, 2);
  await assert.rejects(w.as("lead").do("issue.create", { project: "WEB", title: "失败" }));
  assert.equal(await w.seq(), 2);
  const { issue } = await w.as("lead").do("issue.create", { project: "WEB", title: "成功" });
  assert.equal(issue.identifier, "WEB-1");
});

test("多个进程同时领取只有一个成功", async () => {
  const directory = await mkdtemp(join(tmpdir(), "signal-"));
  try {
    const file = join(directory, "test.db");
    const db = await openDatabase(file);
    const created_at = new Date().toISOString();
    const member = { id: "codex", handle: "codex", name: "codex", kind: "agent" as const };
    await db
      .insertInto("member")
      .values({ ...member, created_at })
      .execute();
    const service = createService({ db });
    const actor = { memberId: "codex", session: { key: "setup" } };
    await service.execute(actor, "project.create", { key: "WEB", name: "x" });
    await service.execute(actor, "issue.create", { project: "WEB", title: "x" });
    const run = (key: string) =>
      promisify(execFile)(process.execPath, [
        new URL("./claim-worker.ts", import.meta.url).pathname,
        file,
        key,
      ]);
    const outputs = await Promise.all(["a", "b", "c", "d"].map(run));
    assert.deepEqual(outputs.map((o) => o.stdout.trim()).toSorted(), [
      "already_claimed",
      "already_claimed",
      "already_claimed",
      "claimed",
    ]);
    await db.destroy();
  } finally {
    await rm(directory, { recursive: true });
  }
});

test("按视图领取：范围与次序取自视图，附加条件只收窄", async () => {
  const w = await World.sample();
  const { view } = await w.as("codex/a").do("view.create", {
    name: "先做编号小的",
    filter: { field: "priority", op: "not_in", values: ["low"] },
    display: { sort: [{ field: "identifier", direction: "asc" }] },
  });
  const next = (session: string, input: OperationInput<"issue.claim_next">) =>
    w.as(session).do("issue.claim_next", input);
  const urgent = { field: "priority", op: "in", values: ["low"] } as const;
  assert.equal(await next("codex/a", { view: view.id, filter: urgent }), null);
  assert.equal((await next("codex/a", { view: view.id }))?.issue.identifier, "API-8");
  await w.as("review/a").rejected("issue.claim_next", { view: view.id }, "not_found");
});

test("详情给出完整父级路径和关注者", async () => {
  const w = await World.sample();
  const { issue } = await w.as("codex/a").do("issue.create", {
    project: "WEB",
    title: "高亮样式",
    parent: "WEB-42",
  });
  const detail = await w.issue(issue.identifier);
  assert.deepEqual(
    detail.ancestors.map((i) => i.identifier),
    ["WEB-40", "WEB-42"],
  );
  assert.equal(detail.parent?.identifier, "WEB-42");
  await w.as("lead").do("follow.set", { issue: issue.id, follow: true });
  const followers = async () => (await w.issue(issue.id)).followers.map((m) => m.handle);
  assert.deepEqual(await followers(), ["codex", "lead"]);
  await w.as("lead").do("follow.set", { issue: issue.id, follow: false });
  assert.deepEqual(await followers(), ["codex"]);

  // 也可以替别人关注，之后的评论送达对方。
  await w.as("lead").do("follow.set", { issue: issue.id, member: "design", follow: true });
  assert.deepEqual(await followers(), ["codex", "design"]);
  await w.as("lead").do("comment.create", { issue: issue.id, body: "请看一下" });
  const { topics } = await w.as("design/a").read("inbox.list", {});
  assert.ok(topics.some((topic) => topic.issue?.id === issue.id));
  await w.as("lead").do("member.update", { member: "design", disabled: true });
  await w.as("lead").do("follow.set", { issue: issue.id, member: "design", follow: false });
  await w
    .as("lead")
    .rejected("follow.set", { issue: issue.id, member: "design", follow: true }, "invalid_input");
});

test("Agent 不能冒用人的会话标识", async () => {
  const w = await World.sample();
  await w.as("codex/web").rejected("issue.claim", { issue: "API-8" }, "invalid_input");
});
