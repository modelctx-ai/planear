import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Browser, Page } from "playwright-core";
import { launch, openApp, until } from "./app.ts";

let browser: Browser;
before(async () => {
  browser = await launch();
});
after(() => browser.close());

const row = (page: Page, issue: string) => page.locator(`[data-issue="${issue}"]`);
const option = (page: Page, name: string) => page.getByRole("option", { name });
const order = (...issues: string[]) =>
  `[...document.querySelectorAll("[data-issue]")].map((row) => row.dataset.issue).join() === "${issues}"`;

test("分组标题右键：选中整组、隐藏后可找回", async (t) => {
  const { app, page } = await openApp(t, browser);
  await page.goto(`${app.url}/issues`);
  const todo = page.locator("h2.group", { hasText: "待办" });
  await todo.click({ button: "right" });
  await page.getByText("选中整组").click();
  await page.getByText("已选 3 条").waitFor();
  await page.keyboard.press("Escape");
  await todo.click({ button: "right" });
  await page.getByText("隐藏此组").click();
  await row(page, "WEB-45").waitFor({ state: "detached" });
  await page.getByText("已隐藏 1 组").click();
  await option(page, "待办").click();
  await row(page, "WEB-45").waitFor();
});

test("手动排序下用 ⌥↑ ⌥↓ 移动，其他排序下提示", async (t) => {
  const { app, page } = await openApp(t, browser);
  await page.goto(`${app.url}/issues`);
  await row(page, "WEB-45").hover();
  await page.keyboard.press("Alt+ArrowDown");
  await page.getByText("先把排序改为手动").waitFor();

  const filter = { all: [{ field: "phase", op: "in", values: ["todo"] }] };
  const display = { sort: [{ field: "manual", direction: "asc" }] };
  await page.goto(`${app.url}/issues?q=${encodeURIComponent(JSON.stringify({ filter, display }))}`);
  await row(page, "WEB-45").waitFor();
  const before = await page
    .locator("[data-issue]")
    .evaluateAll((rows) => rows.map((each) => each.getAttribute("data-issue") ?? ""));
  const [a = "", b = "", c = ""] = before;
  await row(page, a).hover();
  await page.keyboard.press("Alt+ArrowDown");
  await until(page, order(b, a, c));
  await page.keyboard.press("Alt+Shift+ArrowDown");
  await until(page, order(b, c, a));
});

test("选中几条复制链接，打开是只含它们的列表", async (t) => {
  const { app, page } = await openApp(t, browser);
  await page.goto(`${app.url}/issues/WEB-45,API-7,WEB-42`);
  await page.getByRole("heading", { name: "3 条任务" }).waitFor();
  await until(page, order("WEB-45", "API-7", "WEB-42"));
});

test("从列表复制开工指令：说明范围，并要求依次领取", async (t) => {
  const { app, page, context } = await openApp(t, browser);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(`${app.url}/project/WEB/issues`);
  await row(page, "WEB-45").waitFor();
  await page.locator(".page-header").getByRole("button", { name: "更多操作" }).click();
  await page.getByText("复制开工指令").click();
  await page.getByText("Claude Code").click();
  await page.getByText("已复制").waitFor();
  const text = await page.evaluate<string>("navigator.clipboard.readText()");
  assert.match(text, /^\/signal:work 在项目 WEB.*里依次领取/);
});

test("视图：改名、还原改动、从「⋯」删除", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  const lead = world.as("lead");
  const { view } = await lead.do("view.create", {
    name: "高优先级",
    visibility: "shared",
    filter: { all: [{ field: "priority", op: "in", values: ["high"] }] },
  });
  await page.goto(`${app.url}/view/${view.id}`);
  await row(page, "WEB-40").waitFor();
  await page.getByRole("button", { name: "移除条件" }).click();
  await row(page, "WEB-45").waitFor();
  await page.getByRole("button", { name: "还原" }).click();
  await row(page, "WEB-45").waitFor({ state: "detached" });

  const name = page.locator(".page-header").getByRole("textbox");
  await name.fill("先做这些");
  await name.press("Enter");
  await page.locator(".page-header").getByRole("button", { name: "更多操作" }).click();
  await page.getByRole("menuitem", { name: "删除" }).click();
  await page.getByText("确认删除").click();
  await page.waitForURL(`${app.url}/views`);
  const names = (await lead.read("view.list", {})).map((each) => each.name);
  assert.ok(!names.includes("先做这些") && !names.includes("高优先级"));
});

test("用一条回复解决话题：只留问题和结论", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  const codex = world.as("codex/a");
  const { comment } = await codex.do("comment.create", { issue: "WEB-45", body: "菜单宽度？" });
  for (const body of ["先看 320", "定 280"])
    await codex.do("comment.create", { issue: "WEB-45", parent: comment.id, body });
  await page.goto(`${app.url}/issues/WEB-45`);
  const thread = page.locator(".comment", { hasText: "菜单宽度" });
  const reply = thread.locator(".comment-body", { hasText: "定 280" });
  await reply.hover();
  await reply.getByRole("button", { name: "更多操作" }).click();
  await option(page, "用这条回复解决").click();
  await thread.getByText("结论").waitFor();
  assert.equal(await thread.getByText("先看 320").count(), 0);
  await thread.getByText("另外 1 条").click();
  await thread.getByText("先看 320").waitFor();
});

test("一次会话合成一张卡片，连续的属性改动合成一条", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  const codex = world.as("codex/a");
  const lead = world.as("lead");
  for (const priority of ["low", "normal", "high"] as const) {
    const { version } = await world.issue("WEB-45");
    await lead.do("issue.update", { issue: "WEB-45", version, priority });
  }
  const { claim } = await codex.do("issue.claim", { issue: "WEB-45" });
  await codex.do("progress.report", { claim: claim.id, text: "读完样式" });
  await codex.do("claim.release", { claim: claim.id, note: "先停下" });
  await page.goto(`${app.url}/issues/WEB-45`);
  const card = page.locator(".claim-card");
  await card.getByText("已释放").waitFor();
  assert.equal(await card.count(), 1);
  const merged = page.locator(".merged-changes");
  await merged.waitFor();
  assert.match((await merged.textContent()) ?? "", /优先级改为高/);
});

test("时间线：拖整条、拖右端、给没有日期的项目定日期", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  const lead = world.as("lead");
  const { version } = await lead.read("project.get", { project: "WEB" });
  await lead.do("project.update", {
    project: "WEB",
    version,
    startDate: "2026-12-10",
    targetDate: "2026-12-20",
  });
  const dates = async (project: string) => {
    const { startDate, targetDate } = await lead.read("project.get", { project });
    return [startDate, targetDate].join(" ");
  };
  const settles = async (project: string, wanted: string) => {
    for (let i = 0; i < 40 && (await dates(project)) !== wanted; i++) await page.waitForTimeout(50);
    assert.equal(await dates(project), wanted);
  };
  const drag = async (x: number, y: number, by: number) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + by, y, { steps: 4 });
    await page.mouse.up();
  };
  await page.goto(`${app.url}/projects`);
  await page.getByRole("button", { name: "显示", exact: true }).click();
  await page.getByRole("button", { name: "时间线", exact: true }).click();
  await page.keyboard.press("Escape");
  const bar = page.locator('[data-project="WEB"] .span');
  const box = async () => {
    const found = await bar.boundingBox();
    assert.ok(found);
    return found;
  };
  // 一天宽 5px，拖 15px 为三天。
  const whole = await box();
  await drag(whole.x + whole.width / 2, whole.y + 9, 15);
  await settles("WEB", "2026-12-13 2026-12-23");
  const moved = await box();
  await drag(moved.x + moved.width - 2, moved.y + 9, 10);
  await settles("WEB", "2026-12-13 2026-12-25");

  const empty = await page.locator('[data-project="API"] .track').boundingBox();
  const now = await box();
  await page.mouse.click(now.x + 2, (empty?.y ?? 0) + 10);
  await settles("API", "2026-12-13 ");
  await bar.click();
  await page.waitForURL(`${app.url}/project/WEB`);
});

test("标签：选中几个合并到其中一个，先写明改动多少条任务", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  const lead = world.as("lead");
  for (const name of ["体验", "体念"]) {
    const { label } = await lead.do("label.create", { name });
    const { version } = await world.issue("WEB-45");
    await lead.do("issue.update", { issue: "WEB-45", version, addLabels: [label.id] });
  }
  await page.goto(`${app.url}/settings/labels`);
  const line = (name: string) => page.locator(`[data-label="${name}"]`);
  for (const name of ["体验", "体念"]) {
    await line(name).hover();
    await line(name).getByRole("checkbox").click();
  }
  await page.getByRole("toolbar").getByRole("button", { name: "合并" }).click();
  await option(page, "体验").click();
  await page.getByText("合并，改动 1 条任务").click();
  await line("体念").waitFor({ state: "detached" });
  const names = (await world.issue("WEB-45")).labels.map(({ name }) => name);
  assert.ok(names.includes("体验") && !names.includes("体念"));
});

test("团队页：成员可增减，只限该团队的视图排在页签后面", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  const lead = world.as("lead");
  await page.goto(`${app.url}/teams`);
  await page.locator(".empty").getByRole("button", { name: "新建团队" }).waitFor();
  const { team } = await lead.do("team.create", { key: "FE", name: "前端组" });
  const { version } = await lead.read("project.get", { project: "WEB" });
  await lead.do("project.update", { project: "WEB", version, team: team.id });
  await lead.do("view.create", {
    name: "急事",
    visibility: "shared",
    filter: {
      all: [
        { field: "team", op: "in", values: [team.id] },
        { field: "priority", op: "in", values: ["urgent"] },
      ],
    },
  });
  await page.goto(`${app.url}/team/FE`);
  const tabs = page.getByRole("navigation", { name: "前端组" });
  await tabs.getByRole("link", { name: "成员" }).click();
  await page.getByRole("button", { name: "添加成员" }).click();
  await option(page, "codex").click();
  await page.getByRole("button", { name: "移出codex" }).waitFor();
  await tabs.getByRole("link", { name: "急事" }).click();
  await row(page, "WEB-45").waitFor();
  assert.equal(await page.locator("[data-issue]").count(), 1);
});

test("文档的标题可单独复制链接，打开时停在那一节", async (t) => {
  const { app, world, page, context } = await openApp(t, browser);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const body = `# 背景\n\n${"一段。\n\n".repeat(60)}## 验收 方式\n\n${"一段。\n\n".repeat(60)}`;
  const { document } = await world.as("lead").do("document.create", { title: "方案", body });
  await page.goto(`${app.url}/document/${document.id}`);
  const heading = page.getByRole("heading", { name: "验收 方式" });
  await heading.hover();
  await heading.getByRole("button", { name: "复制到这一节的链接" }).click();
  const link = await page.evaluate<string>("navigator.clipboard.readText()");
  await page.goto(`${app.url}/issues`);
  await page.goto(link);
  await heading.waitFor();
  await until(
    page,
    `Math.abs([...document.querySelectorAll("h2")].find((h) => h.textContent.includes("验收")).getBoundingClientRect().top) < 200`,
  );
});

test("手机：底部导航、页签下拉、返回箭头，看板一次一列", async (t) => {
  const { app, page } = await openApp(t, browser);
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(app.url);
  const nav = page.getByRole("navigation", { name: "主要入口" });
  await nav.getByRole("link", { name: "任务", exact: true }).click();
  await row(page, "WEB-45").waitFor();

  const tabs = page.getByRole("navigation", { name: "任务", exact: true });
  await tabs.getByRole("button", { name: "全部" }).click();
  await page.getByRole("menuitem", { name: "待整理" }).click();
  await tabs.getByRole("button", { name: "待整理" }).click();
  await page.getByRole("menuitem", { name: "全部" }).click();

  await row(page, "WEB-42").getByText("接入搜索结果高亮").click();
  await page.waitForURL(`${app.url}/issues/WEB-42`);
  await nav.waitFor({ state: "detached" });
  await page.getByRole("button", { name: "返回", exact: true }).click();
  await row(page, "WEB-45").waitFor();
  // 直接打开的链接没有可退的，去上一级。
  await page.goto(`${app.url}/issues/WEB-45`);
  await page.getByRole("button", { name: "返回", exact: true }).click();
  await page.waitForURL(`${app.url}/project/WEB/issues`);

  await nav.getByRole("button", { name: "更多" }).click();
  await page.getByRole("link", { name: "文档", exact: true }).click();
  await page.waitForURL(`${app.url}/documents`);

  await page.goto(`${app.url}/issues`);
  await row(page, "WEB-45").waitFor();
  await page.keyboard.press("Control+b");
  const column = await page.locator(".column").first().boundingBox();
  assert.equal(column?.width, 358);
});

test("指针停过的任务提前读好，点开不整页刷新，也不再等服务端", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  await world.as("codex/a").do("comment.create", { issue: "WEB-45", body: "图标用哪一套？" });
  await page.goto(`${app.url}/issues`);
  await page.evaluate("window.kept = 1");
  await row(page, "WEB-45").hover();
  const comments = page.waitForResponse(
    (response) => response.request().postData()?.includes("commentList") === true,
  );
  await comments;
  // 之后一律连不上，页面仍能打开。
  await page.route("**/graphql", (route) => route.abort());
  await row(page, "WEB-45").click({ position: { x: 400, y: 12 } });
  await page.waitForURL(`${app.url}/issues/WEB-45`);
  await page.locator(".comment", { hasText: "图标用哪一套" }).waitFor({ timeout: 2000 });
  assert.equal(await page.locator(".loading").count(), 0);
  assert.equal(await page.evaluate("window.kept"), 1);
});

test("任务以前的地址 /issue/<编号> 转到 /issues，正文里写的也一样", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  const old = `${app.url}/issue/WEB-42`;
  const { document } = await world
    .as("lead")
    .do("document.create", { title: "旧链接", body: `见 ${old}` });
  await page.goto(`${old}#later`);
  await page.waitForURL(`${app.url}/issues/WEB-42#later`);
  await page.getByRole("heading", { name: "接入搜索结果高亮" }).waitFor();
  const all = page.getByRole("link", { name: "任务", exact: true }).first();
  assert.equal(await all.getAttribute("aria-current"), null);

  await page.goto(`${app.url}/document/${document.id}`);
  await page.locator("main").getByRole("link", { name: "WEB-42", exact: true }).first().click();
  await page.waitForURL(`${app.url}/issues/WEB-42`);
});

test("长列表里屏幕外的行，滚动到时同样收起放不下的属性", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  const lead = world.as("lead");
  for (let i = 0; i < 60; i++)
    await lead.do("issue.create", {
      project: "WEB",
      title: `第 ${i} 条，标题长到一行放不下，要和右边的属性争位置`.repeat(2),
      labels: ["功能", "搜索"],
      dueDate: "2026-03-01",
    });
  await page.setViewportSize({ width: 900, height: 700 });
  await page.goto(`${app.url}/issues`);
  const rows = page.locator(".row[data-issue]", { hasText: "标题长到一行放不下" });
  await rows.first().and(page.locator("[data-fold]")).waitFor();
  assert.equal(await rows.last().getAttribute("data-fold"), null);
  await rows.last().scrollIntoViewIfNeeded();
  await rows.last().and(page.locator("[data-fold]")).waitFor();
});

test("刷新后先显示存下的内容，连不上服务端也能看；退出后清除", async (t) => {
  const { app, page } = await openApp(t, browser);
  await page.goto(`${app.url}/issues`);
  await row(page, "WEB-45").waitFor();
  /** 浏览器里存下的全部内容。 */
  const stored = `new Promise((done) => {
    const opening = indexedDB.open("keyval-store");
    opening.onsuccess = () => {
      const reading = opening.result.transaction("keyval").objectStore("keyval").get("signal");
      reading.onsuccess = () => done(JSON.stringify(reading.result?.clientState.queries ?? []));
    };
  })`;
  await until(page, `${stored}.then((text) => text.includes("WEB-45"))`);

  await page.route("**/graphql", (route) => route.abort());
  await page.reload();
  await row(page, "WEB-45").waitFor({ timeout: 2000 });
  await page.getByText("连接已断开").waitFor();
  await row(page, "WEB-45").waitFor();
  await page.unroute("**/graphql");

  await page.reload();
  await page.getByRole("button", { name: "我的账户：lead" }).click();
  await page.getByRole("menuitem", { name: "退出登录" }).click();
  await page.getByRole("button", { name: "用令牌登录" }).waitFor();
  await page.waitForTimeout(2500);
  assert.equal(await page.evaluate(stored), "[]");
});
