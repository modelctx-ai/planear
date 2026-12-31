import assert from "node:assert/strict";
import { test } from "node:test";
import { World } from "./world.ts";

// 场景编号与步骤对应 docs/simulations.md。

test("S01 人派活，Agent 接手", async () => {
  const w = await World.sample();
  await w.step(
    () => w.as("lead").do("issue.assign", { issue: "API-8", assignee: "@codex" }),
    ["issue.assigned"],
  );
  const assigned = await w.issue("API-8");
  assert.equal(assigned.unattendedSince, new Date(w.clock).toISOString());
  assert.deepEqual(await w.view("unattended"), ["API-8"]);
  await w.as("frontend/a").rejected("issue.claim", { issue: "API-8" }, "assigned_to_other");
  await w.step(() => w.claim("codex/a", "API-8"), ["claim.created", "-API-8"]);
  const claimed = await w.issue("API-8");
  assert.equal(claimed.phase, "in_progress");
  assert.equal(claimed.claim?.session.key, "a");
  assert.equal(claimed.unattendedSince, null);
});

test("S02 Agent 发现新工作", async () => {
  const w = await World.sample();
  const codex = w.as("codex/a");
  await w.step(() => w.claim("codex/a", "WEB-45"), ["claim.created", "-WEB-45"]);
  const { issue } = await w.step(
    () => codex.do("issue.create", { project: "WEB", title: "菜单埋点", discoveredFrom: "WEB-45" }),
    ["issue.created", "+WEB-46"],
  );
  assert.equal(issue.identifier, "WEB-46");
  assert.equal((await w.issue("WEB-46")).discoveredFrom?.identifier, "WEB-45");
  assert.equal(await w.progress("WEB"), "1/5");
});

test("S03 两个会话抢同一条", async () => {
  const w = await World.sample();
  const next = (session: string) => () => w.as(session).do("issue.claim_next", {});
  const first = await w.step(next("codex/a"), ["claim.created", "-WEB-45"]);
  assert.equal(first?.issue.identifier, "WEB-45");
  const second = await w.step(next("codex/b"), ["claim.created", "-API-8"]);
  assert.equal(second?.issue.identifier, "API-8");
  assert.equal(await w.step(next("codex/c"), []), null);
  const facts = await w
    .as("codex/b")
    .rejected("issue.claim", { issue: "WEB-45" }, "already_claimed");
  assert.partialDeepStrictEqual(facts, { holder: { session: { key: "a" }, mine: false } });

  const race = await World.sample();
  const results = await Promise.all(
    ["a", "b", "c"].map((s) => race.as(`codex/${s}`).do("issue.claim_next", {})),
  );
  assert.deepEqual(results.map((r) => r?.issue.identifier).toSorted(), [
    "API-8",
    "WEB-45",
    undefined,
  ]);
});

test("S04 领取成功但响应丢失", async () => {
  const w = await World.sample();
  const key = { idempotencyKey: "claim-1" };
  const claim = () => w.as("codex/a").write("issue.claim", { issue: "API-8" }, key);
  const first = await w.step(claim, ["claim.created", "-API-8"]);
  assert.deepEqual(await w.step(claim, []), first);
  await w.as("codex/a").rejected("issue.claim", { issue: "WEB-45" }, "idempotency_conflict", key);
  await w.as("codex/b").rejected("issue.claim", { issue: "API-8" }, "idempotency_conflict", key);
});

test("S05 领取被阻塞的任务", async () => {
  const w = await World.sample();
  const facts = await w.as("frontend/a").rejected("issue.claim", { issue: "WEB-42" }, "blocked");
  assert.partialDeepStrictEqual(facts, {
    conditions: [{ upstream: { identifier: "API-7" }, reason: "not_done" }],
  });
  const input = { issue: "WEB-42", startBlockedReason: "先写样式" };
  const { claim, issue } = await w.step(
    () => w.as("frontend/a").do("issue.claim", input),
    ["claim.created"],
  );
  assert.equal(claim.blockedReason, "先写样式");
  assert.equal(issue.blocked, true);
});

test("S06 人中途补充要求", async () => {
  const w = await World.sample();
  const codex = w.as("codex/a");
  const start = await codex.write("issue.claim", { issue: "API-8" });
  const claim = start.data.claim.id;
  await w.step(
    () => codex.do("progress.report", { claim, text: "正在梳理现有错误码" }),
    ["progress.reported"],
  );
  assert.equal((await w.issue("API-8")).progress?.text, "正在梳理现有错误码");
  const body = "保留旧错误码一个版本";
  await w.step(
    () => w.as("lead").do("comment.create", { issue: "API-8", body }),
    ["comment.created"],
  );
  const facts = await codex.rejected(
    "delivery.submit",
    { claim, readUpTo: start.position, note: "完成" },
    "unseen_changes",
  );
  assert.partialDeepStrictEqual(facts, { unseen: [{ type: "comment", content: { body } }] });

  // 下一次汇报就会带上未读评论，确认后不再出现。
  const report = await codex.write("progress.report", { claim, text: "补做兼容" });
  assert.equal(report.notices?.unseen.length, 1);
  const again = await codex.write(
    "progress.report",
    { claim, text: "兼容完成" },
    { readUpTo: report.position },
  );
  assert.deepEqual(again.notices?.unseen, []);
  await codex.rejected(
    "delivery.submit",
    { claim, readUpTo: again.position + 100, note: "完成" },
    "invalid_input",
  );
  const input = { claim, readUpTo: again.position, note: "完成" };
  await w.step(
    () => codex.do("delivery.submit", input),
    ["claim.ended delivered", "delivery.submitted"],
  );
  assert.equal((await w.issue("API-8")).phase, "in_review");
});

test("S06 其他人修改描述也要先读", async () => {
  const w = await World.sample();
  const { data, position } = await w.as("codex/a").write("issue.claim", { issue: "API-8" });
  const { version } = data.issue;
  await w.as("codex/b").do("issue.update", { issue: "API-8", version, description: "新描述" });
  await w.as("codex/b").do("comment.create", { issue: "API-8", body: "Agent 的评论不拦交付" });
  const input = { claim: data.claim.id, readUpTo: position, note: "完成" };
  const facts = await w.as("codex/a").rejected("delivery.submit", input, "unseen_changes");
  assert.partialDeepStrictEqual(facts, {
    unseen: [{ type: "edit", content: { description: "新描述" } }],
  });
});

const ask = {
  issue: "API-8",
  body: "用数字还是字符串？",
  options: ["数字", "字符串"],
  recommended: 1,
  blocking: true,
};

test("S07 提问后原会话继续", async () => {
  const w = await World.sample();
  const codex = w.as("codex/a");
  const claim = await w.claim("codex/a", "API-8");
  const { question } = await w.step(() => codex.do("question.ask", ask), ["question.opened"]);
  assert.equal(question.addressee?.handle, "lead");
  assert.deepEqual(await w.view("open_question"), ["API-8", "WEB-43"]);
  const input = { claim, readUpTo: await w.seq(), note: "完成" };
  await codex.rejected("delivery.submit", input, "question_open");
  await codex.rejected("question.answer", { question: question.id, option: 1 }, "human_required");
  await w
    .as("lead")
    .rejected("question.answer", { question: question.id, option: 2 }, "invalid_input");
  await w.step(
    () => w.as("lead").do("question.answer", { question: question.id, option: 1 }),
    ["question.answered"],
  );
  assert.deepEqual(await w.view("open_question"), ["WEB-43"]);
  await codex.rejected("delivery.submit", input, "unseen_changes");
  await w.step(() => w.deliver("codex/a", claim), ["claim.ended delivered", "delivery.submitted"]);
});

test("查询与不带 notices 的写操作不会越过没看过的人的输入", async () => {
  const w = await World.sample();
  const claim = await w.claim("codex/a", "API-8");
  const { question } = await w.as("codex/a").do("question.ask", ask);
  await w.as("lead").do("question.answer", { question: question.id, option: 1 });
  const answered = await w.seq();
  const codex = { memberId: "codex", session: { key: "a" } };
  const position = async () =>
    (await w.service.query(codex, "question.get", { question: question.id })).position;
  assert.equal(await position(), answered, "已带出答复，可以确认到答复为止");

  await w.as("lead").do("comment.create", { issue: "API-8", body: "空列表也要处理" });
  assert.equal(await position(), answered, "评论没有带出，停在它之前");
  const other = await w.as("codex/a").write("issue.create", { project: "API", title: "另一件事" });
  assert.equal(other.notices, null);
  assert.ok(other.position <= answered);
  const facts = await w
    .as("codex/a")
    .rejected(
      "delivery.submit",
      { claim, readUpTo: await position(), note: "完成" },
      "unseen_changes",
    );
  assert.partialDeepStrictEqual(facts, { unseen: [{ type: "comment" }] });

  const detail = await w.service.query(codex, "issue.get", { issue: "API-8" });
  assert.equal(detail.position, await w.seq(), "详情已含全部评论");
  await w
    .as("codex/a")
    .do("delivery.submit", { claim, readUpTo: detail.position, note: "已处理空列表" });
});

test("领取响应带出项目说明和下游等待的结果", async () => {
  const w = await World.empty();
  const lead = w.as("lead");
  await lead.do("project.create", { key: "WEB", name: "网页", description: "代码在 ~/web" });
  await lead.do("issue.create", { project: "WEB", title: "接口" });
  const conditions = [{ upstream: "WEB-1", field: "unit", equals: "cent" }];
  await lead.do("issue.create", { project: "WEB", title: "页面", dependencies: { conditions } });
  await lead.do("issue.create", {
    project: "WEB",
    title: "文档",
    dependencies: { conditions: [{ upstream: "WEB-1" }] },
  });
  const { project, issue } = await w.as("codex/a").do("issue.claim", { issue: "WEB-1" });
  assert.equal(project.description, "代码在 ~/web");
  assert.deepEqual(
    issue.dependents.map((d) => [d.identifier, d.awaits]),
    [
      ["WEB-2", [{ field: "unit", equals: "cent" }]],
      ["WEB-3", []],
    ],
  );
});

test("S08 提问后会话退出，由新会话接上", async () => {
  const w = await World.sample();
  const claim = await w.claim("codex/a", "API-8");
  const { question } = await w.as("codex/a").do("question.ask", ask);
  const release = { claim, note: "已列出全部错误码" };
  await w.step(() => w.as("codex/a").do("claim.release", release), ["claim.ended released"]);
  await w.as("codex/b").rejected("issue.claim", { issue: "API-8" }, "blocked");
  w.clock += 5 * 3600_000;
  await w.step(
    () => w.as("lead").do("question.answer", { question: question.id, option: 1 }),
    ["question.answered", "+API-8"],
  );
  assert.equal((await w.issue("API-8")).unattendedSince, new Date(w.clock).toISOString());
  const { issue } = await w.step(
    () => w.as("codex/b").do("issue.claim", { issue: "API-8" }),
    ["claim.created", "-API-8"],
  );
  assert.equal(issue.questions[0]?.answers.at(-1)?.option, 1);
  assert.equal(issue.pastClaims[0]?.endNote, "已列出全部错误码");
});

test("S09 人改了答复", async () => {
  const w = await World.sample();
  const claim = await w.claim("codex/a", "API-8");
  const { question } = await w.as("codex/a").do("question.ask", ask);
  const answer = (option: number) => () =>
    w.as("lead").do("question.answer", { question: question.id, option });
  await w.step(answer(1), ["question.answered"]);
  const readUpTo = await w.seq();
  await w.step(answer(0), ["question.answered"]);
  const facts = await w
    .as("codex/a")
    .rejected("delivery.submit", { claim, readUpTo, note: "完成" }, "unseen_changes");
  assert.partialDeepStrictEqual(facts, { unseen: [{ type: "answer", content: { version: 2 } }] });

  const delivery = await w.deliver("codex/a", claim);
  assert.equal((await w.issue("API-8")).deliveries[0]?.answersChangedSince, false);
  await w.step(answer(1), ["question.answered"]);
  assert.equal((await w.issue("API-8")).deliveries[0]?.answersChangedSince, true);
  await w.as("lead").do("review.accept", { delivery });
  await w.step(answer(0), ["question.answered"]);
  const done = await w.issue("API-8");
  assert.equal(done.phase, "done");
  assert.equal(done.questions[0]?.answers.length, 4);
});

test("S10 做到一半发现要拆分", async () => {
  const w = await World.sample();
  const codex = w.as("codex/a");
  const claim = await w.claim("codex/a", "API-8");
  const child = { project: "API", parent: "API-8" };
  await w.step(async () => {
    await codex.do("issue.create", { ...child, title: "定义错误码" });
    await codex.do("issue.create", {
      ...child,
      title: "替换调用",
      dependencies: { conditions: [{ upstream: "API-9" }] },
    });
  }, ["issue.created", "issue.created", "+API-9"]);
  assert.equal(await w.progress("API"), "0/3");
  await w.step(
    () => codex.do("claim.release", { claim, note: "已拆分" }),
    ["claim.ended released", "+API-8"],
  );
  // claim_next 跳过仍有未结束子任务的父任务。
  await w.as("codex/c").do("issue.claim_next", { project: "WEB" });
  const next = await w.as("codex/b").do("issue.claim_next", {});
  assert.equal(next?.issue.identifier, "API-9");
  const delivery = await w.deliver("codex/b", next?.claim.id ?? "");
  await w.step(
    () => w.as("lead").do("review.accept", { delivery }),
    ["delivery.accepted", "issue.dependencies_changed 10", "+API-10"],
  );
  assert.equal(await w.progress("API"), "1/3");
  // 父任务可以指名领取并交付，响应列出未结束的子任务。
  const parent = await w.claim("codex/a", "API-8");
  const { unfinishedChildren } = await codex.do("delivery.submit", {
    claim: parent,
    readUpTo: await w.seq(),
    note: "先交付说明",
  });
  assert.deepEqual(unfinishedChildren, ["API-10"]);
});

test("S11 会话消失后又回来", async () => {
  const w = await World.sample();
  const old = await w.claim("codex/a", "API-8");
  w.clock += 2 * 3600_000;
  assert.deepEqual((await w.view("stalled")).includes("API-8"), false);
  w.clock += 1;
  assert.ok((await w.view("stalled")).includes("API-8"));
  assert.equal((await w.issue("API-8")).stalled, true);
  await w.step(
    () => w.as("codex/b").do("claim.takeover", { claim: old, reason: "a 已停滞" }),
    ["claim.ended taken_over", "claim.created"],
  );
  await w.as("codex/c").rejected("claim.takeover", { claim: old, reason: "也想接" }, "claim_lost");
  const facts = await w
    .as("codex/a")
    .rejected("delivery.submit", { claim: old, readUpTo: 0, note: "完成" }, "claim_lost");
  assert.partialDeepStrictEqual(facts, {
    reason: "taken_over",
    holder: { session: { key: "b" } },
  });
  await w.step(
    () => w.as("codex/a").do("comment.create", { issue: "API-8", body: "我的分支：feat/x" }),
    ["comment.created"],
  );
  // 不能拿别人仍有效的领取 ID 写入。
  const { claim } = await w.issue("API-8");
  await w
    .as("codex/a")
    .rejected("progress.report", { claim: claim?.id ?? "", text: "x" }, "claim_lost");
});

test("S12 人叫停或改派", async () => {
  const w = await World.sample();
  const claim = await w.claim("codex/a", "API-8");
  await w.as("codex/b").rejected("claim.revoke", { claim, reason: "停" }, "human_required");
  await w.step(
    () => w.as("lead").do("claim.revoke", { claim, reason: "先停一下" }),
    ["claim.ended revoked", "+API-8"],
  );
  assert.equal((await w.issue("API-8")).assignee?.handle, "codex");
  const second = await w.claim("codex/a", "API-8");
  await w.step(
    () => w.as("lead").do("issue.assign", { issue: "API-8", assignee: "review" }),
    ["issue.assigned", "claim.ended reassigned", "+API-8"],
  );
  const facts = await w
    .as("codex/a")
    .rejected("progress.report", { claim: second, text: "x" }, "claim_lost");
  assert.partialDeepStrictEqual(facts, { reason: "reassigned", holder: null });
  await w.as("codex/a").rejected("issue.claim", { issue: "API-8" }, "assigned_to_other");
  await w.claim("review/a", "API-8");
});

test("S13 取消正在等待答复的任务", async () => {
  const w = await World.sample();
  await w.claim("codex/a", "API-8");
  const { question } = await w.as("codex/a").do("question.ask", ask);
  await w.step(
    () => w.as("lead").do("issue.cancel", { issue: "API-8", reason: "不做了" }),
    ["claim.ended canceled", "question.withdrawn", "issue.updated"],
  );
  assert.deepEqual(await w.view("open_question"), ["WEB-43"]);
  await w
    .as("lead")
    .rejected("question.answer", { question: question.id, option: 1 }, "question_closed");
});

test("S14 验收通过，解锁下游", async () => {
  const w = await World.sample();
  const delivery = await w.pending("API-7");
  const accept = { delivery, result: { verdict: "pass" } };
  await w.step(
    () => w.as("review/a").do("review.accept", accept),
    ["delivery.accepted", "issue.dependencies_changed 42", "+WEB-42"],
  );
  assert.deepEqual(await w.view("unattended"), ["WEB-42"]);
  const { issue } = await w.step(
    () => w.as("frontend/a").do("issue.claim", { issue: "WEB-42" }),
    ["claim.created", "-WEB-42"],
  );
  assert.equal(issue.dependencies.conditions[0]?.actual, "pass");
});

test("S14 结论为不合格时下游仍被阻塞", async () => {
  const w = await World.sample();
  const accept = { delivery: await w.pending("API-7"), result: { verdict: "fail" } };
  await w.step(
    () => w.as("review/a").do("review.accept", accept),
    ["delivery.accepted", "issue.dependencies_changed 42"],
  );
  const [condition] = (await w.issue("WEB-42")).dependencies.conditions;
  assert.partialDeepStrictEqual(condition, {
    equals: "pass",
    actual: "fail",
    reason: "result_mismatch",
  });
  assert.equal((await w.issue("API-7")).phase, "done");
});

test("S15 退回后重做", async () => {
  const w = await World.sample();
  const claim = await w.claim("codex/a", "API-8");
  const delivery = await w.step(
    () => w.deliver("codex/a", claim, { reviewer: "lead" }),
    ["claim.ended delivered", "delivery.submitted"],
  );
  assert.equal((await w.issue("API-8")).assignee?.handle, "lead");
  const reject = { delivery, reason: "缺少迁移说明" };
  await w.step(() => w.as("lead").do("review.reject", reject), ["delivery.rejected", "+API-8"]);
  assert.equal((await w.issue("API-8")).assignee?.handle, "codex");
  const { claim: again, issue } = await w.as("codex/b").do("issue.claim", { issue: "API-8" });
  assert.equal(issue.deliveries[0]?.review?.note, "缺少迁移说明");
  await w.deliver("codex/b", again.id);
  assert.deepEqual(
    (await w.issue("API-8")).deliveries.map((d) => [d.number, d.state]),
    [
      [1, "rejected"],
      [2, "pending"],
    ],
  );
});

test("S16 Agent 试图自己验收", async () => {
  const w = await World.sample();
  const delivery = await w.deliver("codex/a", await w.claim("codex/a", "API-8"));
  await w.as("codex/a").rejected("review.accept", { delivery }, "self_review");
  const accepted = await w.as("codex/b").do("review.accept", { delivery });
  assert.equal(accepted.delivery.review?.by?.member.kind, "agent");

  const { version } = await w.as("lead").read("project.get", { project: "WEB" });
  const strict = { project: "WEB", version, reviewMode: "human" as const };
  await w.as("codex/b").rejected("project.update", strict, "human_required");
  await w.as("lead").do("project.update", strict);
  const second = await w.deliver("codex/a", await w.claim("codex/a", "WEB-45"));
  await w.as("codex/b").rejected("review.accept", { delivery: second }, "human_required");
  await w
    .as("codex/b")
    .rejected("review.reject", { delivery: second, reason: "x" }, "human_required");
  await w.as("lead").do("review.accept", { delivery: second });
});

test("S17 两人同时验收", async () => {
  const w = await World.sample();
  const delivery = await w.pending("API-7");
  const [accept, reject] = await Promise.allSettled([
    w.as("review/a").do("review.accept", { delivery }),
    w.as("lead").do("review.reject", { delivery, reason: "不同意" }),
  ]);
  // 经网络调用时先后不定，先提交者生效，后者得到已有结论。
  const verdict = accept.status === "fulfilled" ? "accepted" : "rejected";
  const late = verdict === "accepted" ? reject : accept;
  assert.ok(late.status === "rejected");
  assert.partialDeepStrictEqual(late.reason.toJSON(), {
    code: "delivery_closed",
    facts: { state: verdict, review: { verdict } },
  });
  assert.equal((await w.issue("API-7")).deliveries[0]?.state, verdict);
});

test("S18 交付后自己发现问题", async () => {
  const w = await World.sample();
  const claim = await w.claim("codex/a", "API-8");
  const delivery = await w.deliver("codex/a", claim, { reviewer: "lead" });
  await w.as("review/a").rejected("delivery.withdraw", { delivery }, "not_allowed");
  const { claim: renewed, issue } = await w.step(
    () => w.as("codex/a").do("delivery.withdraw", { delivery }),
    ["delivery.withdrawn", "claim.created"],
  );
  assert.equal(issue.phase, "in_progress");
  assert.equal(issue.assignee?.handle, "codex");
  const second = await w.deliver("codex/a", renewed.id);
  await w.as("lead").do("review.accept", { delivery: second });
  await w.as("codex/a").rejected("delivery.withdraw", { delivery: second }, "delivery_closed");
});

test("S19 上游重新打开", async () => {
  const w = await World.sample();
  const accept = { delivery: await w.pending("API-7"), result: { verdict: "pass" } };
  await w.as("review/a").do("review.accept", accept);
  const downstream = await w.claim("frontend/a", "WEB-42");
  await w.step(
    () => w.as("lead").do("issue.reopen", { issue: "API-7", reason: "字段有变" }),
    ["issue.updated", "issue.dependencies_changed 42", "+API-7"],
  );
  const reopened = await w.issue("API-7");
  assert.equal(reopened.assignee?.handle, "backend");
  assert.equal(reopened.result, null);
  const web42 = await w.issue("WEB-42");
  assert.deepEqual([web42.phase, web42.blocked], ["in_progress", true]);
  const { notices } = await w
    .as("frontend/a")
    .write("progress.report", { claim: downstream, text: "继续" });
  assert.equal(notices?.unmetDependencies[0]?.reason, "not_done");

  const again = await w.deliver("backend/b", await w.claim("backend/b", "API-7"));
  await w.step(
    () => w.as("review/a").do("review.accept", { delivery: again }),
    ["delivery.accepted", "issue.dependencies_changed 42"],
  );
  assert.equal((await w.issue("WEB-42")).dependencies.conditions[0]?.reason, "result_missing");
});

test("S20 人隔天查看", async () => {
  const w = await World.sample();
  await w.as("lead").do("issue.assign", { issue: "API-8", assignee: "codex" });
  w.clock += 24 * 3600_000;
  assert.deepEqual(await w.view("open_question"), ["WEB-43"]);
  assert.deepEqual(await w.view("unattended"), ["API-8"]);
  assert.deepEqual(await w.view("stalled"), ["WEB-40"]);
  const { items } = await w.as("lead").read("issue.list", {
    filter: { field: "pending_review", op: "is", value: true },
  });
  assert.deepEqual(items.map((i) => i.identifier).toSorted(), ["API-7", "WEB-43"]);
});

test("S21 Agent 新会话接续工作", async () => {
  const w = await World.sample();
  const old = await w.claim("codex/a", "API-8");
  await w.as("codex/a").do("progress.report", { claim: old, text: "完成一半" });
  await w.as("lead").do("comment.create", { issue: "API-8", body: "注意兼容" });
  const fresh = w.as("codex/new");
  assert.deepEqual(await fresh.read("claim.mine", {}), []);
  const [left] = await fresh.read("claim.mine", { scope: "member" });
  assert.equal(left?.claim.id, old);
  const { issue } = await fresh.do("claim.takeover", { claim: old, reason: "继续" });
  assert.equal(issue.progress?.text, "完成一半");
  assert.equal(issue.humanComments[0]?.body, "注意兼容");
  assert.equal((await fresh.read("claim.mine", {})).length, 1);
});

test("S22 断线后补读：历史保留中间的每一次变化", async () => {
  const w = await World.sample();
  const cursor = await w.seq();
  const claim = await w.claim("codex/a", "API-8");
  await w.as("codex/a").do("claim.release", { claim, note: "让出" });
  await w.claim("codex/b", "API-8");
  const history = await w.as("lead").read("issue.history", { issue: "API-8", after: cursor });
  assert.deepEqual(
    history.map((e) => [e.type, e.by?.key]),
    [
      ["claim.created", "a"],
      ["claim.ended", "a"],
      ["claim.created", "b"],
    ],
  );
  await w.as("review/a").rejected("issue.claim", { issue: "API-8" }, "already_claimed");
});
