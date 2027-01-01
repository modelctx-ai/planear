import assert from "node:assert/strict";
import { test } from "node:test";
import { World } from "./world.ts";

const say = async (w: World, who: string, issue: string, body: string, parent?: string) =>
  (await w.as(who).do("comment.create", { issue, body, ...(parent && { parent }) })).comment;

const inbox = async (w: World, who: string, extra = {}) =>
  w.as(who).read("inbox.list", { unreadOnly: false, ...extra });

test("话题：解决、指明回复，再有回复时恢复", async () => {
  const w = await World.sample();
  const top = await say(w, "lead", "WEB-45", "按钮不居中");
  const reply = await say(w, "codex/a", "WEB-45", "已改", top.id);
  const nested = await say(w, "review/a", "WEB-45", "确认", reply.id);
  const facts = await w
    .as("lead")
    .rejected("comment.resolve", { comment: nested.id }, "invalid_input");
  assert.deepEqual(facts.candidates, [top.id]);
  const other = await say(w, "lead", "WEB-45", "另一件事");
  await w
    .as("lead")
    .rejected("comment.resolve", { comment: top.id, reply: other.id }, "invalid_input");

  const input = { comment: top.id, reply: nested.id };
  const { comment } = await w.step(
    () => w.as("codex/a").do("comment.resolve", input),
    ["comment.resolved"],
  );
  assert.equal(comment?.resolved?.replyId, nested.id);
  assert.equal(comment?.resolved?.by.member.handle, "codex");
  await w.step(() => w.as("codex/a").do("comment.resolve", input), []);

  await w.step(
    () => w.as("lead").do("comment.create", { issue: "WEB-45", body: "还是歪", parent: reply.id }),
    ["comment.created", "comment.resolved", "reply.created"],
  );
  const [first] = await w.as("lead").read("comment.list", { issue: "WEB-45" });
  assert.equal(first?.resolved, null);
});

test("删除评论：有回复时留空位，最后一条回复删除后空位消失，引用和消息一并清除", async () => {
  const w = await World.sample();
  const top = await say(w, "lead", "WEB-45", "请 @codex 参考 WEB-42");
  await w
    .as("lead")
    .do("comment.update", { comment: top.id, body: "请 @codex 参考 WEB-42 的做法" });
  const reply = await say(w, "codex/a", "WEB-45", "好", top.id);
  await w.as("codex/a").do("reaction.set", { target: top.id, emoji: "👍" });
  await w.as("codex/a").rejected("comment.delete", { comment: top.id }, "not_allowed");
  assert.equal((await inbox(w, "codex/a")).topics[0]?.unread, 1);

  await w.step(() => w.as("lead").do("comment.delete", { comment: top.id }), ["comment.deleted"]);
  const [placeholder, kept] = await w.as("lead").read("comment.list", { issue: "WEB-45" });
  assert.deepEqual(
    [placeholder?.deleted, placeholder?.body, placeholder?.reactions, kept?.id],
    [true, "", [], reply.id],
  );
  assert.deepEqual((await w.issue("WEB-45")).humanComments, []);
  assert.deepEqual(await w.as("lead").read("issue.references", { issue: "WEB-42" }), []);
  assert.deepEqual(await w.as("lead").read("text.revisions", { id: top.id }), []);
  assert.equal((await inbox(w, "codex/a")).unread, 0);
  await w.as("lead").rejected("comment.update", { comment: top.id, body: "改" }, "not_found");
  await w.as("lead").rejected("comment.delete", { comment: top.id }, "not_found");

  await w.as("codex/a").do("comment.delete", { comment: reply.id });
  assert.deepEqual(await w.as("lead").read("comment.list", { issue: "WEB-45" }), []);
});

test("人删除 Agent 读过的评论算撤回要求；没读过的不再提示", async () => {
  const w = await World.sample();
  const read = await say(w, "lead", "WEB-45", "改成红色");
  const claim = await w.claim("codex/a", "WEB-45");
  const unread = await say(w, "lead", "WEB-45", "再加个阴影");
  await w.as("lead").do("comment.delete", { comment: unread.id });
  await w.as("lead").do("comment.delete", { comment: read.id });
  const { notices } = await w.as("codex/a").write("progress.report", { claim, text: "继续" });
  assert.deepEqual(
    notices?.unseen.map((u) => u.content),
    [{ commentId: read.id, deleted: true }],
  );
});

test("表情：可加在描述、评论、讨论和回复上，不算新的输入", async () => {
  const w = await World.sample();
  const claim = await w.claim("codex/a", "WEB-45");
  const own = await say(w, "codex/a", "WEB-45", "先改菜单");
  const react = (who: string, target: string, emoji: string, on = true) =>
    w.as(who).do("reaction.set", { target, emoji, on });
  await w.step(() => react("lead", own.id, "👍"), ["reaction.updated"]);
  await w.step(() => react("lead", own.id, "👍"), []);
  await react("review/a", own.id, "👍");
  const { reactions } = await react("review/a", own.id, "👨‍👩‍👧");
  assert.deepEqual(
    reactions.map((r) => [r.emoji, r.members.map((m) => m.handle)]),
    [
      ["👍", ["lead", "review"]],
      ["👨‍👩‍👧", ["review"]],
    ],
  );
  assert.deepEqual((await react("review/a", own.id, "👨‍👩‍👧", false)).reactions.length, 1);
  const { notices } = await w.as("codex/a").write("progress.report", { claim, text: "继续" });
  assert.deepEqual(notices?.unseen, []);

  await react("lead", "WEB-45", "🚀");
  assert.equal((await w.issue("WEB-45")).reactions[0]?.emoji, "🚀");
  const { discussion } = await w
    .as("lead")
    .do("discussion.create", { project: "WEB", title: "选型", body: "用哪个？" });
  await react("codex/a", discussion.id, "👀");
  const { comment } = await w
    .as("codex/a")
    .do("discussion.reply", { discussion: discussion.id, body: "甲" });
  await react("lead", comment.id, "✅");
  const thread = await w.as("lead").read("discussion.get", { discussion: discussion.id });
  assert.deepEqual(
    [thread.discussion.reactions[0]?.emoji, thread.comments[0]?.reactions[0]?.emoji],
    ["👀", "✅"],
  );
  for (const emoji of ["好", "👍👍", "1", ""]) {
    await w.as("lead").rejected("reaction.set", { target: own.id, emoji }, "invalid_input");
  }
});

test("讨论的回复同样可以解决和删除", async () => {
  const w = await World.sample();
  const { discussion } = await w
    .as("lead")
    .do("discussion.create", { project: "WEB", title: "选型", body: "用哪个？" });
  const reply = async (who: string, body: string, parent?: string) =>
    (
      await w
        .as(who)
        .do("discussion.reply", { discussion: discussion.id, body, ...(parent && { parent }) })
    ).comment;
  const top = await reply("codex/a", "甲");
  const child = await reply("lead", "同意", top.id);
  await w.as("lead").do("comment.resolve", { comment: top.id, reply: child.id });
  const read = async () => {
    const thread = await w.as("lead").read("discussion.get", { discussion: discussion.id });
    return [
      thread.discussion.replyCount,
      thread.comments.map((c) => [c.resolved !== null, c.deleted]),
    ];
  };
  assert.deepEqual(await read(), [
    2,
    [
      [true, false],
      [false, false],
    ],
  ]);
  await reply("review/a", "也可以乙", top.id);
  await w.as("codex/a").do("comment.delete", { comment: top.id });
  assert.deepEqual(await read(), [
    2,
    [
      [false, true],
      [false, false],
      [false, false],
    ],
  ]);
});

test("收件箱：标回未读、稍后提醒、移除", async () => {
  const w = await World.sample();
  await say(w, "lead", "WEB-45", "@codex 看一下");
  const codex = w.as("codex/a");
  const items = async (extra = {}) =>
    (await inbox(w, "codex/a", extra)).topics.flatMap((t) => t.items);
  const [item] = await items();
  assert.ok(item);
  const one = { items: [item.id] };
  await codex.do("inbox.mark_read", {});
  assert.equal((await inbox(w, "codex/a")).unread, 0);
  assert.equal((await codex.do("inbox.mark_unread", one)).marked, 1);
  assert.equal((await inbox(w, "codex/a")).unread, 1);

  const at = (hours: number) => new Date(w.clock + hours * 3_600_000).toISOString();
  await codex.rejected("inbox.snooze", { ...one, until: at(-1) }, "invalid_input");
  await codex.do("inbox.snooze", { ...one, until: at(2) });
  assert.equal((await inbox(w, "codex/a")).unread, 0);
  assert.deepEqual([(await items()).length, (await items({ snoozed: true })).length], [0, 1]);
  // 全部标已读不影响还没显示的。
  assert.equal((await codex.do("inbox.mark_read", {})).marked, 0);
  w.clock += 3 * 3_600_000;
  assert.equal((await inbox(w, "codex/a")).unread, 1);

  // 同一话题有新消息时提前出现。
  await codex.do("inbox.snooze", { ...one, until: at(5) });
  await say(w, "lead", "WEB-45", "@codex 再看一下");
  assert.equal((await items()).length, 2);

  assert.equal((await codex.do("inbox.remove", one)).removed, 1);
  assert.equal((await items()).length, 1);
  assert.equal((await codex.do("inbox.restore", one)).restored, 1);
  assert.equal((await items()).length, 2);
  assert.deepEqual((await codex.do("inbox.remove", one)).items, one.items);
  await codex.do("inbox.mark_read", {});
  assert.equal((await codex.do("inbox.remove", { allRead: true })).removed, 1);
  assert.deepEqual(await items(), []);
  await codex.rejected("inbox.remove", {}, "invalid_input");
  // 他人的消息不受影响。
  const [mine] = (await inbox(w, "lead")).topics.flatMap((t) => t.items);
  assert.ok(mine);
  assert.equal((await codex.do("inbox.remove", { items: [mine.id] })).removed, 0);
  assert.equal((await codex.do("inbox.restore", { items: [mine.id] })).restored, 0);
  assert.ok((await inbox(w, "lead")).topics.length > 0);
});

test("项目动态：同步健康度和现状，通知负责人，旧动态保留", async () => {
  const w = await World.sample();
  const codex = w.as("codex/a");
  const { update } = await w.step(
    () =>
      codex.do("project_update.create", {
        project: "WEB",
        health: "at_risk",
        progress: "等接口",
        body: "WEB-42 被卡住，@review 帮忙看看",
      }),
    ["project_update.updated", "project.updated", "mention.created"],
  );
  const project = await w.as("lead").read("project.get", { project: "WEB" });
  assert.deepEqual(
    [project.health, project.progress, project.lastUpdateAt],
    ["at_risk", "等接口", update.createdAt],
  );
  const [topic] = (await inbox(w, "lead", { unreadOnly: true })).topics;
  assert.deepEqual([topic?.projectUpdate?.id, topic?.items[0]?.reason], [update.id, "update"]);
  assert.equal((await inbox(w, "review/a")).topics[0]?.items[0]?.reason, "mention");
  const [reference] = await w.as("lead").read("issue.references", { issue: "WEB-42" });
  assert.equal(reference?.projectUpdate?.id, update.id);

  // 健康度不变时只记动态。
  await w.step(
    () => codex.do("project_update.create", { project: "WEB", health: "at_risk", body: "仍在等" }),
    ["project_update.updated"],
  );
  const { items } = await w.as("lead").read("project_update.list", { project: "WEB" });
  assert.deepEqual(
    items.map((i) => [i.body.slice(0, 3), i.progress]),
    [
      ["仍在等", "等接口"],
      ["WEB", "等接口"],
    ],
  );
  const change = { update: update.id, body: "WEB-42 已恢复" };
  await w.as("lead").rejected("project_update.update", change, "not_allowed");
  assert.ok((await codex.do("project_update.update", change)).update.editedAt);
  await codex.do("project_update.delete", { update: update.id });
  assert.equal((await w.as("lead").read("project.get", { project: "WEB" })).health, "at_risk");
  assert.ok((await inbox(w, "review/a")).topics.every((topic) => !topic.projectUpdate));
});

test("搜索：编号最前，其次标题，再按最近活动；跨各类内容", async () => {
  const w = await World.sample();
  const lead = w.as("lead");
  await say(w, "codex/a", "WEB-45", `${"铺垫".repeat(60)}高亮颜色要统一`);
  await lead.do("document.create", { project: "WEB", title: "高亮规范", body: "统一颜色" });
  await lead.do("discussion.create", { project: "API", title: "字段命名", body: "高亮字段叫什么" });
  const search = async (query: string, extra = {}) =>
    (await lead.read("search", { query, ...extra })).map((h) => `${h.kind} ${h.title}`);
  assert.deepEqual(await search("高亮"), [
    "document 高亮规范",
    "issue 验收高亮字段",
    "issue 接入搜索结果高亮",
    "discussion 字段命名",
    "comment 修复移动端菜单",
  ]);
  assert.deepEqual(await search("高亮 颜色"), ["document 高亮规范", "comment 修复移动端菜单"]);
  assert.deepEqual(await search("高亮", { project: "API" }), [
    "issue 验收高亮字段",
    "discussion 字段命名",
  ]);
  assert.deepEqual(await search("web-42"), ["issue 接入搜索结果高亮"]);
  assert.deepEqual(await search("100%"), []);
  const [hit] = await lead.read("search", { query: "高亮颜色", kinds: ["comment"] });
  assert.equal(hit?.issue?.identifier, "WEB-45");
  assert.match(hit?.excerpt ?? "", /^….*高亮颜色要统一$/);
  assert.deepEqual(await search("web", { kinds: ["project"] }), ["project 搜索改版"]);
});

test("只知道字段名时，一次搜索就能分清最新答复、已验收的交付和评论里的提议", async () => {
  const w = await World.sample();
  const [lead, codex, review] = [w.as("lead"), w.as("codex/a"), w.as("review/a")];
  const field = "highlight_ranges";
  const search = async (query = field, extra = {}) => lead.read("search", { query, ...extra });
  const ask = async (issue: string) =>
    (
      await codex.do("question.ask", {
        issue,
        body: `${field} 用什么类型？`,
        options: ["string[]", "Range[]"],
      })
    ).question.id;
  const deliver = (claim: string) =>
    w.deliver("codex/a", claim, { note: "字段已按约定实现", result: { [field]: "string[]" } });

  const claim = await w.claim("codex/a", "API-8");
  const question = await ask("API-8");
  const [open] = await search();
  assert.deepEqual(open?.answer, { state: "open", version: null, text: null });
  assert.deepEqual(open?.missing, ["answer", "accepted_delivery"]);

  // 第一次交付被退回，重新交付后通过。
  await lead.do("question.answer", { question, option: 0 });
  const rejected = await deliver(claim);
  await review.do("review.reject", { delivery: rejected, reason: "缺少测试" });
  const again = await search(field, { kinds: ["delivery"] });
  assert.deepEqual(
    again.map((h) => [h.delivery?.state, h.delivery?.effective, h.missing]),
    [["rejected", false, ["accepted_delivery"]]],
  );
  const accepted = await deliver(await w.claim("codex/a", "API-8"));
  await review.do("review.accept", { delivery: accepted });
  assert.equal((await search())[0]?.delivery?.answersChangedSince, false);

  await lead.do("question.answer", { question, option: 1, text: "含起止位置" });
  await codex.do("comment.create", { issue: "API-8", body: `${field} 改用 JSON 吧` });
  const hits = await search();
  assert.deepEqual(
    hits.map((h) => [h.kind, h.issue?.identifier, h.delivery?.number, h.delivery?.effective]),
    [
      ["question", "API-8", 2, true],
      ["delivery", "API-8", 2, true],
      ["delivery", "API-8", 1, false],
      ["comment", "API-8", undefined, undefined],
    ],
  );
  assert.deepEqual(hits[0]?.answer, {
    state: "answered",
    version: 2,
    text: "Range[]：含起止位置",
  });
  assert.deepEqual([hits[0]?.id, hits[1]?.id], [question, accepted]);
  assert.equal(hits[0]?.delivery?.answersChangedSince, true);
  assert.equal(hits[1]?.delivery?.answersChangedSince, true);
  assert.match(hits[1]?.excerpt ?? "", /highlight_ranges: "string\[\]"/);
  assert.deepEqual(hits[0]?.missing, []);

  // 搜旧答复的写法，给出的仍是当前答复。
  const [old] = await search(`${field} string[]`, { kinds: ["question"] });
  assert.equal(old?.answer?.version, 2);

  // 提到字段名的评论再多，也不会把正式结论挤出去。
  for (let i = 0; i < 100; i++)
    await codex.do("comment.create", { issue: "API-8", body: `${field} 闲聊 ${i}` });
  const crowded = await search(field, { limit: 2 });
  assert.deepEqual(
    crowded.map((h) => h.id),
    [question, accepted],
  );

  // 重新打开后没有生效的结果；撤回的提问搜不到。
  await lead.do("issue.reopen", { issue: "API-8", reason: "改类型" });
  const [reopened] = await search();
  assert.deepEqual([reopened?.delivery, reopened?.missing], [null, ["accepted_delivery"]]);
  await codex.do("question.withdraw", { question: await ask("API-7") });
  assert.ok((await search()).every((h) => h.issue?.identifier === "API-8"));
});
