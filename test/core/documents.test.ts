import assert from "node:assert/strict";
import { test } from "node:test";
import { PlanearError } from "../../src/contract/index.ts";
import { World } from "./world.ts";

const rejects = (run: Promise<unknown>, code: string) =>
  assert.rejects(run, (error) => error instanceof PlanearError && error.code === code);

test("文档：提到的任务列出它，编辑保留旧文，归档后不再列出", async () => {
  const w = await World.sample();
  const lead = w.as("lead");
  const { document } = await w.step(
    () =>
      lead.do("document.create", {
        project: "WEB",
        title: "高亮规范",
        body: "用于 WEB-42，@codex",
      }),
    ["document.updated", "mention.created"],
  );
  assert.deepEqual((await w.issue("WEB-42")).documents, [{ id: document.id, title: "高亮规范" }]);
  const [reference] = await lead.read("issue.references", { issue: "WEB-42" });
  assert.equal(reference?.document?.title, "高亮规范");
  const { topics } = await w.as("codex/a").read("inbox.list", {});
  assert.deepEqual(
    topics.map((t) => [t.document?.id, t.items[0]?.reason]),
    [[document.id, "mention"]],
  );

  // 所有成员都能改，旧版本被拒绝并带回当前内容。
  const edit = { document: document.id, version: document.version, body: "用于 API-7" };
  const { document: edited } = await w.as("codex/a").do("document.update", edit);
  assert.equal(edited.editedBy.member.handle, "codex");
  await assert.rejects(
    lead.do("document.update", edit),
    (error) =>
      error instanceof PlanearError &&
      error.is("version_conflict") &&
      (error.facts.current as { body: string }).body === "用于 API-7",
  );
  assert.deepEqual((await w.issue("WEB-42")).documents, []);
  assert.equal((await w.issue("API-7")).documents.length, 1);
  const revisions = await lead.read("text.revisions", { id: document.id });
  assert.deepEqual(
    revisions.map((r) => r.body),
    ["用于 WEB-42，@codex"],
  );

  await w.step(() => lead.do("document.archive", { document: document.id }), ["document.updated"]);
  assert.deepEqual((await w.issue("API-7")).documents, []);
  await rejects(
    lead.do("document.update", { ...edit, version: edited.version + 1 }),
    "not_allowed",
  );
  await w.step(() => lead.do("document.archive", { document: document.id }), []);
  await lead.do("document.restore", { document: document.id });
  assert.equal((await w.issue("API-7")).documents.length, 1);
});

test("文档目录：按项目、文字查找，逐页读取", async () => {
  const w = await World.sample();
  const lead = w.as("lead");
  await lead.do("document.create", { title: "发布流程", body: "先跑 100% 的检查" });
  await lead.do("document.create", { project: "WEB", title: "搜索方案" });
  const titles = async (input: object) =>
    (await lead.read("document.list", input)).items.map((d) => d.title).sort();
  assert.deepEqual(await titles({}), ["发布流程", "搜索方案"]);
  assert.deepEqual(await titles({ project: "WEB" }), ["搜索方案"]);
  assert.deepEqual(await titles({ search: "100%" }), ["发布流程"]);
  assert.deepEqual(await titles({ search: "1%0" }), []);
  const first = await lead.read("document.list", { limit: 1 });
  const second = await lead.read("document.list", { limit: 1, cursor: first.nextCursor ?? "" });
  assert.notEqual(first.items[0]?.id, second.items[0]?.id);
  assert.equal(second.nextCursor, null);
});

test("草稿：只有本人可见，同一对象一份，发出时一并删除", async () => {
  const w = await World.sample();
  const lead = w.as("lead");
  const save = (body: string) => lead.do("draft.save", { kind: "comment", issue: "WEB-42", body });
  const { draft } = await w.step(() => save("写到一半"), []);
  assert.equal((await save("又写了些")).draft.id, draft.id);
  assert.deepEqual(await w.as("codex/a").read("draft.list", {}), []);
  await rejects(w.as("codex/a").do("draft.delete", { draft: draft.id }), "not_found");
  await rejects(save("  "), "invalid_input");
  await rejects(lead.do("draft.save", { kind: "reply", body: "缺少对象" }), "invalid_input");

  // 发送失败时草稿还在。
  await rejects(
    lead.do("comment.create", { issue: "WEB-42", body: "好", parent: "x", draft: draft.id }),
    "not_found",
  );
  assert.equal((await lead.read("draft.list", { issue: "WEB-42" }))[0]?.body, "又写了些");
  await lead.do("comment.create", { issue: "WEB-42", body: "好", draft: draft.id });
  assert.deepEqual(await lead.read("draft.list", {}), []);

  const { draft: issue } = await lead.do("draft.save", {
    kind: "issue",
    project: "WEB",
    title: "补充埋点",
    fields: { priority: "high" },
  });
  assert.deepEqual(issue.fields, { priority: "high" });
  // 他人带上这份草稿的编号，不会删掉它。
  await w.as("codex/a").do("issue.create", { project: "WEB", title: "无关", draft: issue.id });
  assert.equal((await lead.read("draft.list", {})).length, 1);
  await lead.do("issue.create", { project: "WEB", title: issue.title, draft: issue.id });
  assert.deepEqual(await lead.read("draft.list", {}), []);
});

test("项目：健康度与日期可改，结束时间随状态变化", async () => {
  const w = await World.sample();
  const codex = w.as("codex/a");
  const update = async (change: object) => {
    const { version } = await codex.read("project.get", { project: "WEB" });
    return (await codex.do("project.update", { project: "WEB", version, ...change })).project;
  };
  const project = await update({ health: "at_risk", priority: "high", startDate: "2026-01-05" });
  assert.deepEqual(
    [project.health, project.priority, project.startDate, project.endedAt],
    ["at_risk", "high", "2026-01-05", null],
  );
  assert.ok((await update({ state: "canceled" })).endedAt);
  assert.equal((await update({ state: "active" })).endedAt, null);
});

test("任务的结束时间、子任务计数、关注者筛选", async () => {
  const w = await World.sample();
  const lead = w.as("lead");
  await lead.do("issue.cancel", { issue: "WEB-45", reason: "不做了" });
  assert.ok((await w.issue("WEB-45")).endedAt);
  const ended = await lead.read("issue.list", {
    filter: { field: "ended", op: "between", from: "2000-01-01" },
  });
  assert.ok(ended.items.some((i) => i.identifier === "WEB-45"));
  assert.ok(ended.items.every((i) => i.endedAt));
  await lead.do("issue.reopen", { issue: "WEB-45", reason: "还要做" });
  assert.equal((await w.issue("WEB-45")).endedAt, null);

  const parent = await w.issue("WEB-40");
  assert.deepEqual(parent.subIssues, {
    done: parent.children.filter((c) => c.phase === "done").length,
    total: parent.children.filter((c) => c.phase !== "canceled").length,
  });

  const followed = async (who: string) =>
    (
      await w.as(who).read("issue.list", {
        filter: { field: "follower", op: "in", values: ["me"] },
      })
    ).items.map((i) => i.identifier);
  assert.ok(!(await followed("design/a")).includes("WEB-45"));
  await w.as("design/a").do("follow.set", { issue: "WEB-45", follow: true });
  assert.ok((await followed("design/a")).includes("WEB-45"));
});
