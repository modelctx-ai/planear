import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Browser, Page } from "playwright-core";
import { launch, openApp, until } from "./app.ts";

let browser: Browser;
before(async () => {
  browser = await launch();
});
after(() => browser.close());

const strip = (page: Page) => page.getByRole("navigation", { name: "标签页" });
const names = (page: Page) => strip(page).locator(".tab-name").allInnerTexts();
const current = (page: Page) => strip(page).locator("[aria-current]");
const tabOf = (page: Page, name: string) => strip(page).locator(".tab-name", { hasText: name });
const shown = (page: Page) => page.locator("main:visible");
/** 看得见的那个页面滚动到哪里。 */
const topOf = (page: Page) =>
  shown(page).evaluate((main) => (main as unknown as { scrollTop: number }).scrollTop);
const row = (page: Page, issue: string) => shown(page).locator(`.row[data-issue="${issue}"]`);
const MOD = { modifiers: ["ControlOrMeta" as const] };

test("⌘ 点击在后台开标签页，切换时各自保留当前行、选择、预览和位置", async (t) => {
  const { app, world, page, context } = await openApp(t, browser);
  for (let i = 0; i < 30; i++)
    await world.as("lead").do("issue.create", { project: "WEB", title: `条目 ${i}` });
  await page.goto(`${app.url}/issues`);
  await page.evaluate("window.kept = 1");

  // 标题和行的空白处都可以，中键也可以；按先后排在当前的后面。
  await row(page, "WEB-45").getByRole("link").first().click(MOD);
  await row(page, "WEB-42").click({ ...MOD, position: { x: 420, y: 20 } });
  await row(page, "API-7").getByRole("link").first().click({ button: "middle" });
  assert.equal(page.url(), `${app.url}/issues`);
  await until(page, `document.querySelectorAll(".tab").length === 4`);
  assert.deepEqual(await names(page), [
    "所有任务",
    "WEB-45 修复移动端菜单",
    "WEB-42 接入搜索结果高亮",
    "API-7 验收高亮字段",
  ]);

  await page.mouse.move(700, 600);
  await page.mouse.wheel(0, 300);
  await until(page, `document.querySelector("main").scrollTop === 300`);
  await page.keyboard.press("x");
  const bar = page.getByRole("toolbar", { name: "批量操作" });
  await bar.waitFor();
  const active = await page.locator(".row.active").getAttribute("data-issue");
  await page.keyboard.press("Space");
  const peek = page.getByRole("complementary", { name: "预览" });
  await peek.waitFor();

  await tabOf(page, "WEB-45").click();
  await page.waitForURL(`${app.url}/issues/WEB-45`);
  await shown(page).getByRole("heading", { name: "修复移动端菜单" }).waitFor();
  assert.equal(await page.locator("main:visible").count(), 1);
  assert.equal(await peek.isVisible(), false);
  assert.equal(await bar.isVisible(), false);
  // 快捷键只作用于看得见的这一个。
  await page.keyboard.press("p");
  await page.keyboard.press("1");
  await shown(page).locator(".properties").getByText("紧急").waitFor();
  assert.equal((await world.issue(active ?? "")).priority === "urgent", false);

  await tabOf(page, "所有任务").click();
  await page.waitForURL(`${app.url}/issues`);
  await peek.waitFor();
  await bar.waitFor();
  assert.equal(await topOf(page), 300);
  assert.equal(await shown(page).locator(".row.active").getAttribute("data-issue"), active);
  assert.equal(await page.evaluate("window.kept"), 1);
  assert.equal(context.pages().length, 1);
});

test("后退回到当时的标签页，刷新后都还在，关闭后回到打开它的那个", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  await page.goto(`${app.url}/issues`);
  await row(page, "WEB-45").getByRole("link").first().click(MOD);
  await tabOf(page, "WEB-45").click();
  await page.waitForURL(`${app.url}/issues/WEB-45`);
  // 新标签页里接着用原列表切换上下条，只改本标签页。
  await shown(page).locator(".position").waitFor();
  await page.keyboard.press("j");
  await page.waitForURL((url) => !url.pathname.endsWith("WEB-45"));
  const next = new URL(page.url()).pathname;
  await page.getByRole("navigation", { name: "导航" }).getByRole("link", { name: "文档" }).click();
  await page.waitForURL(`${app.url}/documents`);
  assert.deepEqual(await names(page), ["所有任务", "文档"]);

  await page.goBack();
  await page.waitForURL(app.url + next);
  await page.goBack();
  await page.waitForURL(`${app.url}/issues`);
  assert.equal(await current(page).innerText(), "所有任务");
  await page.goForward();
  await page.waitForURL(app.url + next);
  assert.notEqual(await current(page).innerText(), "所有任务");

  // 有一个标签页的编号不存在时，其他的名称和状态仍然更新。
  await page.evaluate("history.pushState(null, '', '/issues/NONE-1')");
  await shown(page).getByText("不存在").waitFor();
  await page.keyboard.press("Alt+n");
  await page.waitForURL(`${app.url}/`);
  await page.evaluate("history.pushState(null, '', '/issues/WEB-45')");
  await tabOf(page, "修复移动端菜单").waitFor();
  const { version } = await world.issue("WEB-45");
  await world.as("lead").do("issue.update", { issue: "WEB-45", version, title: "换了标题" });
  await tabOf(page, "换了标题").waitFor();
  await page.keyboard.press("Alt+w");
  await page.goto(app.url + next);

  await page.reload();
  await shown(page).locator(".detail h1").waitFor();
  assert.equal((await names(page)).length, 2);
  assert.equal(new URL(page.url()).pathname, next);

  await page.keyboard.press("Alt+w");
  await page.waitForURL(`${app.url}/issues`);
  assert.deepEqual(await names(page), ["所有任务"]);
  // 只剩一个时不能关。
  await page.keyboard.press("Alt+w");
  assert.equal(await strip(page).locator(".tab-close").count(), 0);
  // 关掉的那个留下的浏览记录，在当前标签页里打开。
  await page.keyboard.press("Alt+n");
  await page.waitForURL(`${app.url}/`);
  await page.keyboard.press("Alt+[");
  await page.waitForURL(`${app.url}/issues`);
  await page.keyboard.press("Alt+]");
  await page.waitForURL(`${app.url}/`);
  assert.deepEqual(await names(page), ["所有任务", "等我处理"]);
});

test("单独打开的详情按 Esc 去上级列表；写到一半的评论换标签页后还在", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  for (let i = 0; i < 12; i++)
    await world
      .as("codex/a")
      .do("comment.create", { issue: "WEB-45", body: `说明 ${i}\n\n第二段` });
  const { comment } = await world
    .as("codex/a")
    .do("comment.create", { issue: "WEB-45", body: "看这里" });
  await page.goto(`${app.url}/issues`);
  await row(page, "WEB-45").getByRole("link").first().click(MOD);
  await tabOf(page, "WEB-45").click();
  await shown(page).locator(".position").waitFor();
  await page.keyboard.press("Escape");
  await page.waitForURL(`${app.url}/project/WEB/issues`);

  await page.goto(`${app.url}/issues/WEB-45#${comment.id}`);
  await shown(page).getByText("看这里").waitFor();
  await until(page, `document.querySelector("main").scrollTop > 100`);
  await page.mouse.move(700, 500);
  await page.mouse.wheel(0, -4000);
  await until(page, `document.querySelector("main").scrollTop === 0`);
  const field = shown(page).getByLabel("评论", { exact: true });
  await field.fill("写到一半");
  await page.mouse.wheel(0, -4000);
  const before = await topOf(page);

  await page.getByRole("button", { name: /^新建标签页/ }).click();
  await shown(page).getByRole("heading", { name: "等我处理" }).waitFor();
  await tabOf(page, "WEB-45").click();
  assert.equal(await field.inputValue(), "写到一半");
  await page.waitForTimeout(300);
  // 不再跳到地址里的那条评论。
  assert.equal(await topOf(page), before);
  await field.press("ControlOrMeta+Enter");
  await shown(page).locator(".comment").getByText("写到一半").waitFor();
});

test("标签的菜单与拖动，任务和导航的右键菜单", async (t) => {
  const { app, page, context } = await openApp(t, browser);
  await page.goto(`${app.url}/issues`);
  await row(page, "WEB-45").click({ button: "right" });
  await page.getByRole("menuitem", { name: "在新标签页打开" }).click();
  const nav = page.getByRole("navigation", { name: "导航" });
  for (const name of ["文档", "项目"]) {
    await nav.getByRole("link", { name, exact: true }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "在新标签页打开" }).click();
  }
  const all = ["所有任务", "WEB-45 修复移动端菜单", "文档", "项目"];
  assert.deepEqual(await names(page), all);

  const tab = (name: string) => strip(page).locator(".tab", { hasText: name });
  await tab("项目").dragTo(tab("所有任务"), { targetPosition: { x: 5, y: 10 } });
  assert.deepEqual(await names(page), ["项目", ...all.slice(0, 3)]);
  assert.equal(page.url(), `${app.url}/issues`);

  const [opened] = await Promise.all([
    context.waitForEvent("page"),
    tab("文档")
      .click({ button: "right" })
      .then(() => page.getByRole("menuitem", { name: "在浏览器的新标签页打开" }).click()),
  ]);
  await opened.waitForURL(`${app.url}/documents`);
  await tabOf(opened, "文档").waitFor();
  assert.equal((await names(opened)).length, 1);
  await opened.close();

  await tab("WEB-45").click({ button: "right" });
  await page.getByRole("menuitem", { name: "关闭右侧标签页" }).click();
  assert.deepEqual(await names(page), ["项目", "所有任务", "WEB-45 修复移动端菜单"]);
  await tab("项目").click({ button: "middle" });
  await tab("WEB-45").click({ button: "right" });
  await page.getByRole("menuitem", { name: "关闭其他标签页" }).click();
  await page.waitForURL(`${app.url}/issues/WEB-45`);
  assert.deepEqual(await names(page), ["WEB-45 修复移动端菜单"]);
  await page.keyboard.press("Escape");
});
