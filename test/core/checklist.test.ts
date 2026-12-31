import assert from "node:assert/strict";
import { test } from "node:test";
import { checklistOf, withMark } from "../../src/contract/index.ts";
import { World } from "./world.ts";

const LIST =
  "- [ ] 补测试\n- [x] 改文案\n  1. [ ] 补测试\n\n```\n- [ ] 补测试\n```\n\n> * [X] 引用里的 **重点**";

test("认出清单项，代码块里的不算，只改一个字符", () => {
  const items = checklistOf(LIST);
  assert.deepEqual(
    items.map(({ text, nth, checked }) => [text, nth, checked]),
    [
      ["补测试", 1, false],
      ["改文案", 1, true],
      ["补测试", 2, false],
      ["引用里的 **重点**", 1, true],
    ],
  );
  const [, , nested] = items;
  assert.ok(nested);
  assert.equal(withMark(LIST, nested, true), LIST.replace("1. [ ]", "1. [x]"));
  assert.deepEqual(checklistOf("- [ ]\n- [x]没空格\n- 普通 [ ] 文字\n[ ] 不在列表里"), []);
});

test("勾选任务清单：与他人的修改互不覆盖，已被改掉的不勾", async () => {
  const w = await World.sample();
  const before = await w.issue("WEB-45");
  await w.as("lead").do("issue.update", {
    issue: "WEB-45",
    version: before.version,
    description: LIST,
    acceptance: "- [ ] 手机上正常",
  });
  const check = (who: string, item: string, rest = {}) =>
    w.as(who).do("text.check", { target: "WEB-45", item, ...rest });
  // 各人拿着旧内容先后勾选。
  await w.step(() => check("codex/a", "补测试", { nth: 2 }), ["issue.updated"]);
  await check("review/a", "补测试");
  assert.deepEqual(await check("lead", "改文案", { checked: false }), { done: 3, total: 4 });
  await check("codex/a", "手机上正常", { field: "acceptance" });
  const { description, acceptance } = await w.issue("WEB-45");
  assert.equal(
    description,
    LIST.replace("- [ ]", "- [x]").replace("[x] 改文案", "[ ] 改文案").replace("1. [ ]", "1. [x]"),
  );
  assert.equal(acceptance, "- [x] 手机上正常");

  await w.step(() => check("lead", "补测试"), []);
  await w.as("lead").rejected("text.check", { target: "WEB-45", item: "没有这项" }, "not_found");
  await w
    .as("lead")
    .rejected("text.check", { target: "WEB-45", item: "补测试", field: "goal" }, "invalid_input");
});

test("评论、讨论、动态只有作者能勾，项目和文档所有人都能勾", async () => {
  const w = await World.sample();
  const lead = w.as("lead");
  const body = "- [ ] 一";
  const { comment } = await lead.do("comment.create", { issue: "WEB-45", body });
  const { discussion } = await lead.do("discussion.create", {
    project: "WEB",
    title: "议题",
    body,
  });
  const { update } = await lead.do("project_update.create", {
    project: "WEB",
    health: "on_track",
    body,
  });
  for (const { id } of [comment, discussion, update]) {
    await w.as("codex/a").rejected("text.check", { target: id, item: "一" }, "not_allowed");
    assert.deepEqual(await lead.do("text.check", { target: id, item: "一" }), {
      done: 1,
      total: 1,
    });
  }
  const { document } = await lead.do("document.create", { title: "文档", body });
  await w.as("codex/a").do("text.check", { target: document.id, item: "一" });
  assert.equal((await lead.read("document.get", { document: document.id })).body, "- [x] 一");

  const { version } = await lead.read("project.get", { project: "WEB" });
  await lead.do("project.update", { project: "WEB", version, goal: body });
  await w.as("codex/a").do("text.check", { target: "WEB", field: "goal", item: "一" });
  assert.equal((await lead.read("project.get", { project: "WEB" })).goal, "- [x] 一");
});

test("停用的成员不再收到提及", async () => {
  const w = await World.sample();
  await w.as("lead").do("member.update", { member: "@codex", disabled: true });
  await w.step(
    () => w.as("lead").do("comment.create", { issue: "WEB-45", body: "@codex 看一下" }),
    ["comment.created"],
  );
});
