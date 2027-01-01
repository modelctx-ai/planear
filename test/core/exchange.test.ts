import assert from "node:assert/strict";
import { test } from "node:test";
import type { QueryOutput } from "../../src/contract/index.ts";
import { World } from "./world.ts";

const inbox = async (w: World, who: string) =>
  (await w.as(who).read("inbox.list", {})).topics.map((t) => [
    t.issue?.identifier ?? t.discussion?.title,
    t.unread,
    t.items.map((i) => i.reason).join(),
  ]);

test("提问进入答复对象的收件箱；标已读不改变任务", async () => {
  const w = await World.sample();
  assert.deepEqual(await inbox(w, "lead"), [["WEB-43", 2, "question,assignment"]]);
  const before = await w.issue("WEB-43");
  const result = await w.step(() => w.as("lead").do("inbox.mark_read", {}), []);
  assert.deepEqual(result, { marked: 2 });
  assert.deepEqual(await inbox(w, "lead"), []);
  assert.deepEqual(await w.issue("WEB-43"), before);
  const all = await w.as("lead").read("inbox.list", { unreadOnly: false });
  assert.deepEqual([all.unread, all.topics[0]?.items[0]?.read], [0, true]);
});

test("没有负责人的项目，提问送达所有人", async () => {
  const w = await World.empty();
  await w.as("codex/a").do("project.create", { key: "X", name: "无负责人" });
  await w.as("codex/a").do("issue.create", { project: "X", title: "事项" });
  await w.as("codex/a").do("question.ask", { issue: "X-1", body: "选哪个？" });
  assert.deepEqual(await inbox(w, "lead"), [["X-1", 1, "question"]]);
  assert.equal((await w.as("lead").read("overview", {})).awaitingAnswer.count, 1);
});

test("评论：提及、回复、关注各送一条，不通知自己", async () => {
  const w = await World.sample();
  const issue = "API-8";
  const comment = (who: string, body: string, parent?: string) =>
    w.as(who).do("comment.create", { issue, body, ...(parent && { parent }) });
  for (const who of ["lead", "codex/a", "review/a"]) await w.as(who).do("inbox.mark_read", {});

  const { comment: first } = await w.step(
    () => comment("codex/a", "请 @review 看一下，`@design` 不算，@nobody 不存在，参考 WEB-42"),
    ["comment.created", "mention.created"],
  );
  assert.deepEqual(await inbox(w, "review/a"), [["API-8", 1, "mention"]]);
  assert.deepEqual(await inbox(w, "design/a"), []);
  // lead 建了这条任务，因此自动关注。
  assert.deepEqual(await inbox(w, "lead"), [["API-8", 1, "follow"]]);
  assert.deepEqual(await inbox(w, "codex/a"), []);

  await w.step(
    () => comment("review/a", "@codex 可以", first.id),
    ["comment.created", "mention.created", "reply.created"],
  );
  assert.deepEqual(await inbox(w, "codex/a"), [["API-8", 1, "mention"]]);
  await w.step(() => comment("review/a", "补充", first.id), ["comment.created", "reply.created"]);
  assert.deepEqual(await inbox(w, "codex/a"), [["API-8", 2, "reply,mention"]]);

  await w.as("lead").do("follow.set", { issue, follow: false });
  await comment("lead", "我说一句");
  await comment("codex/a", "收到");
  assert.deepEqual(await inbox(w, "lead"), [["API-8", 3, "follow,follow,follow"]]);
  await comment("codex/a", "@lead 请确认");
  assert.deepEqual((await inbox(w, "lead"))[0]?.[1], 4);

  const references = await w.as("lead").read("issue.references", { issue: "WEB-42" });
  assert.deepEqual(
    references.map((r) => [r.source.kind, r.source.id, r.issue?.identifier]),
    [["comment", first.id, "API-8"]],
  );
  const later = await w.as("lead").read("comment.list", { issue, after: first.seq });
  assert.equal(later.length, 5);
});

test("编辑评论：保留旧文，只通知新增的提及，人的编辑须读到才能交付", async () => {
  const w = await World.sample();
  const claim = await w.claim("codex/a", "API-8");
  const { comment } = await w
    .as("lead")
    .do("comment.create", { issue: "API-8", body: "@review 保留旧错误码" });
  const readUpTo = await w.seq();
  const edit = { comment: comment.id, body: "@review @design 保留旧错误码一个版本，见 WEB-42" };
  await w.as("codex/a").rejected("comment.update", edit, "not_allowed");
  await w.step(
    () => w.as("lead").do("comment.update", edit),
    ["comment.updated", "mention.created"],
  );
  assert.equal((await inbox(w, "review/a"))[0]?.[1], 1);
  assert.equal((await inbox(w, "design/a"))[0]?.[1], 1);
  await w.step(() => w.as("lead").do("comment.update", edit), []);
  const revisions = await w.as("review/a").read("text.revisions", { id: comment.id });
  assert.deepEqual(
    revisions.map((r) => r.body),
    ["@review 保留旧错误码"],
  );
  const facts = await w
    .as("codex/a")
    .rejected("delivery.submit", { claim, readUpTo, note: "完成" }, "unseen_changes");
  assert.partialDeepStrictEqual(facts, {
    unseen: [{ type: "comment", content: { commentId: comment.id, body: edit.body } }],
  });
});

test("描述中的提及与引用随编辑更新", async () => {
  const w = await World.sample();
  const { issue } = await w.step(
    () =>
      w.as("codex/a").do("issue.create", {
        project: "WEB",
        title: "新任务",
        description: "源于 API-7，请 @frontend 关注",
        status: "待整理",
      }),
    ["issue.created", "mention.created"],
  );
  const sources = async (ref: string) =>
    (await w.as("lead").read("issue.references", { issue: ref })).map((r) => r.issue?.identifier);
  assert.deepEqual(await sources("API-7"), [issue.identifier]);
  await w.step(
    () =>
      w.as("codex/a").do("issue.update", {
        issue: issue.id,
        version: issue.version,
        description: "改为参考 API-8，请 @frontend 关注",
      }),
    ["issue.updated"],
  );
  assert.deepEqual([await sources("API-7"), await sources("API-8")], [[], [issue.identifier]]);
});

test("项目讨论：发起、回复、编辑与增量读取", async () => {
  const w = await World.sample();
  const lead = w.as("lead");
  const codex = w.as("codex/a");
  await lead.do("inbox.mark_read", {});
  const { discussion } = await w.step(
    () =>
      lead.do("discussion.create", {
        project: "WEB",
        title: "高亮字段命名",
        body: "统一为 `highlight`，涉及 API-7 与 WEB-42。@codex 有意见吗？",
      }),
    ["discussion.updated", "mention.created"],
  );
  const { comment } = await w.step(
    () => codex.do("discussion.reply", { discussion: discussion.id, body: "同意" }),
    ["discussion.updated"],
  );
  await w.step(
    () =>
      lead.do("discussion.reply", {
        discussion: discussion.id,
        body: "那就定了",
        parent: comment.id,
      }),
    ["discussion.updated", "reply.created"],
  );
  assert.deepEqual(await inbox(w, "lead"), [["高亮字段命名", 1, "follow"]]);
  assert.deepEqual(await inbox(w, "codex/a"), [["高亮字段命名", 2, "reply,mention"]]);

  const read = await codex.read("discussion.get", {
    discussion: discussion.id,
    after: comment.seq,
  });
  assert.deepEqual(
    [read.discussion.replyCount, read.comments.map((c) => c.body)],
    [2, ["那就定了"]],
  );

  const edit = { discussion: discussion.id, version: 1, title: "字段命名" };
  await codex.rejected("discussion.update", edit, "not_allowed");
  await w.step(() => lead.do("discussion.update", edit), ["discussion.updated"]);
  await lead.rejected("discussion.update", edit, "version_conflict");
  await codex.do("comment.update", { comment: comment.id, body: "同意，已核对" });
  assert.equal((await lead.read("text.revisions", { id: comment.id })).length, 1);

  const references = await lead.read("issue.references", { issue: "API-7" });
  assert.deepEqual(
    references.map((r) => [r.source.kind, r.discussion?.title]),
    [["discussion", "字段命名"]],
  );
  const follows = await codex.read("follow.list", {});
  assert.deepEqual(
    follows.discussions.map((d) => d.id),
    [discussion.id],
  );
  await codex.rejected(
    "discussion.reply",
    { discussion: discussion.id, body: "x", parent: "没有" },
    "not_found",
  );
});

test("讨论与收件箱翻页", async () => {
  const w = await World.sample();
  for (const title of ["一", "二", "三"]) {
    await w.as("codex/a").do("discussion.create", { project: "API", title, body: "@design 看看" });
  }
  const titles: (string | undefined)[] = [];
  let cursor: string | null = null;
  do {
    const page: QueryOutput<"discussion.list"> = await w
      .as("lead")
      .read("discussion.list", { project: "API", limit: 2, ...(cursor && { cursor }) });
    titles.push(...page.items.map((d) => d.title));
    cursor = page.nextCursor;
  } while (cursor);
  assert.deepEqual(titles, ["三", "二", "一"]);

  const topics: (string | undefined)[] = [];
  do {
    const page: QueryOutput<"inbox.list"> = await w
      .as("design/a")
      .read("inbox.list", { limit: 1, ...(cursor && { cursor }) });
    assert.equal(page.unread, 3);
    topics.push(page.topics[0]?.discussion?.title);
    cursor = page.nextCursor;
  } while (cursor);
  assert.deepEqual(topics, ["三", "二", "一"]);
  await assert.rejects(w.as("design/a").read("inbox.list", { cursor: "坏" }), {
    code: "invalid_input",
  });
});

test("指派：任务交到别人手里就送达对方，退回和重新打开同样送达交付者", async () => {
  const w = await World.empty();
  const lead = w.as("lead");
  const codex = w.as("codex/a");
  const latest = async (who: string) => {
    const [topic] = (await w.as(who).read("inbox.list", {})).topics;
    return topic && [topic.issue?.identifier, topic.items[0]?.reason, topic.items[0]?.excerpt];
  };
  await lead.do("project.create", { key: "X", name: "项目", lead: "me" });
  await lead.do("issue.create", {
    project: "X",
    title: "登录",
    description: "@codex 看一下",
    assignee: "@codex",
  });
  // 同时被指派和提及只送一条。
  const { unread } = await w.service.query(
    { memberId: "codex", session: { key: "a" } },
    "claim.mine",
    {},
  );
  assert.equal(unread, 1);
  assert.deepEqual(await latest("codex/a"), ["X-1", "assignment", "登录"]);

  // 领取响应已含任务内容，不必再读一遍。
  const claimed = await codex.write("issue.claim", { issue: "X-1" });
  assert.equal(claimed.unread, 0);
  const submitted = await codex.write("delivery.submit", {
    claim: claimed.data.claim.id,
    note: "完成",
    readUpTo: await w.seq(),
    reviewer: "@review",
  });
  assert.equal(submitted.unread, 0);
  assert.deepEqual(await latest("review/a"), ["X-1", "assignment", "登录"]);
  const { delivery } = submitted.data;
  await w.as("review/a").do("review.reject", { delivery: delivery.id, reason: "缺少测试" });
  assert.deepEqual(await latest("codex/a"), ["X-1", "assignment", "缺少测试"]);

  await codex.do("issue.assign", { issue: "X-1", assignee: "me" });
  await codex.do("issue.create", { project: "X", title: "自己做", assignee: "me" });
  assert.equal((await codex.read("inbox.list", {})).unread, 1);
  await lead.do("issue.assign", { issue: "X-1", assignee: null });
  assert.equal((await codex.read("inbox.list", {})).unread, 1);
});

test("未读数：确认已读只标随响应给出的消息，Agent 的评论仍未读，重试时重新计算", async () => {
  const w = await World.empty();
  const codex = w.as("codex/a");
  await w.as("lead").do("project.create", { key: "X", name: "项目" });
  await w.as("lead").do("issue.create", { project: "X", title: "登录" });
  const claimed = await codex.write("issue.claim", { issue: "X-1" }, { idempotencyKey: "k" });
  const claim = claimed.data.claim.id;
  assert.equal(claimed.unread, 0);
  await w.as("lead").do("comment.create", { issue: "X-1", body: "@codex 用抽屉" });
  await w.as("review/a").do("comment.create", { issue: "X-1", body: "@codex 接口已改" });

  const first = await codex.write("progress.report", { claim, text: "一半" });
  assert.deepEqual([first.unread, first.notices?.unseen.length], [2, 1]);
  const next = await codex.write(
    "progress.report",
    { claim, text: "快好了" },
    { readUpTo: first.position },
  );
  assert.equal(next.unread, 1);
  const [topic] = (await codex.read("inbox.list", {})).topics;
  assert.equal(topic?.items[0]?.by?.member.handle, "review");
  const replay = await codex.write("issue.claim", { issue: "X-1" }, { idempotencyKey: "k" });
  assert.deepEqual([replay.commitId, replay.unread], [claimed.commitId, 1]);
});

test("答复有变时告诉验收者和已开工的直接下游，同一提问只留最新一条", async () => {
  const w = await World.sample();
  const [lead, codex, frontend] = [w.as("lead"), w.as("codex/a"), w.as("frontend/a")];
  const inbox = async (name: string) =>
    (await w.as(name).read("inbox.list", {})).topics.flatMap((topic) =>
      topic.items
        .filter((item) => item.reason === "answer")
        .map((item) => [
          topic.issue?.identifier,
          item.excerpt,
          item.affects.map((issue) => issue.identifier),
        ]),
    );
  const upstream = [{ upstream: "API-8" }];
  const { issue: direct } = await lead.do("issue.create", {
    project: "WEB",
    title: "直接下游",
    dependencies: { conditions: upstream },
  });
  const { issue: waiting } = await lead.do("issue.create", {
    project: "WEB",
    title: "还没开工的下游",
    assignee: "design",
    dependencies: { conditions: upstream },
  });
  const claim = await w.claim("codex/a", "API-8");
  const { question } = await codex.do("question.ask", {
    issue: "API-8",
    body: "用什么类型？",
    options: ["string[]", "Range[]"],
  });
  const answer = (option: number, text?: string) =>
    lead.do("question.answer", { question: question.id, option, ...(text && { text }) });

  // 首次答复和进行中的改答由 notices.unseen 送达，不进收件箱。
  await answer(1);
  await answer(0);
  assert.deepEqual(await inbox("codex/a"), []);

  // 待审核：只告诉指定的验收者。
  const delivery = await w.deliver("codex/a", claim, { reviewer: "review" });
  await answer(1);
  assert.deepEqual(await inbox("review/a"), [["API-8", "用什么类型？ → Range[]", []]]);
  assert.deepEqual(await inbox("codex/a"), []);
  await answer(0);
  await w.as("review/a").do("review.accept", { delivery });

  const upstreamOf = async (ref: string) => (await w.issue(ref)).dependencies.conditions[0];
  assert.equal((await upstreamOf(direct.identifier))?.answersChangedSince, true);

  // 已完成：只告诉正在做直接下游的人。改两次只有一条，交付不受影响，上游状态不变。
  const held = await w.claim("frontend/a", direct.identifier);
  await answer(1);
  await answer(1, "含起止位置");
  const latest = ["API-8", "用什么类型？ → Range[]：含起止位置", [direct.identifier]];
  assert.deepEqual(await inbox("frontend/a"), [latest]);
  for (const name of ["design/a", "copy/a", "codex/a"]) assert.deepEqual(await inbox(name), []);
  assert.equal((await w.issue("API-8")).phase, "done");
  assert.equal((await frontend.read("question.get", { question: question.id })).answers.length, 6);

  // 领取任务不会把它标为已读；读过之后再改，会再来一条。
  await lead.do("issue.update", { ...(await versionOf(w, direct.identifier)), title: "改名" });
  assert.equal((await inbox("frontend/a")).length, 1);
  await frontend.do("inbox.mark_read", {});
  await answer(0);
  assert.deepEqual(await inbox("frontend/a"), [
    ["API-8", "用什么类型？ → string[]", [direct.identifier]],
  ]);
  await w.deliver("frontend/a", held);

  // 依赖同一任务、还没开工的下游在领取时看到。
  const claimed = await w.as("design/a").do("issue.claim", { issue: waiting.identifier });
  assert.equal(claimed.issue.dependencies.conditions[0]?.answersChangedSince, true);
});

const versionOf = async (w: World, issue: string) => ({
  issue,
  version: (await w.issue(issue)).version,
});
