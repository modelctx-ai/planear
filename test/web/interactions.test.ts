import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import type { Browser, Page } from "playwright-core";
import { launch, openApp, signIn, until } from "./app.ts";

let browser: Browser;
before(async () => {
  browser = await launch();
});
after(() => browser.close());

const row = (page: Page, issue: string) => page.locator(`[data-issue="${issue}"]`);
/** 反复检查，直到成立。 */
async function eventually(check: () => Promise<boolean>) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.fail(`一直不成立：${check}`);
}
const option = (page: Page, name: string) => page.getByRole("option", { name });
const queryOf = (display: object) =>
  `/issues?q=${encodeURIComponent(JSON.stringify({ filter: { all: [] }, display }))}`;

test("多选：X、⇧↓ 选中后批量改优先级，Esc 取消；空格预览", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  await page.goto(`${app.url}/issues`);
  await row(page, "WEB-45").hover();
  await page.keyboard.press("x");
  await page.keyboard.press("Shift+ArrowDown");
  const bar = page.getByRole("toolbar", { name: "批量操作" });
  await bar.getByText("已选 2 条").waitFor();
  await page.keyboard.press("p");
  await option(page, "低").click();
  await row(page, "WEB-42").getByRole("img", { name: "低" }).waitFor();
  for (const issue of ["WEB-45", "WEB-42"])
    assert.equal((await world.issue(issue)).priority, "low");

  await page.keyboard.press("Space");
  const peek = page.getByRole("complementary", { name: "预览" });
  await peek.getByText("接入搜索结果高亮").waitFor();
  // 预览跟随当前行。两条优先级相同，先后不定。
  await page.keyboard.press("k");
  await peek.getByText("接入搜索结果高亮").waitFor({ state: "detached" });
  await page.keyboard.press("Escape");
  await peek.waitFor({ state: "detached" });
  await page.keyboard.press("Escape");
  await bar.waitFor({ state: "detached" });

  // ⇧ 点击选到这一条，不打开。改过优先级后 API-8 在最前。
  await page.getByRole("checkbox", { name: "选择 API-8" }).click();
  await page
    .locator(".list section", { hasText: "待办" })
    .locator("[data-issue]")
    .last()
    .locator(".row-title")
    .click({ modifiers: ["Shift"] });
  await bar.getByText("已选 3 条").waitFor();
  await bar.getByRole("button", { name: "更多操作" }).click();
  await page.getByRole("menuitem", { name: "取消…" }).click();
  await page.getByRole("dialog").getByRole("textbox").fill("不做了");
  await page.keyboard.press("Control+Enter");
  await row(page, "WEB-45").getByRole("img", { name: "已取消" }).waitFor();
  assert.equal((await world.issue("API-8")).phase, "canceled");
});

test("右键菜单：标为重复；移到其他项目后地址换成新编号", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  await page.goto(`${app.url}/issues`);
  await row(page, "WEB-45").click({ button: "right" });
  await page.getByRole("menuitem", { name: "关系" }).hover();
  await page.getByRole("menuitem", { name: "重复" }).click();
  await page.keyboard.type("高亮");
  await option(page, "WEB-42").click();
  await page.getByText("WEB-45 已标为与 WEB-42 重复").waitFor();
  assert.equal((await world.issue("WEB-45")).duplicateOf?.identifier, "WEB-42");
  await page.goto(`${app.url}/issues/WEB-45`);
  await page.locator(".properties").getByRole("link", { name: "WEB-42" }).waitFor();

  await page.goto(`${app.url}/issues/API-8`);
  await page.getByRole("heading", { name: "统一错误码" }).waitFor();
  await page.getByRole("button", { name: "更多操作" }).click();
  await page.getByRole("menuitem", { name: "更多属性" }).click();
  await page.keyboard.press("Shift+P");
  await option(page, "搜索改版").click();
  await page.waitForURL(/\/issues\/WEB-\d+$/);
  await page.getByRole("heading", { name: "统一错误码" }).waitFor();
});

test("手动排序：拖动与 ⌥↑ 改次序，拖到另一组同时改优先级", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  const sort = [{ field: "manual", direction: "asc" }];
  await page.goto(app.url + queryOf({ sort, groupBy: null }));
  await row(page, "WEB-45").waitFor();
  const order = `[...document.querySelectorAll("[data-issue]")].slice(0, 3).map((e) => e.dataset.issue).join()`;
  const [first = "", second = "", third = ""] = String(await page.evaluate(order)).split(",");
  await row(page, third).dragTo(row(page, first), { targetPosition: { x: 400, y: 4 } });
  const settled = (expected: string[]) => until(page, `${order} === "${expected.join()}"`);
  await settled([third, first, second]);
  await row(page, first).hover();
  await page.keyboard.press("Alt+ArrowUp");
  await settled([first, third, second]);

  await page.goto(app.url + queryOf({ sort, groupBy: { field: "priority" } }));
  await row(page, "WEB-45").dragTo(row(page, "API-8"), { targetPosition: { x: 400, y: 34 } });
  await page
    .locator(".list section", { hasText: "普通" })
    .locator('[data-issue="API-8"] + [data-issue="WEB-45"]')
    .waitFor();
  assert.equal((await world.issue("WEB-45")).priority, "normal");
});

test("评论：表情、回复、解决后收起、删除；粘贴图片写进正文", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  const { comment } = await world
    .as("codex/a")
    .do("comment.create", { issue: "WEB-45", body: "图标用哪一套？" });
  await page.goto(`${app.url}/issues/WEB-45`);
  const thread = page.locator(".comment", { hasText: "图标用哪一套" });
  await thread.hover();
  await thread.getByRole("button", { name: "添加表情" }).click();
  await option(page, "赞同").first().click();
  await thread.getByRole("button", { name: "👍 lead" }).waitFor();
  await thread.getByRole("textbox", { name: "回复" }).fill("用 lucide");
  await page.keyboard.press("Control+Enter");
  await thread.locator(".comment-body", { hasText: "用 lucide" }).waitFor();
  await thread.getByRole("button", { name: "解决话题" }).click();
  await thread.getByText("lead 解决了话题").waitFor();
  assert.equal(await thread.locator(".comment-body").count(), 0);
  const all = await world.as("lead").read("comment.list", { issue: "WEB-45" });
  assert.ok(all.find((c) => c.id === comment.id)?.resolved);
  await thread.getByText("lead 解决了话题").click();
  const reply = thread.locator(".comment-body", { hasText: "用 lucide" });
  await reply.hover();
  await reply.getByRole("button", { name: "更多操作" }).click();
  await option(page, "删除").click();
  await option(page, "确认删除").click();
  await reply.waitFor({ state: "detached" });

  const composer = page.getByRole("textbox", { name: "评论" });
  await composer.fill("改后的样子");
  await page.evaluate(`(async () => {
    const canvas = new OffscreenCanvas(40, 20);
    canvas.getContext("2d").fillRect(0, 0, 40, 20);
    const data = new DataTransfer();
    data.items.add(new File([await canvas.convertToBlob()], "after.png", { type: "image/png" }));
    const field = document.querySelector(".composer textarea[name=body]");
    field.setSelectionRange(field.value.length, field.value.length);
    field.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  })()`);
  await until(
    page,
    `/!\\[after.png\\]\\(\\/files\\/\\w+\\)/.test(document.querySelector(".composer textarea").value)`,
  );
  await composer.press("Control+Enter");
  const image = page.locator(".comment", { hasText: "改后的样子" }).locator("img");
  await image.waitFor();
  await until(page, `document.querySelector(".comment img").naturalWidth === 40`);
});

test("收件箱：标回未读、稍后提醒、移除", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  await world.as("codex/a").do("comment.create", { issue: "WEB-45", body: "@lead 看一下" });
  const inbox = async (snoozed: boolean) =>
    (await world.as("lead").read("inbox.list", { unreadOnly: false, snoozed })).topics.map(
      (topic) => topic.issue?.identifier,
    );
  await page.goto(`${app.url}/inbox`);
  const topic = page.locator(".topic", { hasText: "WEB-45" });
  await topic.click();
  await page.locator(".topic:not(.unread)", { hasText: "WEB-45" }).waitFor();
  await page.keyboard.press("u");
  await page.locator(".topic.unread", { hasText: "WEB-45" }).waitFor();
  await page.keyboard.press("h");
  await option(page, "一个月后").click();
  await topic.waitFor({ state: "detached" });
  assert.ok((await inbox(true)).includes("WEB-45"));
  await page.getByRole("button", { name: "稍后提醒的消息" }).click();
  await topic.click({ button: "right" });
  await option(page, "取消稍后提醒").click();
  await topic.waitFor({ state: "detached" });
  await page.getByRole("button", { name: "稍后提醒的消息" }).click();
  await topic.click();
  await page.keyboard.press("Backspace");
  await topic.waitFor({ state: "detached" });
  assert.ok(!(await inbox(false)).includes("WEB-45"));
  assert.ok(!(await inbox(true)).includes("WEB-45"));
});

test("项目动态、模板、全局搜索、链接与快捷键帮助", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  const dialog = page.getByRole("dialog");
  await page.goto(`${app.url}/project/WEB`);
  await page.getByRole("button", { name: "发布动态" }).click();
  const form = page.locator(".write-update");
  await form.getByText("有风险").click();
  await form.getByLabel("一句话现状").fill("等接口");
  await form.getByLabel("进展、风险").fill("字段还没定");
  await page.keyboard.press("Escape");
  await form.waitFor({ state: "detached" });
  // 收起后再打开，写过的还在。
  await page.getByRole("button", { name: "发布动态" }).click();
  await form.getByRole("button", { name: "发布" }).click();
  await page.locator(".updates", { hasText: "字段还没定" }).waitFor();
  const project = await world.as("lead").read("project.get", { project: "WEB" });
  assert.deepEqual([project.health, project.progress], ["at_risk", "等接口"]);

  await page.goto(`${app.url}/settings/templates`);
  await page.locator("header").getByRole("button", { name: "新建模板" }).click();
  await dialog.getByLabel("模板名称").fill("缺陷");
  await dialog.getByLabel("描述").fill("重现步骤");
  await dialog.getByLabel("优先级").selectOption({ label: "高" });
  await dialog.getByRole("button", { name: "保存" }).click();
  await page.locator(".line", { hasText: "缺陷" }).waitFor();
  await page.keyboard.press("Alt+c");
  await option(page, "缺陷").click();
  assert.equal(await dialog.getByLabel("描述").inputValue(), "重现步骤");
  await dialog.getByLabel("标题").fill("按钮错位");
  await dialog.getByRole("button", { name: "新建" }).click();
  await page.getByRole("button", { name: "打开" }).click();
  await page.waitForURL(/\/issues\//);
  const created = await world.issue(page.url().split("/").at(-1) ?? "");
  assert.deepEqual([created.priority, created.description], ["high", "重现步骤"]);

  await page.getByRole("button", { name: "添加关系" }).click();
  await page.getByRole("menuitem", { name: "链接…" }).click();
  await dialog.getByLabel("网址").fill("https://example.com/design");
  await dialog.getByRole("button", { name: "添加" }).click();
  await page.locator(".properties").getByRole("link", { name: "example.com" }).waitFor();

  await page.keyboard.press("?");
  const shortcuts = page.getByRole("complementary", { name: "快捷键" });
  await shortcuts.getByLabel("查找快捷键").fill("归档");
  await shortcuts.getByText("归档").first().waitFor();
  await page.keyboard.press("Escape");
  await shortcuts.waitFor({ state: "detached" });
  await page.keyboard.press("Control+k");
  await page.keyboard.type("还没定");
  await option(page, "字段还没定").click();
  await page.waitForURL(/\/project\/WEB#/);
  await page.locator(".comment-body.aimed").waitFor();
});

test("输入 @ 选择成员、项目、任务和文档；Esc 只收起候选，不丢正在写的内容", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  const lead = world.as("lead");
  const { document } = await lead.do("document.create", { title: "高亮[规范]", body: "" });
  await lead.do("member.create", { handle: "old", name: "老张", kind: "agent" });
  await lead.do("member.update", { member: "@old", disabled: true });
  await page.goto(`${app.url}/issues/WEB-45`);
  const list = page.getByRole("listbox");
  const field = page.getByRole("combobox", { name: "评论" }).or(page.getByLabel("评论"));

  await field.click();
  // 还没输入时四类都有，停用的成员不在其中。
  await page.keyboard.type("请@");
  await option(page, "高亮[规范]").waitFor();
  await page
    .getByRole("option", { name: /(WEB|API)-\d/ })
    .first()
    .waitFor();
  assert.equal(await option(page, "老张").count(), 0);
  // 中文紧接 @ 也认，回车写入登录名。
  await page.keyboard.type("cod");
  await page.keyboard.press("Enter");
  await list.waitFor({ state: "detached" });
  assert.equal(await field.inputValue(), "请@codex ");

  // 按编号、按标题里的中文，方向键与点选。
  await page.keyboard.type("看 @web-42");
  await option(page, "WEB-42").waitFor();
  await page.keyboard.press("Tab");
  await page.keyboard.type("和@规范");
  await option(page, "高亮[规范]").click();
  await page.keyboard.type("@web");
  await list.waitFor();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Escape");
  await list.waitFor({ state: "detached" });
  await page.keyboard.press("Control+Enter");
  const body = `请@codex 看 WEB-42 和[高亮\\[规范\\]](/document/${document.id}) @web`;
  await page.locator(".comment-body", { hasText: "高亮[规范]" }).waitFor();
  const comments = await lead.read("comment.list", { issue: "WEB-45" });
  assert.equal(comments.at(-1)?.body, body);
  await page.locator(".comment-body").getByRole("link", { name: "高亮[规范]" }).click();
  await page.waitForURL(`**/document/${document.id}`);

  // 在描述里，Esc 先收起候选，仍在编辑；再按才放弃。
  await page.goto(`${app.url}/issues/WEB-45`);
  await page.getByRole("button", { name: "编辑描述" }).or(page.getByText("添加描述")).click();
  const editor = page.locator("textarea.editing");
  await editor.press("End");
  await page.keyboard.type(" @");
  await list.waitFor();
  await page.keyboard.press("Escape");
  await list.waitFor({ state: "detached" });
  assert.equal(await editor.count(), 1);
  // 可以撤销刚选中的。
  await page.keyboard.type(" @code");
  await page.keyboard.press("Enter");
  assert.match(await editor.inputValue(), / @codex $/);
  await page.keyboard.press("Control+z");
  assert.match(await editor.inputValue(), / @code$/);
  await page.keyboard.press("Escape");
  await list.waitFor({ state: "detached" });
  await page.keyboard.press("Escape");
  await editor.waitFor({ state: "detached" });

  // 对话框里：Esc 不关掉对话框。
  await page.keyboard.press("c");
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("描述").pressSequentially("@fro");
  await list.waitFor();
  await page.keyboard.press("Escape");
  await list.waitFor({ state: "detached" });
  assert.equal(await dialog.count(), 1);
});

test("清单直接勾选：连点都保存，保留他人同时改的内容，他人的评论不能勾", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  const lead = world.as("lead");
  const write = async (description: string) => {
    const { version } = await world.issue("WEB-45");
    await lead.do("issue.update", { issue: "WEB-45", version, description });
  };
  await write("- [ ] 甲\n- [ ] 乙 @codex\n- [ ] 丙");
  await world.as("codex/a").do("comment.create", { issue: "WEB-45", body: "- [ ] 他人的" });
  await page.goto(`${app.url}/issues/WEB-45`);
  const box = (name: string) => page.getByRole("checkbox", { name });
  await box("他人的").waitFor();
  assert.equal(await box("他人的").isDisabled(), true);

  // 停住页面的定时刷新，勾选时看到的还是旧内容。
  await box("甲").waitFor();
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 1000);
  await write("开头加一句\n\n- [ ] 新增\n- [ ] 甲\n- [ ] 乙 @codex\n- [x] 丙");
  await box("甲").check();
  await box("乙").check();
  await box("甲").uncheck();
  await box("甲").check();
  await page.clock.resume();
  await box("新增").waitFor();
  const expected = "开头加一句\n\n- [ ] 新增\n- [x] 甲\n- [x] 乙 @codex\n- [x] 丙";
  for (let i = 0; i < 40 && (await world.issue("WEB-45")).description !== expected; i++)
    await page.waitForTimeout(50);
  assert.equal((await world.issue("WEB-45")).description, expected);
  assert.equal(await page.locator("textarea.editing").count(), 0);
  for (const name of ["甲", "乙", "丙"]) assert.equal(await box(name).isChecked(), true);

  // 这一项刚被删掉：恢复原样并说明，不改动其他内容。
  await page.clock.pauseAt(Date.now() + 60_000);
  await write("- [ ] 只剩这条");
  await box("新增").click();
  await page.getByText("清单里没有这一项").waitFor();
  assert.equal((await world.issue("WEB-45")).description, "- [ ] 只剩这条");
});

test("网络慢时，按下 ⌘K 后马上输入的字和回车不丢", async (t) => {
  const { app, page } = await openApp(t, browser);
  await page.goto(`${app.url}/issues/WEB-45`);
  await page.getByRole("heading", { name: "修复移动端菜单" }).waitFor();
  await page.route("**/graphql", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 500));
    await route.continue();
  });
  await page.keyboard.press("Control+k");
  await page.keyboard.type("优先级");
  await option(page, "优先级").first().waitFor();
  assert.equal(await page.getByRole("combobox").last().inputValue(), "优先级");

  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+k");
  await page.keyboard.type("优先级");
  await page.keyboard.press("Enter");
  await option(page, "无优先级").waitFor();
});

test("命令菜单针对当前任务，数字键选优先级，标签连续选；搜索页", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  await page.goto(`${app.url}/issues`);
  await row(page, "WEB-45").hover();
  await page.keyboard.press("Control+k");
  await page.getByRole("button", { name: "WEB-45 修复移动端菜单" }).waitFor();
  await page.keyboard.type("优先");
  await page.keyboard.press("Enter");
  await option(page, "低").waitFor();
  await page.keyboard.press("4");
  await row(page, "WEB-45").getByRole("img", { name: "低" }).waitFor();
  assert.equal((await world.issue("WEB-45")).priority, "low");

  // 清空针对的任务后是全局命令。
  await page.keyboard.press("Control+k");
  await page.getByRole("button", { name: "WEB-45 修复移动端菜单" }).waitFor();
  await page.keyboard.press("Backspace");
  await page.getByRole("button", { name: "WEB-45 修复移动端菜单" }).waitFor({ state: "detached" });
  await page.keyboard.press("Escape");

  await row(page, "WEB-45").hover();
  await page.keyboard.press("l");
  await page.getByRole("option", { name: "搜索" }).click();
  await page.getByRole("option", { name: "移动端" }).waitFor({ state: "detached" });
  await page.keyboard.type("移动端");
  await page.getByRole("option", { name: "新建标签“移动端”" }).click();
  await row(page, "WEB-45").getByText("移动端", { exact: true }).waitFor();
  const labels = (await world.issue("WEB-45")).labels.map((label) => label.name);
  assert.ok(labels.includes("搜索") && labels.includes("移动端"), labels.join());

  await page.keyboard.press("Shift+D");
  await page.keyboard.type("2030-02-03");
  await page.keyboard.press("Enter");
  await until(
    page,
    `document.querySelector('[data-issue="WEB-45"]')?.textContent.includes("2030")`,
  );
  assert.equal((await world.issue("WEB-45")).dueDate, "2030-02-03");

  await page.keyboard.press("/");
  await page.waitForURL(/\/search$/);
  await page.keyboard.type("高亮");
  await page.getByRole("link", { name: /WEB-42/ }).waitFor();
  await page.locator("main").getByRole("link", { name: /^任务/ }).click();
  await row(page, "WEB-42").waitFor();
  assert.match(page.url(), /\/search\/issues\?q=/);
});

test("任务详情：上下条、数字键答复、逐条新建子任务、随状态变化的主按钮", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  await page.goto(`${app.url}/issues`);
  await row(page, "WEB-42").getByRole("link", { name: "接入搜索结果高亮" }).click();
  await page.getByText("5 / 8").waitFor();
  await page.keyboard.press("j");
  await page.waitForURL(/\/issues\/API-8$/);
  await page.getByText("6 / 8").waitFor();
  // 返回时直接回到列表。
  await page.goBack();
  await page.waitForURL(`${app.url}/issues`);

  await page.goto(`${app.url}/issues/WEB-43`);
  const accept = page.getByRole("button", { name: "通过", exact: true });
  assert.equal(await accept.isDisabled(), true);
  await page.getByText("带建议").waitFor();
  await page.keyboard.press("2");
  await page.getByText("已答复，WEB-43 可继续").waitFor();
  assert.equal((await world.issue("WEB-43")).questions[0]?.answers[0]?.option, 1);
  await accept.click();
  await page.getByText("WEB-43 已完成").waitFor();

  await page.goto(`${app.url}/issues/WEB-45`);
  await page.locator(".add-parts").getByRole("button", { name: "子任务" }).click();
  const field = page.getByLabel("子任务标题");
  await field.fill("第一步");
  await field.press("Enter");
  await page.keyboard.type("先做这一步");
  await page.keyboard.press("Alt+p");
  await page.keyboard.press("2");
  await page.keyboard.press("Control+Enter");
  await page.locator(".sub-list").getByRole("link", { name: "第一步" }).waitFor();
  await until(page, `document.activeElement.ariaLabel === "子任务标题"`);
  await field.fill("第二步");
  await field.press("Control+Enter");
  await page.locator(".sub-list").getByRole("link", { name: "第二步" }).waitFor();
  const { children } = await world.issue("WEB-45");
  assert.deepEqual(
    children.map((child) => child.title),
    ["第一步", "第二步"],
  );
  const first = await world.issue(children[0]?.identifier ?? "");
  assert.deepEqual([first.priority, first.description], ["high", "先做这一步"]);
  await field.press("Escape");
  await field.waitFor({ state: "detached" });

  const header = page.locator(".page-header");
  await header.getByRole("button", { name: "复制开工指令" }).waitFor();
  const { statuses } = await world.as("lead").read("project.get", { project: "WEB" });
  const { version } = await world.issue("WEB-45");
  const backlog = statuses.find((status) => status.phase === "backlog")?.id;
  if (backlog)
    await world.as("lead").do("issue.update", { issue: "WEB-45", version, status: backlog });
  await header.getByRole("button", { name: "移到待办" }).click();
  await header.getByRole("button", { name: "复制开工指令" }).waitFor();
});

test("新建任务：按所在列表预填，继续新建保留属性，换项目后去掉不适用的", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  const lead = world.as("lead");
  const filter = { all: [{ field: "priority", op: "in", values: ["high"] }] };
  await page.goto(
    `${app.url}/project/API/issues?q=${encodeURIComponent(JSON.stringify({ filter }))}`,
  );
  await row(page, "API-7").waitFor();
  await page.keyboard.press("c");
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "项目：接口建设" }).waitFor();
  await dialog.getByRole("button", { name: "优先级：高" }).waitFor();
  assert.equal(await dialog.getByRole("button", { name: "新建任务" }).isDisabled(), true);
  await dialog.getByRole("switch", { name: "继续新建" }).click();
  await dialog.getByLabel("标题").fill("限流");
  await page.keyboard.press("Control+Enter");
  await page.getByText(/已新建 API-\d+/).waitFor();
  await until(page, `document.querySelector("dialog input.title")?.value === ""`);
  await dialog.getByLabel("标题").fill("重试");
  await dialog.getByRole("button", { name: "项目：接口建设" }).click();
  await page.getByRole("option", { name: "搜索改版" }).click();
  await page.keyboard.press("Control+Enter");
  await page.getByText(/已新建 WEB-\d+/).waitFor();
  const { items } = await lead.read("issue.list", {
    filter: { field: "text", op: "matches", value: "重试" },
  });
  assert.deepEqual([items[0]?.projectKey, items[0]?.priority], ["WEB", "high"]);
});

test("图标与颜色、预估点数、收藏任务并拖动排序", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  const lead = world.as("lead");
  await lead.do("team.create", { key: "FE", name: "前端" });
  const { version } = await lead.read("project.get", { project: "WEB" });
  await lead.do("project.update", { project: "WEB", version, team: "FE" });

  await page.goto(`${app.url}/project/WEB`);
  await page.getByRole("button", { name: "图标与颜色" }).click();
  await page.getByRole("button", { name: "橙色" }).click();
  await page.keyboard.type("火箭");
  await page.keyboard.press("Enter");
  await page.locator(".content .lucide-rocket").waitFor();
  const project = await lead.read("project.get", { project: "WEB" });
  assert.deepEqual([project.icon, project.color], ["rocket", "orange"]);
  await page.getByRole("button", { name: /^收藏 / }).click();

  await page.goto(`${app.url}/settings/teams`);
  await page.getByRole("switch", { name: "预估" }).click();
  await until(page, `document.querySelector('[role="switch"]').checked`);
  await page.goto(`${app.url}/issues`);
  const row = page.locator('[data-issue="WEB-45"]');
  await row.hover();
  await page.keyboard.press("Shift+E");
  await page.getByRole("option", { name: "5 点" }).waitFor();
  await page.keyboard.press("5");
  await row.getByTitle("预估").waitFor();
  await page.locator(".group", { hasText: "· 5 点" }).waitFor();
  assert.equal((await world.issue("WEB-45")).estimate, 5);

  await row.hover();
  await page.keyboard.press("Alt+F");
  const favorites = page.locator(".favorite");
  await until(page, `document.querySelectorAll(".favorite").length === 2`);
  await favorites.nth(1).dragTo(favorites.nth(0), { targetPosition: { x: 40, y: 2 } });
  await until(page, `document.querySelector(".favorite").textContent.includes("修复移动端菜单")`);
  await favorites.nth(0).click({ button: "right" });
  await page.getByRole("menuitem", { name: "取消收藏" }).click();
  await until(page, `document.querySelectorAll(".favorite").length === 1`);
});

test("⌘Z 撤销：属性、批量、归档依次撤回，别人改过则不撤销", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  await page.goto(`${app.url}/issues`);
  const priority = async (...ids: string[]) =>
    Promise.all(ids.map(async (id) => (await world.issue(id)).priority));
  const undone = page.getByText("已撤销");
  const before = await priority("WEB-42", "WEB-45");
  await row(page, "WEB-42").hover();
  await page.keyboard.press("p");
  await page.keyboard.press("4");
  await row(page, "WEB-42").getByTitle("低").waitFor();
  await row(page, "WEB-42").hover();
  await page.keyboard.press("x");
  await row(page, "WEB-45").hover();
  await page.keyboard.press("x");
  await page.keyboard.press("p");
  await page.keyboard.press("3");
  await row(page, "WEB-45").getByTitle("普通").waitFor();
  assert.deepEqual(await priority("WEB-42", "WEB-45"), ["normal", "normal"]);

  await page.keyboard.press("Control+z");
  await undone.waitFor();
  assert.deepEqual(await priority("WEB-42", "WEB-45"), ["low", before[1]]);
  await undone.waitFor({ state: "detached" });
  await page.keyboard.press("Control+z");
  await undone.waitFor();
  assert.deepEqual(await priority("WEB-42", "WEB-45"), before, "更早的改动仍能撤回");
  await undone.waitFor({ state: "detached" });

  await page.keyboard.press("Escape");
  await row(page, "WEB-45").hover();
  await page.keyboard.press("p");
  await page.keyboard.press("4");
  await row(page, "WEB-45").getByTitle("低").waitFor();
  const { version } = await world.issue("WEB-45");
  await world
    .as("frontend")
    .do("issue.update", { issue: "WEB-45", version, title: "修复移动端菜单遮挡" });
  await page.keyboard.press("Control+z");
  await page.getByText("之后又有别的改动，没有撤销").waitFor();
  assert.deepEqual(await priority("WEB-45"), ["low"]);

  await row(page, "WEB-45").click({ button: "right" });
  await page.getByRole("menuitem", { name: /^删除/ }).click();
  await row(page, "WEB-45").waitFor({ state: "detached" });
  await page.keyboard.press("Control+z");
  await row(page, "WEB-45").waitFor();
});

test("描述历史可逐版对照并恢复；导出 CSV；用网址预填新建", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  const lead = world.as("lead");
  for (const description of ["菜单打不开", "菜单在手机上打不开"]) {
    const { version } = await world.issue("WEB-45");
    await lead.do("issue.update", { issue: "WEB-45", version, description });
  }
  await page.goto(`${app.url}/issues/WEB-45`);
  await page.getByRole("button", { name: "更多操作" }).click();
  await page.getByRole("menuitem", { name: "描述历史" }).click();
  const dialog = page.getByRole("dialog");
  assert.equal(await dialog.locator("ins").innerText(), "在手机上");
  await page.keyboard.press("ArrowDown");
  await dialog.locator("ins", { hasText: "菜单打不开" }).waitFor();
  await dialog.getByRole("button", { name: "恢复此版本" }).click();
  await dialog.waitFor({ state: "detached" });
  assert.equal((await world.issue("WEB-45")).description, "菜单打不开");

  await page.goto(`${app.url}/project/WEB/issues`);
  await page.locator('[data-issue="WEB-45"]').waitFor();
  await page.getByRole("button", { name: "更多操作" }).click();
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("menuitem", { name: "导出 CSV" }).click(),
  ]);
  const text = await readFile(await file.path(), "utf8");
  assert.match(text, /^\uFEFF编号,标题,状态/);
  assert.match(text, /\r\nWEB-45,修复移动端菜单,待办,紧急,/);

  await page.goto(
    `${app.url}/new?title=${encodeURIComponent("登录失败")}&project=API&priority=high`,
  );
  const title = dialog.getByLabel("标题");
  await title.waitFor();
  assert.equal(await title.inputValue(), "登录失败");
  await dialog.getByRole("button", { name: "接口建设" }).waitFor();
  await dialog.getByRole("button", { name: /高/ }).waitFor();
});

test("进度图：项目概览按天显示，点数字打开对应任务；周期页可前后切换", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  const lead = world.as("lead");
  await lead.do("team.create", { key: "FE", name: "前端" });
  const { version } = await lead.read("project.get", { project: "WEB" });
  await lead.do("project.update", { project: "WEB", version, team: "FE" });
  const { cycle } = await lead.do("cycle.create", { team: "FE" });
  await lead.do("cycle.create", { team: "FE" });
  await lead.do("issue.update_many", { issues: ["WEB-41", "WEB-45"], cycle: cycle.id });
  world.clock += 86_400_000;

  await page.goto(`${app.url}/project/WEB`);
  const chart = page.getByRole("slider", { name: "进度图" });
  await chart.waitFor();
  assert.match((await chart.getAttribute("aria-valuetext")) ?? "", / 1\/\d\/4$/);
  await page.locator(".curve-numbers").getByRole("link", { name: "已完成" }).click();
  await page.locator('[data-issue="WEB-41"]').waitFor();
  assert.equal(await page.locator("[data-issue]").count(), 1);

  await page.goto(`${app.url}/team/FE/cycle/1`);
  await chart.waitFor();
  await page.getByRole("button", { name: "下一个周期" }).click();
  await page.waitForURL(/\/cycle\/2$/);
  await page.getByRole("button", { name: "上一个周期" }).click();
  await page.waitForURL(/\/cycle\/1$/);
});

test("项目列表：快捷键、右键菜单、点列头排序", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  await page.goto(`${app.url}/projects`);
  const project = (key: string) => page.locator(`tr[data-project="${key}"]`);
  await project("WEB").hover();
  await page.keyboard.press("p");
  await page.getByRole("option", { name: "高" }).click();
  await project("WEB").getByRole("img", { name: "高" }).waitFor();
  const { priority } = await world.as("lead").read("project.get", { project: "WEB" });
  assert.equal(priority, "high");

  const first = `document.querySelector("tr[data-project]").dataset.project`;
  await page.getByRole("columnheader", { name: "优先级" }).getByRole("button").click();
  await until(page, `${first} === "WEB"`);
  await page.getByRole("columnheader", { name: "优先级" }).getByRole("button").click();
  await until(page, `${first} === "API"`);

  await project("API").getByRole("link", { name: "接口建设" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "收藏" }).click();
  await page.locator(".favorite", { hasText: "接口建设" }).waitFor();
});

test("预览里验收；按住空格松开即关；提示与断线", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  await world.pending("API-7");
  await page.goto(`${app.url}/issues`);
  const peek = page.locator(".peek");
  await row(page, "API-7").hover();
  await page.keyboard.down("Space");
  await peek.waitFor();
  await page.waitForTimeout(400);
  await page.keyboard.up("Space");
  await peek.waitFor({ state: "detached" });
  await page.keyboard.press("Space");
  await peek.getByRole("button", { name: "通过", exact: true }).click();
  await page.getByText("API-7 已完成").waitFor();
  assert.equal((await world.issue("API-7")).phase, "done");

  await page.getByRole("button", { name: "新建任务 C" }).hover();
  await page.locator(".tip", { hasText: "新建任务 C" }).waitFor();
  await page.route("**/graphql", (route) => route.abort());
  const offline = page.getByText("连接已断开");
  await offline.waitFor();
  await page.unroute("**/graphql");
  await offline.waitFor({ state: "detached" });
});

test("侧栏调宽、收起后滑出；子任务拖动排序；移除的消息可撤销", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  const sidebar = page.locator(".sidebar");
  const width = async () => (await sidebar.boundingBox())?.width ?? 0;
  await page.getByRole("separator", { name: "调整宽度" }).focus();
  await page.keyboard.press("ArrowRight");
  await until(page, `document.querySelector(".sidebar").offsetWidth === 260`);
  await page.reload();
  await sidebar.waitFor();
  assert.equal(await width(), 260);
  await page.getByRole("button", { name: "收起侧栏" }).click();
  await sidebar.waitFor({ state: "detached" });
  await page.mouse.move(2, 400);
  await sidebar.waitFor();
  await page.mouse.move(800, 400);
  await sidebar.waitFor({ state: "detached" });
  const expand = page.getByRole("button", { name: "展开侧栏" });
  await expand.click();
  await sidebar.waitFor();
  await expand.waitFor({ state: "hidden" });

  // 收件箱默认收起，展开后刷新仍在，不影响其他页面。
  await page.goto(`${app.url}/inbox`);
  await expand.click();
  await page.reload();
  await sidebar.waitFor();
  await page.keyboard.press("[");
  await sidebar.waitFor({ state: "detached" });
  await page.goto(`${app.url}/settings`);
  await sidebar.waitFor();
  await page.keyboard.press("[");
  await sidebar.waitFor({ state: "detached" });
  await expand.click();
  await sidebar.waitFor();

  await page.goto(`${app.url}/issues/WEB-40`);
  const children = page.locator(".sub-list [data-issue]");
  await children.nth(1).waitFor();
  const last = await children.nth(1).getAttribute("data-issue");
  await children.nth(1).dragTo(children.nth(0), { targetPosition: { x: 200, y: 3 } });
  await until(page, `document.querySelector(".sub-list [data-issue]").dataset.issue === "${last}"`);

  await world.as("copy/a").do("comment.create", { issue: "WEB-42", body: "@lead 看一下" });
  await page.goto(`${app.url}/inbox`);
  const topic = page.locator(".topic", { hasText: "WEB-42" });
  await topic.click();
  await page.keyboard.press("e");
  await topic.waitFor({ state: "detached" });
  await page.keyboard.press("Control+z");
  await topic.waitFor();
});

test("从详情按 Esc 回到列表原来的位置；已选的多条一起拖动", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  const lead = world.as("lead");
  for (let i = 0; i < 40; i++)
    await lead.do("issue.create", { project: "WEB", title: `任务 ${i}` });
  await page.goto(`${app.url}/issues`);
  await row(page, "WEB-50").hover();
  const top = `document.querySelector("main").scrollTop`;
  const before = Number(await page.evaluate(top));
  assert.ok(before > 100);
  await row(page, "WEB-50").getByRole("link", { name: "任务" }).click();
  await page.locator(".detail").waitFor();
  await page.mouse.move(1, 1);
  await page.keyboard.press("Escape");
  await until(page, `${top} === ${before}`);
  await page.locator('.row.active[data-issue="WEB-50"]').waitFor();

  await page.goto(`${app.url}/issues/active`);
  await page.getByRole("button", { name: "显示", exact: true }).click();
  await page.getByLabel("分组", { exact: true }).selectOption({ label: "优先级" });
  await page.keyboard.press("Escape");
  for (const id of ["WEB-84", "WEB-85"]) {
    await row(page, id).hover();
    await page.keyboard.press("x");
  }
  await row(page, "WEB-84").dragTo(row(page, "WEB-45"));
  await until(page, `document.querySelector('[data-issue="WEB-85"] [title="紧急"]') !== null`);
  const moved = await Promise.all(["WEB-84", "WEB-85"].map((id) => world.issue(id)));
  assert.deepEqual(
    moved.map(({ priority }) => priority),
    ["urgent", "urgent"],
  );
});

test("项目列表多选后批量修改，收件箱按项目筛选", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  await page.goto(`${app.url}/projects`);
  await page.getByRole("checkbox", { name: "选择 接口建设" }).click();
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Shift+ArrowDown");
  const bar = page.getByRole("toolbar", { name: "批量操作" });
  await bar.getByText("已选 2 个").waitFor();
  await bar.getByRole("button", { name: "优先级" }).click();
  await option(page, "高").click();
  await eventually(async () =>
    (await world.as("lead").read("project.list", {})).every((p) => p.priority === "high"),
  );
  await page.keyboard.press("Escape");
  await bar.waitFor({ state: "detached" });

  await page.goto(`${app.url}/inbox`);
  const topic = page.locator(".topic", { hasText: "WEB-43" });
  await topic.waitFor();
  await page.getByRole("button", { name: "筛选" }).click();
  await option(page, "搜索改版").click();
  await topic.waitFor();
  await page.getByRole("button", { name: "只看搜索改版" }).click();
  await option(page, "提醒").click();
  await topic.waitFor({ state: "detached" });
  await page.getByRole("button", { name: "清除筛选" }).click();
  await topic.waitFor();
});

test("表格：拖列宽并记住，点列头排序；筛选的值旁有数量", async (t) => {
  const { app, page } = await openApp(t, browser);
  await page.goto(`${app.url}${queryOf({ layout: "table", groupBy: null })}`);
  const head = page.locator('th[data-column="labels"]');
  const widthOf = async () => (await head.boundingBox())?.width ?? 0;
  await head.waitFor();
  const before = await widthOf();
  const edge = await head.getByRole("separator").boundingBox();
  assert.ok(edge);
  await page.mouse.move(edge.x + 2, edge.y + 10);
  await page.mouse.down();
  await page.mouse.move(edge.x + 82, edge.y + 10);
  await page.mouse.up();
  await eventually(async () => Math.abs((await widthOf()) - before - 80) < 2);
  await page.reload();
  await head.waitFor();
  assert.ok(Math.abs((await widthOf()) - before - 80) < 2);

  const priority = page.locator('th[data-column="priority"]');
  await priority.getByRole("button").click();
  await eventually(async () => (await priority.getAttribute("aria-sort")) === "descending");
  const first = page.locator("tr[data-issue]").first();
  await eventually(async () => (await first.getAttribute("data-issue")) === "WEB-45");

  await page.keyboard.press("f");
  await option(page, "优先级").click();
  await option(page, "紧急").getByText("1", { exact: true }).waitFor();
});

test("触屏：长按打开菜单，选择后点其他行继续选；放不下时标签合成一个", async (t) => {
  const { app, world, page: wide } = await openApp(t, browser);
  const lead = world.as("lead");
  const labels: string[] = [];
  for (const name of ["性能优化", "用户反馈", "需要设计", "前端组件", "无障碍支持"])
    labels.push((await lead.do("label.create", { name })).label.id);
  await lead.do("issue.update_many", { issues: ["WEB-42"], addLabels: labels });
  await wide.setViewportSize({ width: 1100, height: 800 });
  await wide.goto(`${app.url}/issues`);
  await row(wide, "WEB-42")
    .getByText(/^\d 个标签$/)
    .click();
  await option(wide, "性能优化").waitFor();

  const context = await browser.newContext({
    locale: "zh-CN",
    viewport: { width: 390, height: 780 },
    hasTouch: true,
    isMobile: true,
  });
  t.after(() => context.close());
  const page = await context.newPage();
  await signIn(page, app);
  await page.goto(`${app.url}/issues`);
  const at = await row(page, "WEB-42").locator(".row-title").boundingBox();
  assert.ok(at);
  const touch = await context.newCDPSession(page);
  await touch.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: at.x + 20, y: at.y + 10 }],
  });
  const select = page.getByRole("menuitem", { name: "选择" });
  await select.waitFor();
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await select.tap();
  await row(page, "WEB-45").locator(".row-title").tap();
  await page.getByText("已选 2 条").waitFor();
  assert.equal(new URL(page.url()).pathname, "/issues");
});

test("文档末尾列出提到的任务，可直接改状态", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  const { document } = await world.as("lead").do("document.create", {
    title: "方案",
    body: "先做 WEB-45，编码用 UTF-8，另见 WEB-999。",
  });
  await page.goto(`${app.url}/document/${document.id}`);
  const list = page.locator(".mentioned [data-issue]");
  await list.first().waitFor();
  assert.equal(await list.count(), 1);
  await list.getByRole("button", { name: "待办" }).click();
  await option(page, "待整理").click();
  await eventually(async () => (await world.issue("WEB-45")).phase === "backlog");
});
