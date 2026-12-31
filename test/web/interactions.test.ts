import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Browser, Page } from "playwright-core";
import { launch, openApp } from "./app.ts";

let browser: Browser;
before(async () => {
  browser = await launch();
});
after(() => browser.close());

const row = (page: Page, issue: string) => page.locator(`[data-issue="${issue}"]`);
const option = (page: Page, name: string) => page.getByRole("option", { name });
/** 页面的 CSP 不允许 waitForFunction 执行字符串，改为反复求值。 */
async function until(page: Page, expression: string) {
  for (let i = 0; i < 100; i++) {
    if (await page.evaluate(expression)) return;
    await page.waitForTimeout(50);
  }
  assert.fail(`一直不成立：${expression}`);
}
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
    .locator("[data-issue]")
    .last()
    .locator(".row-title")
    .click({ modifiers: ["Shift"] });
  await bar.getByText("已选 3 条").waitFor();
  await bar.getByRole("button", { name: "更多操作" }).click();
  await option(page, "取消任务").click();
  await page.getByRole("dialog").getByRole("textbox").fill("不做了");
  await page.keyboard.press("Control+Enter");
  await row(page, "WEB-45").waitFor({ state: "detached" });
  assert.equal((await world.issue("API-8")).phase, "canceled");
});

test("右键菜单：标为重复；移到其他项目后地址换成新编号", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  await page.goto(`${app.url}/issues`);
  await row(page, "WEB-45").click({ button: "right" });
  await option(page, "标为重复").click();
  await page.keyboard.type("高亮");
  await option(page, "WEB-42").click();
  await page.getByText("WEB-45 已标为与 WEB-42 重复").waitFor();
  assert.equal((await world.issue("WEB-45")).duplicateOf?.identifier, "WEB-42");
  await page.goto(`${app.url}/issue/WEB-45`);
  await page.locator(".properties").getByRole("link", { name: "WEB-42" }).waitFor();

  await page.goto(`${app.url}/issue/API-8`);
  await page.getByRole("heading", { name: "统一错误码" }).waitFor();
  await page.getByRole("button", { name: "更多操作" }).click();
  await option(page, "移到其他项目").click();
  await option(page, "WEB").click();
  await page.waitForURL(/\/issue\/WEB-\d+$/);
  await page.getByRole("heading", { name: "统一错误码" }).waitFor();
});

test("手动排序：拖动与 ⌥↑ 改次序，拖到另一组同时改优先级", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  const sort = [{ field: "manual", direction: "asc" }];
  await page.goto(app.url + queryOf({ sort }));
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
  await page.goto(`${app.url}/issue/WEB-45`);
  const thread = page.locator(".comment", { hasText: "图标用哪一套" });
  await thread.hover();
  await thread.getByRole("button", { name: "添加表情" }).click();
  await option(page, "赞同").first().click();
  await thread.getByRole("button", { name: "👍 lead" }).waitFor();
  await thread.getByRole("button", { name: "回复" }).click();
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
  await dialog.getByText("有风险").click();
  await dialog.getByLabel("一句话现状").fill("等接口");
  await dialog.getByLabel("进展、风险").fill("字段还没定");
  await dialog.getByRole("button", { name: "发布" }).click();
  await page.locator(".updates", { hasText: "字段还没定" }).waitFor();
  const project = await world.as("lead").read("project.get", { project: "WEB" });
  assert.deepEqual([project.health, project.progress], ["at_risk", "等接口"]);

  await page.goto(`${app.url}/settings/templates`);
  await page.getByRole("button", { name: "新建模板" }).click();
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
  await page.waitForURL(/\/issue\//);
  const created = await world.issue(page.url().split("/").at(-1) ?? "");
  assert.deepEqual([created.priority, created.description], ["high", "重现步骤"]);

  await page.getByRole("button", { name: "添加链接" }).click();
  await dialog.getByLabel("网址").fill("https://example.com/design");
  await dialog.getByRole("button", { name: "添加" }).click();
  await page.locator(".properties").getByRole("link", { name: "example.com" }).waitFor();

  await page.keyboard.press("?");
  await page.getByRole("heading", { name: "快捷键" }).waitFor();
  await page.getByRole("button", { name: "关闭" }).click();
  await dialog.waitFor({ state: "detached" });
  await page.keyboard.press("Control+k");
  await page.keyboard.type("还没定");
  await option(page, "字段还没定").click();
  await page.waitForURL(/\/project\/WEB#/);
  await page.locator(".comment-body.aimed").waitFor();
});
