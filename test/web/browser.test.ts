import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { request } from "node:http";
import { after, before, test } from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { TasksClientExtension } from "@modelcontextprotocol/client/ext/tasks";
import type { Browser, Locator, Page } from "playwright-core";
import { revokeCredential } from "../../src/core/index.ts";
import { type App, launch, openApp, startApp, until } from "./app.ts";

let browser: Browser;
before(async () => {
  browser = await launch();
});
after(() => browser.close());

/** 以 Agent 身份连接同一服务的 MCP。 */
async function connectAgent(app: App) {
  const tasks = new TasksClientExtension();
  const client = new Client(
    { name: "test", version: "1" },
    { versionNegotiation: { mode: "auto" }, extensions: [tasks] },
  );
  const headers = { authorization: `Bearer ${app.agent.token}`, "signal-session": "fe-1" };
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${app.url}/mcp`), { requestInit: { headers } }),
  );
  return { client, tasks };
}

const column = (page: Page, name: string) =>
  page.locator(".column").filter({ has: page.getByRole("heading", { name }) });
const card = (page: Page, issue: string) => page.locator(`[data-issue="${issue}"]`);

test("Agent 提问后等待，人在首页点选项，Agent 得到答复", async (t) => {
  const { app, page } = await openApp(t, browser);
  const { client, tasks } = await connectAgent(app);
  t.after(() => client.close());
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args });
    assert.ok(!result.isError, JSON.stringify(result.content));
    return (result.structuredContent as { data: Record<string, { id: string }> }).data;
  };
  await call("issue_claim", { issue: "WEB-45" });
  const { question } = await call("question_ask", {
    issue: "WEB-45",
    body: "菜单用抽屉还是下拉？",
    options: ["抽屉", "下拉"],
    recommended: 0,
    blocking: true,
  });
  const waiting = await tasks.callTool({
    name: "question_get",
    arguments: { question: question?.id, wait: true },
  });
  assert.ok(waiting.kind === "task");

  // 首页不刷新即出现新提问。
  const asked = page.locator(`[data-question="${question?.id}"]`);
  await asked.getByRole("button", { name: "下拉" }).click();
  await asked.waitFor({ state: "detached" });

  const done = await tasks.waitFor(waiting.task.taskId, { pollIntervalMs: 20 });
  assert.ok(done.status === "completed");
  const { data } = done.result.structuredContent as { data: { answers: { option: number }[] } };
  assert.equal(data.answers[0]?.option, 1);
});

test("首页验收：退回须写原因，通过后离开待验收", async (t) => {
  const { world, page } = await openApp(t, browser);
  const id = await world.pending("API-7");
  const delivery = page.locator(`[data-delivery="${id}"]`);
  await delivery.getByRole("button", { name: "退回" }).click();
  await delivery.getByLabel("退回原因").fill("缺少高亮范围");
  await delivery.getByRole("button", { name: "退回" }).click();
  await delivery.waitFor({ state: "detached" });
  assert.equal((await world.issue("API-7")).deliveries[0]?.review?.note, "缺少高亮范围");

  // 既有提问又有交付的，答复之后才列在待验收。
  const second = await world.pending("WEB-43");
  const other = page.locator(`[data-delivery="${second}"]`);
  assert.equal(await other.count(), 0);
  await page.locator(".question").getByRole("button", { name: "带建议" }).click();
  await page.locator(".question").waitFor({ state: "detached" });
  await other.getByRole("button", { name: "附说明通过…" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "补充结果字段" }).click();
  await dialog.getByLabel("字段").fill("copy");
  await dialog.getByLabel("值", { exact: true }).fill("带建议");
  await dialog.getByRole("button", { name: "通过" }).click();
  await dialog.waitFor({ state: "detached" });
  assert.deepEqual((await world.issue("WEB-43")).result?.fields, { copy: "带建议" });
});

test("首页只用键盘连续处理，结果停留片刻，较多时收起其余", async (t) => {
  const { world, page } = await openApp(t, browser);
  await world.pending("API-7");
  const conditions = [{ upstream: "API-7" }];
  for (let i = 0; i < 6; i++)
    await world.as("lead").do("issue.create", {
      project: "WEB",
      title: `等接口 ${i}`,
      dependencies: { mode: "all", conditions },
    });
  await page.getByRole("link", { name: "另外 2 条" }).waitFor();
  await page.locator(".question.open").waitFor();
  await page.keyboard.press("j");
  await page.keyboard.press("2");
  await page.locator("details.question summary").getByText("带建议").waitFor();
  assert.equal((await world.issue("WEB-43")).questions[0]?.answers[0]?.option, 1);

  // 当前行已落到下一条，先退回看表单，再通过。
  await page.locator(".attention .row.active", { hasText: "API-7" }).waitFor();
  await page.keyboard.press("Alt+Backspace");
  await page.getByLabel("退回原因").press("Escape");
  await page.getByLabel("退回原因").waitFor({ state: "detached" });
  await page.keyboard.press("Alt+Enter");
  await page.getByText("已通过").waitFor();
  assert.equal((await world.issue("API-7")).phase, "done");
  await page.getByText("已通过").waitFor({ state: "detached" });
});

test("评论转为子任务，替别人关注", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  await world.as("lead").do("comment.create", { issue: "WEB-42", body: "还要支持多字段" });
  await page.goto(`${app.url}/issues/WEB-42`);
  await page.locator(".comment").getByRole("button", { name: "更多操作" }).click();
  await page.getByRole("option", { name: "用它新建子任务…" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("标题").fill("多字段高亮");
  await dialog.getByRole("button", { name: "新建任务" }).click();
  await dialog.waitFor({ state: "detached" });
  const [child] = (await world.issue("WEB-42")).children;
  assert.equal(child?.title, "多字段高亮");
  assert.equal((await world.issue(child?.id ?? "")).description, "还要支持多字段");

  await page.getByRole("button", { name: /^关注者/ }).click();
  await page.getByRole("option", { name: "design" }).click();
  await page.getByRole("button", { name: /^关注者.*design/ }).waitFor();
  const { followers } = await world.issue("WEB-42");
  assert.ok(followers.some(({ handle }) => handle === "design"));
});

test("看板拖动执行真实操作，被拒绝时留在原位", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  await page.goto(`${app.url}/project/WEB/issues`);
  await card(page, "WEB-45").dragTo(column(page, "进行中"));
  await column(page, "进行中").locator('[data-issue="WEB-45"]').waitFor();
  assert.equal((await world.issue("WEB-45")).claim?.session.key, "web");

  // 未领取的任务不能直接到待审核。
  await card(page, "WEB-42").dragTo(column(page, "待审核"));
  await page.getByText("WEB-42 尚未领取").waitFor();
  await column(page, "待办").locator('[data-issue="WEB-42"]').waitFor();
  await world.as("lead").do("issue.assign", { issue: "WEB-42", assignee: null });
  // 被阻塞时可写明理由后带阻塞开工。
  await card(page, "WEB-42").dragTo(column(page, "进行中"));
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox").fill("先搭框架");
  await dialog.getByRole("button", { name: "带阻塞开工" }).click();
  await column(page, "进行中").locator('[data-issue="WEB-42"]').waitFor();
  assert.equal((await world.issue("WEB-42")).claim?.blockedReason, "先搭框架");

  await card(page, "WEB-45").dragTo(column(page, "待审核"));
  await dialog.getByPlaceholder("做了什么，如何验证").fill("改用抽屉");
  await dialog.getByRole("button", { name: "交付" }).click();
  await column(page, "待审核").locator('[data-issue="WEB-45"]').waitFor();
});

test("筛选、保存视图，再次打开结果相同", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  await page.goto(`${app.url}/issues`);
  await card(page, "WEB-45").waitFor();
  await page.keyboard.press("f");
  await page.getByRole("option", { name: "标签", exact: true }).click();
  await page.getByRole("option", { name: "领域 / 搜索" }).click();
  await page.keyboard.press("Escape");
  await card(page, "WEB-45").waitFor({ state: "detached" });
  const shown = () => page.locator("[data-issue]").count();
  assert.equal(await shown(), 5);

  await page.getByRole("button", { name: "存为视图" }).click();
  // 名称按条件先填好。
  await until(page, `document.querySelector(".save-view [name=name]").value === "领域 / 搜索"`);
  await page.getByLabel("名称").fill("跨项目搜索");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("heading", { name: "跨项目搜索" }).waitFor();
  await card(page, "API-7").waitFor();
  assert.equal(await shown(), 5);
  const saved = (await world.as("lead").read("view.list", {})).find((v) => v.name === "跨项目搜索");
  assert.equal(saved?.visibility, "shared");
});

test("快捷键：移动、改优先级、搜索跳转、新建", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  await page.keyboard.press("g");
  await page.keyboard.press("e");
  await page.waitForURL(`${app.url}/issues`);
  await card(page, "API-7").waitFor();
  await page.keyboard.press("j");
  const first = await page.locator(".row.active").getAttribute("data-issue");
  await page.keyboard.press("p");
  await page.keyboard.type("低");
  await page.keyboard.press("Enter");
  await page.locator(`[data-issue="${first}"]`).getByRole("img", { name: "低" }).waitFor();
  assert.equal((await world.issue(first ?? "")).priority, "low");

  await page.keyboard.press("Control+k");
  await page.keyboard.type("移动端");
  await page.getByRole("option", { name: "WEB-45" }).click();
  await page.waitForURL(`${app.url}/issues/WEB-45`);

  await page.keyboard.press("c");
  await page.getByLabel("标题").last().fill("补充埋点");
  await page.keyboard.press("Control+Enter");
  // 停在原页面，从提示打开。
  assert.equal(page.url(), `${app.url}/issues/WEB-45`);
  await page.getByRole("button", { name: "打开" }).click();
  await page.getByRole("heading", { name: "补充埋点" }).waitFor();
});

test("编辑描述时他人先改：保留草稿，再次保存才覆盖", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  await page.goto(`${app.url}/issues/WEB-45`);
  await page.getByRole("button", { name: "添加描述" }).click();
  const editor = page.getByRole("textbox", { name: "描述", exact: true });
  await editor.fill("我的草稿");
  const { version } = await world.issue("WEB-45");
  await world
    .as("codex/a")
    .do("issue.update", { issue: "WEB-45", version, description: "他人的内容" });
  await editor.press("Control+Enter");
  await page.getByText("描述在你编辑时已被修改").waitFor();
  assert.equal(await editor.inputValue(), "我的草稿");
  assert.equal((await world.issue("WEB-45")).description, "他人的内容");
  await editor.press("Control+Enter");
  await page.locator(".editable").getByText("我的草稿").waitFor();
  assert.equal((await world.issue("WEB-45")).description, "我的草稿");
});

test("收件箱打开即已读；复制开工指令", async (t) => {
  const { app, world, page, context } = await openApp(t, browser);
  await world
    .as("codex/a")
    .do("comment.create", { issue: "WEB-45", body: "@lead 编码是 UTF-8，参见 WEB-42" });
  await page.goto(`${app.url}/inbox`);
  await page.getByRole("button", { name: /WEB-45/ }).click();
  await page.locator(".split-detail").getByRole("link", { name: "WEB-42" }).waitFor();
  assert.equal(await page.getByRole("link", { name: "UTF-8" }).count(), 0);
  await page.locator(".topic.unread", { hasText: "WEB-45" }).waitFor({ state: "detached" });

  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: "复制开工指令" }).click();
  await page.getByRole("option", { name: "/signal:work WEB-45" }).click();
  await page.getByText("已复制").waitFor();
  const copied = await page.evaluate("navigator.clipboard.readText()");
  assert.equal(copied, "/signal:work WEB-45");
});

test("讨论、项目概览、活动、表格都能打开，窄屏不横向溢出", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  const { discussion } = await world
    .as("codex/a")
    .do("discussion.create", { project: "WEB", title: "字段命名", body: "引用 API-7" });
  await page.goto(`${app.url}/project/WEB/discussions/${discussion.id}`);
  await page.getByLabel("回复").fill("同意");
  await page.keyboard.press("Control+Enter");
  await page.locator(".comment-body", { hasText: "同意" }).waitFor();
  await page.getByRole("link", { name: "活动" }).click();
  await page.locator(".event", { hasText: "回复了讨论" }).waitFor();
  await page.getByRole("link", { name: "codex" }).first().click();
  await page.waitForURL(`${app.url}/member/codex`);
  await page.getByRole("link", { name: "活动" }).click();
  await page.locator(".event", { hasText: "字段命名" }).getByText("发起了讨论").waitFor();
  await page.goto(`${app.url}/issues`);
  await page.getByRole("button", { name: "显示", exact: true }).click();
  await page.getByRole("button", { name: "表格" }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("columnheader", { name: "优先级" }).waitFor();

  await page.setViewportSize({ width: 390, height: 800 });
  const paths = [
    "/",
    "/issues",
    "/issues/WEB-43",
    "/project/WEB",
    "/inbox",
    "/my/created",
    "/my/activity",
  ];
  paths.push("/projects", "/documents", "/drafts", "/views", "/members", "/teams");
  paths.push("/settings", "/settings/labels", "/settings/project/WEB", "/member/codex");
  for (const path of paths) {
    await page.goto(app.url + path);
    await page.locator(".page-header").first().waitFor();
    const overflow = await page.evaluate(
      "document.documentElement.scrollWidth - document.documentElement.clientWidth",
    );
    assert.equal(overflow, 0, path);
  }
});

test("显示选项：嵌套子任务、隐藏已结束，存入视图后原样打开", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  await page.goto(`${app.url}/issues`);
  await card(page, "WEB-44").waitFor();
  await page.getByRole("button", { name: "显示", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "显示" });
  await panel.getByLabel("子分组").selectOption({ label: "优先级" });
  await panel.getByLabel("已结束的任务").selectOption({ label: "不显示" });
  await panel.getByRole("switch", { name: "嵌套子任务" }).click();
  await panel.getByRole("button", { name: "创建者" }).click();
  await page.keyboard.press("Escape");
  await card(page, "WEB-44").waitFor({ state: "detached" });
  await page.getByText("2 条被显示选项隐藏").waitFor();
  // WEB-42 的父任务在另一组，淡显在它上方。
  assert.match((await page.locator(".row.context").textContent()) ?? "", /WEB-40/);

  await page.keyboard.press("Alt+v");
  await page.getByLabel("名称").fill("按层级");
  await page.getByLabel("仅自己可见").check();
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.waitForURL(/\/view\//);
  await page.locator(".row.context").waitFor();
  const view = (await world.as("lead").read("view.list", {})).find((v) => v.name === "按层级");
  assert.equal(view?.visibility, "private");
  assert.deepEqual(view?.display.subGroupBy, { field: "priority" });
  assert.deepEqual([view?.display.ended, view?.display.nested], ["none", true]);
  assert.ok(view?.display.properties?.includes("creator"));
  // 显示选项不改变视图成员。
  const { total } = await world.as("lead").read("view.issues", { view: view?.id ?? "" });
  assert.equal(total, 8);
});

test("设置：标签、项目状态与工作空间", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  const lead = world.as("lead");
  await page.goto(`${app.url}/settings`);
  await page.getByLabel("时区").fill("Mars/Base");
  await page.keyboard.press("Enter");
  await page.getByText("无效的时区").waitFor();
  assert.equal(await page.getByLabel("时区").inputValue(), "UTC");
  await page.getByLabel("时区").fill("Asia/Shanghai");
  await page.keyboard.press("Enter");
  await until(page, "document.activeElement === document.body");

  await page.getByRole("link", { name: "标签" }).click();
  await page.getByLabel("新标签组").fill("平台");
  await page.keyboard.press("Enter");
  const group = page.locator(".settings section", { has: page.locator('input[value="平台"]') });
  await group.getByLabel("新标签").fill("安卓");
  await page.keyboard.press("Enter");
  await group.locator('input[value="安卓"]').waitFor();
  const actions = group.getByRole("button", { name: "安卓的操作" });
  await actions.click();
  await page.getByRole("menuitem", { name: "停用" }).click();
  await group.locator(".disabled").waitFor();
  const label = (await lead.read("label.list", {})).find((l) => l.name === "安卓");
  assert.deepEqual([label?.group?.name, label?.disabled], ["平台", true]);
  await actions.click();
  await page.getByRole("menuitem", { name: "移到组" }).click();
  await page.getByRole("option", { name: "未分组" }).click();
  await group.locator('input[value="安卓"]').waitFor({ state: "detached" });
  const moved = (await lead.read("label.list", {})).find((l) => l.name === "安卓");
  assert.equal(moved?.group, null);
  assert.equal((await lead.read("workspace.get", {})).timeZone, "Asia/Shanghai");

  await page.goto(`${app.url}/project/WEB`);
  await page.getByRole("link", { name: "项目设置" }).click();
  await page.getByRole("button", { name: "在待办阶段新增状态" }).click();
  await page.getByPlaceholder("状态名称").fill("已排期");
  await page.keyboard.press("Enter");
  const status = (name: string) => page.locator(`[data-status="${name}"]`);
  await status("已排期").dragTo(status("待办"));
  await until(
    page,
    `[...document.querySelectorAll("[data-status]")].map((e) => e.dataset.status).indexOf("已排期") === 1`,
  );
  await page.getByRole("button", { name: "待办的操作" }).click();
  await page.getByRole("option", { name: "删除" }).click();
  await page.getByRole("option", { name: "已排期" }).click();
  await status("待办").waitFor({ state: "detached" });
  assert.equal((await world.issue("WEB-45")).status.name, "已排期");
});

test("项目：改健康度、看板拖动、时间线，选项下次沿用", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  const { version } = await world.as("lead").read("project.get", { project: "WEB" });
  await world.as("lead").do("project.update", { project: "WEB", version, health: "on_track" });
  await page.goto(`${app.url}/projects`);
  const project = page.locator('[data-project="WEB"]');
  await project.getByRole("button", { name: "正常" }).click();
  await page.getByRole("option", { name: "有风险" }).click();
  await project.getByRole("img", { name: "有风险" }).waitFor();
  const show = async (layout: string) => {
    await page.getByRole("button", { name: "显示", exact: true }).click();
    await page.getByRole("button", { name: layout, exact: true }).click();
    await page.keyboard.press("Escape");
  };
  await show("看板");
  // 只有拖到别的列上才标出那一列。每处移动两次：第一次只触发 dragenter。
  const marked = page.locator(".column[data-over]");
  const over = async (target: Locator) => {
    await target.hover();
    await target.hover();
  };
  await project.hover();
  await page.mouse.down();
  // 目标列在画面外，移过去时看板会滚动，要先在原处拖起来。
  await project.hover({ position: { x: 20, y: 20 } });
  await over(column(page, "已完成"));
  await marked.getByRole("heading", { name: "已完成" }).waitFor();
  await over(page.locator(".column").filter({ has: project }));
  await marked.waitFor({ state: "detached" });
  await over(column(page, "已暂停"));
  await marked.getByRole("heading", { name: "已暂停" }).waitFor();
  await page.mouse.up();
  await marked.waitFor({ state: "detached" });
  await column(page, "已暂停").locator('[data-project="WEB"]').waitFor();
  const saved = await world.as("lead").read("project.get", { project: "WEB" });
  assert.deepEqual([saved.state, saved.health], ["paused", "at_risk"]);
  await show("时间线");
  await page.reload();
  await page.locator(".timeline [data-project]").first().waitFor();
  // 日期都已过去的项目，打开时仍在画面里。
  const lead = world.as("lead");
  for (const { key, version } of await lead.read("project.list", {}))
    await lead.do("project.update", {
      project: key,
      version,
      startDate: "2020-01-10",
      targetDate: "2020-03-10",
    });
  await page.reload();
  const bar = page.locator('.timeline [data-project="WEB"] .span');
  await bar.waitFor();
  const name = await page.locator('.timeline [data-project="WEB"] .timeline-name').boundingBox();
  const span = await bar.boundingBox();
  assert.ok(name && span && span.x + span.width > name.x + name.width);
});

test("草稿：评论自动保存，关闭新建任务时保存，发出后消失", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  const lead = world.as("lead");
  await page.goto(`${app.url}/issues/WEB-42`);
  const comment = page.getByRole("textbox", { name: "评论" });
  await comment.fill("写到一半");
  // 不等自动保存就离开。
  await page.getByRole("link", { name: "草稿" }).click();
  await page.getByRole("button", { name: /写到一半/ }).click();
  await until(page, `document.querySelector(".composer textarea")?.value === "写到一半"`);
  await comment.fill("写完了");
  await page.keyboard.press("Control+Enter");
  await page.locator(".comment", { hasText: "写完了" }).waitFor();
  assert.deepEqual(await lead.read("draft.list", {}), []);

  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "新建任务 C" }).click();
  await page.getByRole("textbox", { name: "标题" }).last().fill("补充埋点");
  await page.keyboard.press("Alt+p");
  await page.getByRole("option", { name: "高" }).click();
  await page.keyboard.press("Escape");
  await page.getByText("已存为草稿").waitFor();
  await page.getByRole("link", { name: "草稿" }).click();
  await page.getByRole("button", { name: "补充埋点" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "新建任务" }).click();
  await page
    .getByText(/^已新建/)
    .locator("..")
    .getByRole("button", { name: "打开" })
    .click();
  await page.getByRole("heading", { name: "补充埋点" }).waitFor();
  const created = await world.issue(page.url().split("/").at(-1) ?? "");
  assert.equal(created.priority, "high");
  assert.deepEqual(await lead.read("draft.list", {}), []);
});

test("文档：新建、编辑、提到的任务列出它、恢复旧版本", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  await page.goto(`${app.url}/project/WEB/documents`);
  await page.getByRole("button", { name: "新建文档" }).click();
  await page.getByRole("dialog").getByLabel("标题").fill("高亮规范");
  await page.getByRole("dialog").getByRole("button", { name: "新建" }).click();
  await page.waitForURL(/\/document\//);
  const write = async (open: () => Promise<void>, text: string) => {
    await open();
    await page.getByRole("textbox", { name: "正文" }).fill(text);
    await page.keyboard.press("Control+Enter");
    await page.locator(".markdown", { hasText: text }).waitFor();
  };
  await write(() => page.getByRole("button", { name: "添加正文" }).click(), "WEB-42 按区间渲染");
  await write(() => page.locator(".markdown").click({ position: { x: 300, y: 8 } }), "改没了");
  assert.deepEqual((await world.issue("WEB-42")).documents, []);
  await page.getByRole("button", { name: "更多操作" }).click();
  await page.getByRole("option", { name: "历史版本" }).click();
  await page.getByRole("dialog").locator("del", { hasText: "按区间渲染" }).waitFor();
  await page.keyboard.press("ArrowDown");
  await page.getByRole("button", { name: "恢复此版本" }).click();
  await page.locator("article .markdown", { hasText: "按区间渲染" }).waitFor();
  await page.getByRole("link", { name: "WEB-42" }).click();
  await page.locator(".properties").getByRole("link", { name: "高亮规范" }).waitFor();
});

test("团队与周期：新建团队、加入项目、排入周期、结束时移到新周期", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  const lead = world.as("lead");
  await page.getByRole("button", { name: "新建团队" }).click();
  await page.getByRole("dialog").getByLabel("名称").fill("前端");
  await page.getByRole("dialog").getByLabel("短码").fill("fe");
  await page.getByRole("dialog").getByRole("button", { name: "新建" }).click();
  await page.waitForURL(/\/team\/FE$/);
  await page.locator(".tabs").getByRole("link", { name: "周期" }).click();
  await page.locator(".empty").getByRole("button", { name: "新建周期" }).click();
  await page.locator('[data-cycle="1"]').waitFor();

  await page.goto(`${app.url}/project/WEB`);
  await page.getByRole("button", { name: "团队", exact: true }).click();
  await page.getByRole("option", { name: "前端" }).click();
  await page.goto(`${app.url}/issues/WEB-45`);
  await page.getByRole("button", { name: "周期", exact: true }).click();
  await page.getByRole("option", { name: "周期 1" }).click();

  await page.locator(".sidebar").getByRole("link", { name: "周期 1" }).click();
  await page.locator('[data-issue="WEB-45"]').waitFor();
  await page.getByRole("button", { name: "结束周期" }).click();
  await page.getByRole("dialog").getByText("1 条未完成的任务移到").waitFor();
  await page.getByRole("dialog").getByRole("button", { name: "结束" }).click();
  await page.locator(".sidebar").getByRole("link", { name: "周期 2" }).click();
  await page.locator('[data-issue="WEB-45"]').waitFor();
  const cycles = await lead.read("cycle.list", { team: "FE" });
  assert.deepEqual(
    cycles.map((c) => [c.number, c.state, c.completion.total]),
    [
      [1, "closed", 1],
      [2, "current", 1],
    ],
  );
});

test("里程碑与项目标签：概览中新建，任务归入后按里程碑查看", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  await page.goto(`${app.url}/project/WEB`);
  await page.getByRole("button", { name: "新建里程碑" }).click();
  await page.getByLabel("里程碑名称").fill("公测");
  await page.keyboard.press("Enter");
  await page.locator(".milestone", { hasText: "公测" }).waitFor();
  const [label] = await world.as("lead").read("label.list", {});
  assert.ok(label);
  await page.getByLabel("标签", { exact: true }).click();
  await page.getByRole("option", { name: label.name }).click();
  await page.locator(".properties .chip", { hasText: label.name }).waitFor();

  await page.goto(`${app.url}/issues/WEB-42`);
  await page.getByRole("button", { name: "里程碑", exact: true }).click();
  await page.getByRole("option", { name: "公测" }).click();
  await page.goto(`${app.url}/project/WEB`);
  await page.locator(".milestone", { hasText: "0/1" }).getByRole("link").click();
  await card(page, "WEB-42").waitFor();
  assert.equal(await page.locator("[data-issue]").count(), 1);
});

test("项目视图：筛选后保存，修改后更新，收藏进侧栏", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  await page.goto(`${app.url}/projects`);
  await page.getByRole("button", { name: "筛选" }).click();
  await page.getByRole("option", { name: "负责人" }).click();
  await page.getByRole("option", { name: "无负责人" }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "存为视图" }).click();
  await page.getByLabel("名称").fill("没人负责");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.waitForURL(/\/projects\/pvw_/);
  await page.getByRole("button", { name: /^收藏 / }).click();
  await page.locator(".sidebar").getByRole("link", { name: "没人负责" }).waitFor();
  await page.getByRole("button", { name: "显示", exact: true }).click();
  await page.getByRole("button", { name: "看板", exact: true }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "更新", exact: true }).click();
  await page.getByRole("button", { name: "更新", exact: true }).waitFor({ state: "detached" });
  const [view] = await world.as("lead").read("project_view.list", {});
  assert.deepEqual([view?.filter.lead, view?.display.layout], [["none"], "board"]);
});

test("成员：新建并拿到一次性令牌，停用后令牌失效且不能再指派", async (t) => {
  const { app, page, context } = await openApp(t, browser);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(`${app.url}/settings/members`);
  await page.getByRole("button", { name: "新建 Agent" }).click();
  await page.getByRole("dialog").getByLabel("标识").fill("designer");
  await page.getByRole("dialog").getByRole("button", { name: "新建" }).click();
  const token = await page.getByLabel("令牌", { exact: true }).inputValue();
  await page.getByRole("dialog").getByRole("button", { name: "复制" }).click();
  await page.getByText("已复制").waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "活动" }).click();
  await page.getByRole("link", { name: "活动" }).click();
  await page.getByText("还没有操作").waitFor();
  await page.getByRole("button", { name: "成员设置" }).click();
  const status = async () =>
    (
      await fetch(`${app.url}/graphql`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          "signal-session": "s-1",
        },
        body: JSON.stringify({ query: "{ __typename }" }),
      })
    ).status;
  assert.equal(await status(), 200);
  await page.getByRole("button", { name: "停用" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText("1 份令牌立即失效").waitFor();
  assert.equal(await status(), 200);
  await dialog.getByRole("button", { name: "停用" }).click();
  await page.getByRole("button", { name: "启用" }).waitFor();
  assert.equal(await status(), 401);
  await page.goto(`${app.url}/issues/WEB-45`);
  await page.locator(".properties").getByRole("button", { name: "经办人" }).click();
  await page.getByRole("option", { name: "无经办人" }).waitFor();
  assert.equal(await page.getByRole("option", { name: "designer" }).count(), 0);
});

test("接入：复制命令；客户端请求授权，人选身份并允许后，客户端换到令牌", async (t) => {
  const { app, page, context } = await openApp(t, browser);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(`${app.url}/settings/members`);
  await page.getByRole("button", { name: "接入" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Codex" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "复制" }).click();
  await page.getByText("已复制").waitFor();
  const copied = await page.evaluate("navigator.clipboard.readText()");
  assert.equal(copied, `codex mcp add signal --url ${app.url}/mcp`);

  // 本机的客户端，用 Signal 自己的一个地址接收返回。
  const redirect = `${app.url}/health`;
  const registered = await fetch(`${app.url}/oauth/register`, {
    method: "POST",
    body: JSON.stringify({ client_name: "Claude Code (signal)", redirect_uris: [redirect] }),
  });
  const { client_id } = JSON.parse(await registered.text());
  const verifier = "v".repeat(43);
  const ask = async () => {
    const query = new URLSearchParams({
      ...{ response_type: "code", client_id, redirect_uri: redirect, state: "s" },
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
    });
    await page.goto(`${app.url}/authorize?${query}`);
    await page.getByRole("heading", { name: "允许 Claude Code 接入" }).waitFor();
  };
  await ask();
  assert.equal(await page.getByLabel("标识").inputValue(), "claude-code");
  await page.getByRole("button", { name: "允许" }).click();
  await page.waitForURL(/\/health\?/);
  const code = new URL(page.url()).searchParams.get("code") ?? "";
  const exchanged = await fetch(`${app.url}/oauth/token`, {
    method: "POST",
    body: new URLSearchParams({
      ...{ grant_type: "authorization_code", code, client_id, redirect_uri: redirect },
      code_verifier: verifier,
    }),
  });
  assert.equal(exchanged.status, 200);

  // 再次接入时默认仍用它；这次拒绝。
  await ask();
  assert.ok(await page.getByRole("radio", { name: "Claude Code" }).isChecked());
  await page.getByRole("button", { name: "拒绝" }).click();
  await page.waitForURL(/error=access_denied/);

  // 客户端在别的机器上时不跳转，给出在那里运行的命令。
  await ask();
  await page.getByRole("button", { name: "在别的机器" }).click();
  await page.getByRole("button", { name: "允许" }).click();
  const command = await page.getByLabel("命令").inputValue();
  assert.ok(command.startsWith(`curl '${redirect}?iss=`), command);

  // 那台机器显示代码，人在这里输入。
  const post = async (path: string, body: string | URLSearchParams) =>
    JSON.parse(await (await fetch(app.url + path, { method: "POST", body })).text());
  const grant = "urn:ietf:params:oauth:grant-type:device_code";
  const input = { client_name: "Codex · p-mini", grant_types: [grant] };
  const device = await post("/oauth/register", JSON.stringify(input));
  const asked = await post("/oauth/device", new URLSearchParams({ client_id: device.client_id }));
  await page.goto(`${app.url}/device`);
  await page.getByLabel("代码").fill(asked.user_code);
  await page.getByRole("button", { name: "继续" }).click();
  await page.getByText(asked.user_code).waitFor();
  assert.ok(await page.getByRole("radio", { name: "codex" }).isChecked());
  await page.getByRole("button", { name: "允许" }).click();
  await page.getByRole("heading", { name: "可以回到客户端了" }).waitFor();
});

test("邀请：管理员生成链接，对方注册后进入团队，退出后能用密码登录，也可由管理员重设密码", async (t) => {
  const { app, world, page, context } = await openApp(t, browser);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  // 注册入口用真实时钟，样例的时钟停在年初，那时生成的链接已过期。
  world.clock = Date.now();
  await world.as("lead").do("team.create", { key: "FE", name: "前端", members: [] });
  page.setDefaultTimeout(8000);
  const copied = async (label: string) => {
    const value = await page.getByLabel(label, { exact: true }).inputValue();
    await page.getByRole("dialog").getByRole("button", { name: "复制" }).click();
    await page.getByRole("dialog").waitFor({ state: "detached" });
    return value;
  };
  await page.goto(`${app.url}/settings/teams`);
  await page.getByRole("button", { name: "添加成员" }).click();
  await page.getByRole("option", { name: "邀请新成员" }).click();
  assert.ok(await page.getByRole("checkbox", { name: "前端" }).isChecked());
  await page.getByRole("button", { name: "生成链接" }).click();
  const link = await copied("邀请链接");

  // 对方在另一个浏览器里打开。
  const other = await browser.newContext({ locale: "zh-CN" });
  t.after(() => other.close());
  const guest = await other.newPage();
  guest.setDefaultTimeout(8000);
  await guest.goto(link);
  await guest.getByRole("heading", { name: "加入前端" }).waitFor();
  await guest.getByLabel("名称", { exact: true }).fill("安娜");
  await guest.getByLabel("登录名").fill("lead");
  await guest.getByLabel("新密码").fill("correct horse battery");
  await guest.getByRole("button", { name: "注册", exact: true }).click();
  await guest.getByRole("alert").getByText("登录名 lead 已被使用").waitFor();
  await guest.getByLabel("登录名").fill("anna");
  await guest.getByRole("button", { name: "注册", exact: true }).click();
  await guest.waitForURL(`${app.url}/team/FE`);

  // 普通成员看不到邀请入口，也改不了别人。
  await guest.goto(`${app.url}/settings/members`);
  await guest.getByRole("button", { name: "新建 Agent" }).waitFor();
  assert.equal(await guest.getByRole("button", { name: "邀请成员" }).count(), 0);
  await guest.getByRole("link", { name: /^lead/ }).click();
  await guest.getByText("登录名").waitFor();
  assert.equal(await guest.getByRole("textbox").count(), 0);

  const logIn = async (password: string) => {
    await guest.goto(app.url);
    await guest.getByRole("button", { name: /^我的账户/ }).click();
    await guest.getByRole("menuitem", { name: "退出登录" }).click();
    await guest.getByLabel("登录名").fill("anna");
    await guest.getByLabel("密码", { exact: true }).fill(password);
    await guest.getByRole("button", { name: "登录", exact: true }).click();
    await guest.getByRole("heading", { name: "等我处理" }).waitFor();
  };
  await logIn("correct horse battery");

  await page.goto(`${app.url}/settings/members/anna`);
  await page.getByRole("button", { name: "重设密码" }).click();
  await guest.goto(await copied("重设密码的链接"));
  await guest.getByLabel("新密码").fill("another long password");
  await guest.getByRole("button", { name: "保存并登录" }).click();
  await guest.getByRole("heading", { name: "等我处理" }).waitFor();
  await logIn("another long password");

  // 已有账号的人打开链接，直接加入。
  await page.goto(link);
  await page.getByRole("button", { name: "加入", exact: true }).click();
  await page.waitForURL(`${app.url}/team/FE`);
  const [team] = await world.as("lead").read("team.list", {});
  assert.deepEqual(team?.members.map((m) => m.handle).toSorted(), ["anna", "lead"]);

  await page.goto(`${app.url}/settings/members`);
  await page.getByRole("button", { name: "撤销" }).click();
  await page.getByRole("heading", { name: "邀请链接" }).waitFor({ state: "detached" });
  await guest.goto(link);
  await guest.getByRole("heading", { name: "邀请链接无效或已过期" }).waitFor();
});

test("用令牌登录的人在自己的账号页设置密码", async (t) => {
  const { app, page } = await openApp(t, browser);
  await page.goto(`${app.url}/settings/account`);
  await page.getByRole("button", { name: "设置密码" }).click();
  await page.getByLabel("新密码").fill("correct horse battery");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("button", { name: "修改密码" }).click();
  await page.getByLabel("当前密码").fill("wrong");
  await page.getByLabel("新密码").fill("another long password");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByText("当前密码不正确").waitFor();
  await page.getByLabel("当前密码").fill("correct horse battery");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("dialog").waitFor({ state: "detached" });
});

test("撤销令牌后网页回到登录", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  await revokeCredential(world.db, app.human.id);
  await page.getByRole("button", { name: "用令牌登录" }).click();
  await page.getByLabel("令牌").fill(app.agent.token);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await page.getByRole("alert").getByText("令牌无效，或不属于人").waitFor();
});

test("筛选：多个标签、或、嵌套与相对日期，存成视图后服务端得到相同条件", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  const lead = world.as("lead");
  const { version } = await world.issue("API-8");
  await lead.do("issue.update", { issue: "API-8", version, dueDate: "2026-01-10" });
  const bar = page.getByRole("list", { name: "筛选条件" });
  const option = (name: string) => page.getByRole("option", { name, exact: true }).click();
  const shows = async (...issues: string[]) => {
    const wanted = issues.sort().join();
    let shown = "";
    for (let tries = 0; tries < 50 && (tries === 0 || shown !== wanted); tries++) {
      await page.waitForTimeout(100);
      shown = await page.evaluate(
        `[...document.querySelectorAll("[data-issue]")].map((row) => row.dataset.issue).sort().join()`,
      );
    }
    assert.equal(shown, wanted);
  };
  await page.goto(`${app.url}/issues`);
  await card(page, "WEB-44").waitFor();

  // 同时具备两个标签。
  await page.keyboard.press("f");
  await option("标签");
  await option("领域 / 搜索");
  await option("领域 / 前端");
  await page.keyboard.press("Escape");
  await bar.getByRole("button", { name: "含任一" }).click();
  await option("全含");
  await shows("WEB-41", "WEB-42");

  // 整体改为「或」，再加一组「且」。
  await page.keyboard.press("f");
  await option("条件组");
  await option("截止日期");
  await option("今天");
  await shows();
  await bar.getByRole("button", { name: "且" }).click();
  await shows("WEB-41", "WEB-42", "API-8");
  await bar.getByRole("button", { name: "添加条件" }).click();
  await option("状态");
  await page.getByRole("option", { name: "已完成" }).click();
  await page.keyboard.press("Escape");
  const nested = bar.getByRole("list", { name: "条件组" });
  await nested.getByRole("button", { name: "或" }).click();
  await shows("WEB-41", "WEB-42");
  await nested.getByRole("button", { name: "是" }).click();
  await option("不是");
  await shows("WEB-41", "WEB-42", "API-8");

  // 不晚于今天改为从昨天到三天后。
  await nested.getByRole("button", { name: "不晚于" }).click();
  await option("介于");
  await option("昨天");
  await nested.getByRole("button", { name: "今天" }).click();
  await page.keyboard.type("5");
  await option("5 天后");
  await shows("WEB-41", "WEB-42", "API-8");

  await page.getByRole("button", { name: "存为视图" }).click();
  await page.getByLabel("名称").fill("临期");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("heading", { name: "临期" }).waitFor();
  await shows("WEB-41", "WEB-42", "API-8");
  const view = (await lead.read("view.list", {})).find((v) => v.name === "临期");
  assert.partialDeepStrictEqual(view?.filter, {
    any: [
      { field: "label", op: "all" },
      {
        all: [
          { field: "due", op: "between", from: "today-1", to: "today+5" },
          { field: "phase", op: "not_in", values: ["done"] },
        ],
      },
    ],
  });
});

test("Agent 建的复杂视图可在网页逐项修改", async (t) => {
  const year = new Date().getFullYear();
  const { app, world, page } = await openApp(t, browser);
  await world.claim("codex/a", "WEB-45");
  const created = await world.as("lead").do("view.create", {
    name: "复杂",
    filter: {
      any: [
        {
          all: [
            { field: "status", op: "in", values: ["WEB/待办"] },
            { field: "label_group", op: "empty", value: "类型" },
            { field: "assignee", op: "not_empty" },
            { field: "creator_kind", op: "is", value: "agent" },
          ],
        },
        { field: "claimant_session", op: "in", values: ["@codex/a"] },
        { field: "parent", op: "in", values: ["WEB-40"] },
        { field: "comment", op: "matches", value: "抽屉" },
        { field: "ended", op: "between", from: `${year}-01-01` },
        { field: "question_addressee", op: "empty" },
        { field: "archived", op: "is", value: "only" },
      ],
    },
  });
  await page.goto(`${app.url}/view/${created.view.id}`);
  const bar = page.getByRole("list", { name: "筛选条件" });
  await bar.getByRole("button", { name: "WEB-40" }).waitFor();
  await bar.getByText("codex/a").waitFor();
  const chips = (await bar.locator(":scope > li > .condition").allInnerTexts()).map((text) =>
    text.replace(/\s+/g, " ").trim(),
  );
  assert.deepEqual(chips, [
    "具体状态 是 WEB 待办 且 标签 是 类型 / 无 且 经办人 不是 无 且 创建者类型 是 Agent",
    "会话 是 codex/a",
    "父任务 是 WEB-40",
    "评论包含 “抽屉”",
    "结束日期 不早于 1月1日",
    "答复对象 是 未指定",
    "仅归档",
  ]);

  const chip = (text: string) => bar.locator(":scope > li > .condition").filter({ hasText: text });
  const option = (name: string | RegExp) => page.getByRole("option", { name }).click();
  await chip("具体状态").getByRole("button", { name: "类型 / 无" }).click();
  await option("类型 / 缺陷");
  await page.keyboard.press("Escape");
  await chip("具体状态").getByRole("button", { name: "Agent" }).click();
  await option("人");
  await page.keyboard.press("Escape");
  await chip("具体状态").getByRole("button", { name: "不是" }).click();
  await chip("父任务").getByRole("button", { name: "WEB-40" }).click();
  await page.getByRole("combobox", { name: "父任务" }).fill("API-8");
  await option(/API-8/);
  await chip("评论包含").getByRole("button", { name: "抽屉" }).click();
  await page.getByLabel("文字").fill("菜单");
  await page.getByRole("button", { name: "确定" }).click();
  await chip("结束日期").getByRole("button", { name: "1月1日" }).click();
  await option("指定日期…");
  await page.getByLabel("日期", { exact: true }).fill(`${year}-01-05`);
  await page.getByRole("button", { name: "确定" }).click();
  for (const text of ["会话", "答复对象", "仅归档"]) {
    await chip(text).getByRole("button", { name: "移除条件" }).click();
  }
  await page.getByRole("button", { name: "更新", exact: true }).click();
  await page.waitForURL(`${app.url}/view/${created.view.id}`);
  const { filter } = await world.as("lead").read("view.get", { view: created.view.id });
  const { labels } = await world.issue("WEB-45");
  const { status } = await world.issue("WEB-42");
  const bug = labels.find((l) => l.group?.name === "类型")?.id;
  assert.deepEqual(filter, {
    any: [
      {
        all: [
          { field: "status", op: "in", values: [status.id] },
          { field: "label", op: "any", values: [bug] },
          { field: "assignee", op: "empty" },
          { field: "creator_kind", op: "is", value: "human" },
        ],
      },
      {
        field: "parent",
        op: "in",
        values: [(await world.issue("WEB-40")).id, (await world.issue("API-8")).id],
      },
      { field: "comment", op: "matches", value: "菜单" },
      { field: "ended", op: "between", from: `${year}-01-05` },
    ],
  });
});

test("截止日期可键入、在月历中点选和清除", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  await page.goto(`${app.url}/issues/WEB-45`);
  const date = page.locator(".properties").getByRole("button", { name: /^截止日期/ });
  const pick = async (text: string, name: string) => {
    await date.click();
    await page.keyboard.type(text);
    await page.getByRole("option", { name }).waitFor();
    await page.keyboard.press("Enter");
  };
  const saved = async () => (await world.issue("WEB-45")).dueDate;
  const year = new Date().getFullYear();
  await date.getByText("截止日期").waitFor();
  await pick(`${year}-03-05`, "3月5日");
  await date.getByText("3月5日").waitFor();
  assert.equal(await saved(), `${year}-03-05`);

  // 月历从已选的日期所在的月打开。
  await date.click();
  await page.locator(".calendar").getByRole("button", { name: "18", exact: true }).click();
  await date.getByText("3月18日").waitFor();
  assert.equal(await saved(), `${year}-03-18`);

  await page.reload();
  await pick("清除", "清除");
  await date.getByText("截止日期").waitFor();
  assert.equal(await saved(), null);
});

test("列表与首页直接显示被哪条任务、被谁卡住", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  await page.locator('section:has(h2:text("被阻塞")) [data-issue="WEB-42"]').waitFor();
  await page.goto(`${app.url}/issues`);
  await card(page, "WEB-42").getByRole("link", { name: "被 API-7 阻塞" }).click();
  await page.waitForURL(`${app.url}/issues/API-7`);

  await world.as("lead").do("issue.create", {
    project: "WEB",
    title: "接入搜索",
    dependencies: { mode: "all", conditions: [{ upstream: "API-7" }, { upstream: "API-8" }] },
  });
  await page.goto(`${app.url}/issues`);
  await page.getByRole("button", { name: "被 API-7、API-8 阻塞" }).click();
  await page.getByRole("option", { name: /API-8/ }).click();
  await page.waitForURL(`${app.url}/issues/API-8`);
});

test("界面语言：默认随浏览器，切换后保留，服务端报错同一种语言", async (t) => {
  const app = await startApp();
  const context = await browser.newContext({ locale: "en-US" });
  t.after(async () => {
    await context.close();
    await app.close();
  });
  const page = await context.newPage();
  await page.goto(app.url);
  await page.getByRole("button", { name: "Use a token" }).click();
  await page.getByLabel("Token").fill("wrong");
  await page.getByRole("button", { name: "Log in" }).click();
  await page.getByText("The token is invalid").waitFor();
  await page.getByLabel("Token").fill(app.human.token);
  await page.getByRole("button", { name: "Log in" }).click();
  await page.getByRole("heading", { name: "Needs attention" }).waitFor();

  await page.goto(`${app.url}/settings`);
  await page.getByLabel("Time zone").fill("Mars/Base");
  await page.keyboard.press("Enter");
  await page.getByText("Invalid time zone: Mars/Base").waitFor();

  await page.goto(`${app.url}/settings/account`);
  await page.getByLabel("Language").selectOption("中文");
  await page.getByLabel("语言").waitFor();
  await page.goto(`${app.url}/views`);
  await page.getByRole("link", { name: "可领取" }).waitFor();
  await page.goto(`${app.url}/settings/account`);
  await page.getByLabel("语言").selectOption("English");
  await page.getByLabel("Language").waitFor();
  await page.goto(`${app.url}/views`);
  await page.getByRole("link", { name: "Claimable", exact: true }).waitFor();
});

test("正文按 Markdown 显示，站内链接原地跳转，可在设置中改为新标签", async (t) => {
  const { app, world, page, context } = await openApp(t, browser);
  const lead = world.as("lead");
  const { document } = await lead.do("document.create", {
    project: "WEB",
    title: "高亮规范",
    body: "正文",
  });
  const { version } = await world.issue("WEB-45");
  await lead.do("issue.update", {
    issue: "WEB-45",
    version,
    description: [
      "@codex 看 WEB-42 和 UTF-8",
      `第二行 ${app.url}/document/${document.id} [外部](https://example.com) [文件](src/a.ts)`,
      "",
      "```ts\nconst a = 1;\n```",
      "",
      "```mermaid\ngraph LR; A-->B\n```",
      "",
      "```mermaid\n不是图\n```",
      "",
      "<img src=x onerror='window.ran = 1'>",
    ].join("\n"),
  });
  await world.claim("codex/a", "WEB-45");
  await world.as("codex/a").do("progress.report", {
    claim: (await world.issue("WEB-45")).claim?.id ?? "",
    text: "**还差测试**",
  });
  const issue = `${app.url}/issues/WEB-45`;
  await page.goto(issue);
  const body = page.getByRole("button", { name: "编辑描述" });
  const link = (name: string) => body.getByRole("link", { name, exact: true });
  await page.locator(".holder strong").getByText("还差测试").waitFor();
  await body.locator(".hljs-keyword").getByText("const").waitFor();
  await body.getByRole("img", { name: "图表" }).waitFor();
  assert.equal(await body.getByRole("img", { name: "图表" }).count(), 1);
  await body.getByText("不是图").waitFor();
  assert.equal(await body.locator("br").count(), 1);
  assert.equal(await body.getByRole("link").count(), 4);
  assert.equal(await link("@codex").getAttribute("href"), "/member/codex");
  assert.equal(await link("外部").getAttribute("target"), "_blank");
  assert.equal(await page.evaluate("window.ran"), undefined);

  // 复制代码不会进入编辑。
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await body.getByRole("button", { name: "复制代码" }).first().click();
  assert.equal(await page.evaluate("navigator.clipboard.readText()"), "const a = 1;");
  await body.waitFor();

  // 站内链接不整页刷新；⌘ 点击在后台开站内标签页。
  await page.evaluate("window.kept = 1");
  const tab = page.locator(".tab-name", { hasText: "WEB-42" });
  await link("WEB-42").click({ modifiers: ["ControlOrMeta"] });
  await tab.waitFor();
  assert.equal(page.url(), issue);
  await link("高亮规范").click();
  await page.waitForURL(`${app.url}/document/${document.id}`);
  assert.equal(await page.evaluate("window.kept"), 1);

  await page.goto(`${app.url}/settings/account`);
  await page.getByLabel("正文中的站内链接").selectOption("新标签页");
  await page.goto(issue);
  await link("WEB-42").click();
  await page.waitForURL(`${app.url}/issues/WEB-42`);
  assert.equal(await tab.count(), 2);
  assert.equal(context.pages().length, 1);
});

test("Agent 写的站内地址显示名称，点开到对应的页面或文件", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  const agent = world.as("codex/a");
  const { document } = await agent.do("document.create", { title: "接手方法", body: "正文" });
  const { file } = await agent.do("file.create", {
    name: "核查顺序.tsv",
    type: "text/tab-separated-values",
    data: Buffer.from("对象\t原文").toString("base64"),
  });
  const { version, id } = await world.issue("WEB-45");
  const missing = `doc_${"0".repeat(32)}`;
  await agent.do("issue.update", {
    issue: "WEB-45",
    version,
    description: [
      `表格用 file.get 读取 ${file.id}。交接见《接手方法》 \`document://${document.id}\`。`,
      `\`${document.id}\` [另写的文字](document://${document.id}) <document://${document.id}>`,
      `issue://WEB-42，project://WEB，issue://NONE-1，\`/files/${file.id}\``,
      `附件 [表](${file.id})，任务 ${id}`,
      `失效的 ${missing}`,
    ].join("\n\n"),
  });
  const issue = `${app.url}/issues/WEB-45`;
  await page.goto(issue);
  const body = page.getByRole("button", { name: "编辑描述" });
  const link = (name: string) => body.getByRole("link", { name, exact: true });
  await link("核查顺序.tsv").waitFor();
  await link("《接手方法》").waitFor();
  await link("接手方法").nth(1).waitFor();
  await link("WEB-45").waitFor();
  const hrefs = await body
    .getByRole("link")
    .evaluateAll((links) => links.map((a) => [a.textContent, a.getAttribute("href")]));
  const at = `/document/${document.id}`;
  assert.deepEqual(hrefs, [
    ["核查顺序.tsv", `/files/${file.id}`],
    ["《接手方法》", at],
    ["接手方法", at],
    ["另写的文字", at],
    ["接手方法", at],
    ["WEB-42", "/issues/WEB-42"],
    ["搜索改版", "/project/WEB"],
    ["表", `/files/${file.id}`],
    ["WEB-45", `/issues/${id}`],
    [`/document/${missing}`, `/document/${missing}`],
  ]);
  assert.match((await body.textContent()) ?? "", /issue:\/\/NONE-1/);

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    link("核查顺序.tsv").click(),
  ]);
  assert.equal(download.suggestedFilename(), "核查顺序.tsv");
  await link("《接手方法》").click();
  await page.waitForURL(app.url + at);
  await page.getByRole("heading", { name: "接手方法" }).waitFor();
});

test("用本站别的地址写的网址也是站内链接，图片照常显示", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  // Agent 经公网域名访问过。fetch 不能改 Host。
  const away = "https://signal.test";
  await new Promise<void>((resolve, reject) =>
    request(
      `${app.url}/graphql`,
      {
        method: "POST",
        headers: {
          host: "signal.test",
          "x-forwarded-proto": "https",
          "signal-session": "a",
          authorization: `Bearer ${app.agent.token}`,
          "content-type": "application/json",
        },
      },
      (response) => response.resume().on("end", resolve),
    )
      .on("error", reject)
      .end(JSON.stringify({ query: "{__typename}" })),
  );
  const agent = world.as("codex/a");
  const { document } = await agent.do("document.create", { title: "接手方法", body: "正文" });
  const { file } = await agent.do("file.create", {
    name: "图.png",
    type: "image/png",
    data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  });
  const { version } = await world.issue("WEB-45");
  const at = `/document/${document.id}`;
  await agent.do("issue.update", {
    issue: "WEB-45",
    version,
    description: [
      `${away}${at} [另写](${away}/issues/WEB-42) ${away}${file.url}`,
      `${away}/mcp ${away} https://other.test${at}`,
      `![图](${away}${file.url})`,
    ].join("\n\n"),
  });
  await page.goto(`${app.url}/issues/WEB-45`);
  const body = page.getByRole("button", { name: "编辑描述" });
  await body.getByRole("link", { name: "接手方法" }).waitFor();
  await body.getByRole("link", { name: "图.png" }).waitFor();
  const hrefs = await body
    .getByRole("link")
    .evaluateAll((links) => links.map((a) => [a.textContent, a.getAttribute("href")]));
  assert.deepEqual(hrefs, [
    ["接手方法", at],
    ["另写", "/issues/WEB-42"],
    ["图.png", file.url],
    [`${away}/mcp`, `${away}/mcp`],
    [away, away],
    [`https://other.test${at}`, `https://other.test${at}`],
    ["", file.url],
  ]);
  await until(page, `document.querySelector(".markdown img")?.naturalWidth === 1`);
  await body.getByRole("link", { name: "接手方法" }).click();
  await page.waitForURL(app.url + at);
  // 本机地址换个人打开就是别的服务，不记。
  const { addresses } = await world.as("lead").read("workspace.get", {});
  assert.deepEqual(addresses, [away]);
});

test("外部链接显示平台、类型、编号和标题，项目可关联仓库", async (t) => {
  const { app, world, page, context } = await openApp(t, browser);
  const issue = "https://github.com/acme/shop/issues/23";
  const { comment } = await world.as("lead").do("comment.create", {
    issue: "WEB-45",
    body: `见 ${issue}，参考[上次的修复](https://github.com/acme/shop/pull/41)，还有 https://linear.app/acme/issue/ENG-12/fix-login；再看 https://example.com/a。\n\n- [ ] 合并 ${issue}\n- [ ] 通知客服\n\n没有权限：https://github.com/acme/private/issues/7`,
  });
  await page.goto(`${app.url}/issues/WEB-45`);
  const body = page.locator(`[id="${comment.id}"] .markdown`);
  const link = body.getByRole("link", { name: "issue: #23 结账页在 Safari 上白屏" }).first();
  await link.waitFor();
  assert.equal(await link.getAttribute("href"), issue);
  // 点一下就在新标签页打开原网址，不进入编辑。
  await context.route("https://github.com/**", (route) => route.fulfill({ body: "ok" }));
  const [opened] = await Promise.all([page.waitForEvent("popup"), link.click()]);
  await opened.waitForURL(issue);
  await opened.close();
  // 平台图标随网页提供，换深色时换成看得清的那一版。
  const icon = link.locator("img:visible");
  const light = await icon.getAttribute("src");
  await page.emulateMedia({ colorScheme: "dark" });
  const dark = await icon.getAttribute("src");
  assert.notEqual(dark, light);
  // 手动选了主题时，以所选的为准。
  await page.locator(":root").evaluate((root) => root.setAttribute("data-theme", "light"));
  assert.equal(await icon.getAttribute("src"), light);
  await page.emulateMedia({ colorScheme: "light" });
  await page.locator(":root").evaluate((root) => root.setAttribute("data-theme", "dark"));
  assert.equal(await icon.getAttribute("src"), dark);
  assert.equal(
    await body.locator("p").first().innerText(),
    "见 issue: #23 结账页在 Safari 上白屏，参考上次的修复，还有 issue: ENG-12 fix login；再看 https://example.com/a。",
  );
  await body.getByRole("link", { name: "issue: acme/private#7" }).waitFor();
  // 前面断开过网址，后面的清单仍勾到原来那一项。
  await body.getByRole("checkbox", { name: "通知客服" }).click();
  await until(page, `document.querySelector('[id="${comment.id}"] input[type=checkbox]:checked')`);
  const [saved] = (
    await world.service.query({ memberId: "lead", session: { key: "web" } }, "comment.list", {
      issue: "WEB-45",
    })
  ).data;
  assert.match(saved?.body ?? "", /- \[ \] 合并 .*\n- \[x\] 通知客服\n/);

  // 剪贴板里带着标题的，粘贴时一并写入；只有网址或混着别的内容的照常粘贴。
  const paste = async (field: Locator, plain: string, html: string) => {
    await field.focus();
    return page.evaluate(`(() => {
      const data = new DataTransfer();
      data.setData("text/plain", ${JSON.stringify(plain)});
      data.setData("text/html", ${JSON.stringify(html)});
      const event = { clipboardData: data, bubbles: true, cancelable: true };
      return document.activeElement.dispatchEvent(new ClipboardEvent("paste", event));
    })()`);
  };
  const doc = "https://acme.feishu.cn/docx/AbC";
  const reply = page.getByRole("textbox", { name: "评论" });
  assert.equal(await paste(reply, doc, `<a href="${doc}">支付方案 [v2] - 飞书云文档</a>`), false);
  assert.equal(await reply.inputValue(), `[支付方案 \\[v2\\]](${doc})`);
  for (const html of [`<a href="${doc}">${doc}</a>`, ""])
    assert.equal(await paste(reply, doc, html), true);
  await reply.press("ControlOrMeta+z");
  assert.equal(await reply.inputValue(), "");
  await reply.fill(`看 [支付方案](${doc})`);
  await reply.press("ControlOrMeta+Enter");
  await page.getByRole("link", { name: "支付方案" }).waitFor();

  // 不填标题的链接显示那边的标题。
  const dialog = page.getByRole("dialog");
  await page.getByRole("button", { name: "添加关系" }).click();
  await page.getByRole("menuitem", { name: "链接…" }).click();
  await dialog.getByLabel("网址").fill("https://gitlab.com/acme/api/core/-/merge_requests/12");
  await dialog.getByRole("button", { name: "添加" }).click();
  const merge = page.getByRole("link", { name: "MR: !12 订单接口加上幂等键" });
  await merge.waitFor();
  await until(
    page,
    "[...document.querySelectorAll('.lead img')].every((image) => image.naturalWidth > 0)",
  );
  assert.match((await merge.locator("img").getAttribute("src")) ?? "", /^\/assets\//);

  await page.getByRole("button", { name: "添加链接" }).click();
  const notion = "https://app.notion.com/p/acme/0123456789abcdef0123456789abcdef";
  await paste(dialog.getByLabel("网址"), notion, `<a href="${notion}">上线计划 | Notion</a>`);
  assert.equal(await dialog.getByLabel("标题").inputValue(), "上线计划");
  await dialog.getByRole("button", { name: "添加" }).click();
  await page.getByRole("link", { name: "上线计划" }).waitFor();

  await page.goto(`${app.url}/project/WEB`);
  await page.getByRole("button", { name: "添加仓库" }).click();
  await dialog.getByLabel("仓库地址").fill("git@github.com:acme/shop.git");
  await dialog.getByRole("button", { name: "添加" }).click();
  const repository = page.getByRole("link", { name: "acme/shop" });
  await repository.waitFor();
  assert.equal(await repository.getAttribute("href"), "https://github.com/acme/shop");
  await page.getByRole("button", { name: "移除仓库" }).click();
  await repository.waitFor({ state: "detached" });
});

test("鼠标停在正文的链接上，可改文字和网址，也可取消链接", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  const issue = "https://github.com/acme/shop/issues/23";
  const { version } = await world.issue("WEB-45");
  await world.as("lead").do("issue.update", {
    issue: "WEB-45",
    version,
    description: `见 ${issue}，任务 WEB-42。`,
    addLinks: [{ title: issue, url: issue }],
  });
  await page.goto(`${app.url}/issues/WEB-45`);
  const body = page.getByRole("button", { name: "编辑描述" });
  const bar = page.getByRole("dialog", { name: "链接" });
  const text = bar.getByLabel("文字");

  // 留空时显示查到的标题；自己写的原样显示，不加类型和编号。
  await body.getByRole("link", { name: "issue: #23 结账页在 Safari 上白屏" }).hover();
  await bar.getByText(issue).waitFor();
  await bar.getByRole("button", { name: "编辑链接" }).click();
  assert.equal(await text.inputValue(), "");
  assert.equal(await text.getAttribute("placeholder"), "结账页在 Safari 上白屏");
  await page.mouse.move(5, 5);
  await text.fill("白屏 [v2]");
  await text.press("Enter");
  const link = body.getByRole("link", { name: "白屏 [v2]", exact: true });
  await link.waitFor();
  await bar.waitFor({ state: "detached" });
  assert.equal(
    (await world.issue("WEB-45")).description,
    `见 [白屏 \\[v2\\]](${issue})，任务 WEB-42。`,
  );

  // 键盘也能到；没写 https:// 时补上；在工具条里点按不会进入正文编辑。
  await body.focus();
  await page.keyboard.press("Tab");
  await bar.waitFor();
  await bar.getByRole("button", { name: "编辑链接" }).click();
  await bar.getByLabel("网址").fill("example.com/a");
  await bar.getByRole("button", { name: "确认" }).click();
  await until(page, "document.querySelector('.editable a[href=\"https://example.com/a\"]')");
  assert.equal(await page.getByRole("textbox", { name: "描述" }).count(), 0);

  // 自动变成链接的任务编号不能改。
  await page.mouse.move(5, 5);
  await bar.waitFor({ state: "detached" });
  await body.getByRole("link", { name: "WEB-42" }).hover();
  await page.waitForTimeout(500);
  assert.equal(await bar.count(), 0);

  await link.hover();
  await bar.getByRole("button", { name: "取消链接" }).click();
  await link.waitFor({ state: "detached" });
  assert.equal((await world.issue("WEB-45")).description, "见 白屏 \\[v2\\]，任务 WEB-42。");

  // 附在任务上的链接同样可改。
  await page.getByRole("link", { name: "issue: #23 结账页在 Safari 上白屏" }).hover();
  await bar.getByRole("button", { name: "编辑链接" }).click();
  await text.fill("线上现象");
  await text.press("Enter");
  await page.getByRole("link", { name: "线上现象", exact: true }).waitFor();
  assert.deepEqual((await world.issue("WEB-45")).links, [{ title: "线上现象", url: issue }]);
});

test("定时重复、提醒、删除与恢复", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  await page.goto(`${app.url}/issues/WEB-45`);
  await page.getByRole("button", { name: "更多操作" }).click();
  await page.getByRole("menuitem", { name: "转换" }).click();
  await page.getByRole("menuitem", { name: "定时重复" }).click();
  await page.getByRole("option", { name: "每 2 周" }).click();
  await page.getByRole("button", { name: "定时重复" }).click();
  await page.getByRole("option", { name: "修改以后的任务…" }).click();
  await page.getByLabel("间隔").fill("3");
  await page.getByRole("button", { name: "保存" }).click();
  await page.getByText("每 3 周", { exact: true }).waitFor();
  assert.deepEqual((await world.issue("WEB-45")).recurrence?.every, { count: 3, unit: "week" });

  await page.keyboard.press("Shift+H");
  await page.getByRole("option", { name: /明天早上/ }).click();
  await page.getByRole("button", { name: /^提醒：/ }).click();
  await page.getByRole("option", { name: "取消提醒" }).click();
  await page.getByRole("button", { name: /^提醒：/ }).waitFor({ state: "detached" });

  await page.goto(`${app.url}/settings/recurring`);
  await page.getByRole("button", { name: "停止重复" }).click();
  await page.getByRole("option", { name: /停止/ }).click();
  await page.getByText("在任务的菜单中选「定时重复」").waitFor();

  await page.goto(`${app.url}/issues/API-8`);
  await page.getByRole("button", { name: "更多操作" }).waitFor();
  await page.keyboard.press("Control+Backspace");
  await page.getByText("已删除 API-8").waitFor();
  await page.getByRole("button", { name: "撤销" }).click();
  await page.getByText("已删除", { exact: true }).waitFor({ state: "detached" });
  await page.keyboard.press("Control+Backspace");
  await page.goto(`${app.url}/archive/deleted`);
  await card(page, "API-8").click({ button: "right" });
  await page.getByRole("menuitem", { name: "恢复" }).click();
  await card(page, "API-8").waitFor({ state: "detached" });
  assert.equal((await world.issue("API-8")).deletedAt, null);
});

test("项目归档后离开侧栏，在归档页恢复；周期自动排期", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  const lead = world.as("lead/b");
  for (const issue of ["API-7", "API-8"]) await lead.do("issue.cancel", { issue, reason: "不做" });
  const { version } = await lead.read("project.get", { project: "API" });
  await lead.do("project.update", { project: "API", version, state: "completed" });
  await page.goto(`${app.url}/settings/project/API`);
  await page.getByRole("button", { name: "归档项目" }).click();
  await page.getByRole("link", { name: "接口建设" }).waitFor();
  await page.getByRole("button", { name: "恢复" }).click();
  await page.getByText("没有归档的项目").waitFor();
  // 归档里不能新建，空着时不给新建按钮。
  const pane = page.locator("main");
  await page.goto(`${app.url}/archive`);
  await pane.getByText("没有归档的任务").waitFor();
  assert.equal(await pane.getByRole("button", { name: /新建/ }).count(), 0);

  await lead.do("team.create", { key: "FE", name: "前端", members: ["me"] });
  await page.goto(`${app.url}/settings/teams`);
  await page.getByRole("switch", { name: "自动排周期" }).click();
  await page.getByLabel("时长").selectOption("1 周");
  await until(page, `document.querySelector('[aria-label="时长"]')?.value === "1"`);
  const cycles = await lead.read("cycle.list", { team: "FE" });
  assert.equal(cycles.length, 2);
});

test("自动清理：在设置里开启，已删除的项目写明清除日期，可整体恢复", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  const lead = world.as("lead/b");
  await page.goto(`${app.url}/settings`);
  await page.getByRole("switch", { name: "自动删除归档满 3 个月的项目" }).click();
  await until(page, `document.querySelector('[role="switch"]')?.checked === true`);
  assert.notEqual((await lead.read("workspace.get", {})).cleanupSince, null);

  // 服务端按时间删除的结果。
  for (const issue of ["API-7", "API-8"]) await lead.do("issue.cancel", { issue, reason: "不做" });
  const { id, version } = await lead.read("project.get", { project: "API" });
  await lead.do("project.update", { project: "API", version, state: "completed" });
  for (const issue of ["API-7", "API-8"]) await lead.do("issue.archive", { issue });
  await lead.do("project.archive", { project: "API" });
  const deleted_at = new Date().toISOString();
  for (const [table, column] of [
    ["issue", "project_id"],
    ["project", "id"],
  ] as const)
    await world.db
      .updateTable(table)
      .set({ deleted_at })
      .where(column as "id", "=", id)
      .execute();
  await lead.do("issue.delete", { issues: ["WEB-45"] });

  await page.goto(`${app.url}/project/API`);
  await page.getByText(/已删除，.+后彻底清除/).waitFor();
  await page.goto(`${app.url}/archive/deleted`);
  await card(page, "WEB-45").waitFor();
  assert.equal(await card(page, "API-7").count(), 0);
  await page.getByRole("button", { name: "恢复", exact: true }).click();
  await until(page, `!document.querySelector('.browse-main a[href="/project/API"]')`);
  assert.equal((await world.issue("API-7")).deletedAt, null);
});

test("产品反馈：列表显示次数，详情列出各次报告，设置里改去处", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  const say = (session: string, suggestion: string) =>
    world.as(session).do("feedback.submit", { problem: "筛选写法难猜", suggestion });
  await say("codex/a", "给例子");
  await page.goto(`${app.url}/issues/FB-1`);
  await page.getByText("给例子").waitFor();
  assert.equal(await page.locator("[data-feedback]").count(), 0);
  await say("codex/b", "允许简写");
  await page.goto(`${app.url}/project/FB/issues`);
  await page.getByRole("img", { name: "2 个会话反馈过" }).waitFor();
  await page.goto(`${app.url}/issues/FB-1`);
  await page.locator("[data-feedback]").getByText("允许简写").waitFor();
  assert.equal(await page.locator("[data-feedback]").count(), 2);

  await page.goto(`${app.url}/settings`);
  const target = page.getByLabel("Agent 对 Signal 的反馈存到");
  const shows = (key: string) =>
    until(page, `[...document.querySelectorAll("select")].some((s) => s.value === "${key}")`);
  // 先显示上次读到的，再换成最新的。
  await shows("FB");
  await target.selectOption("WEB");
  await shows("WEB");
  await page.reload();
  await shows("WEB");
  assert.equal((await world.as("lead").read("workspace.get", {})).feedbackProject, "WEB");
});
