import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { TasksClientExtension } from "@modelcontextprotocol/client/ext/tasks";
import type { Browser, Page } from "playwright-core";
import { revokeCredential } from "../../src/server/auth.ts";
import { type App, launch, openApp } from "./app.ts";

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
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox").fill("缺少高亮范围");
  await dialog.getByRole("button", { name: "退回" }).click();
  await delivery.waitFor({ state: "detached" });
  assert.equal((await world.issue("API-7")).deliveries[0]?.review?.note, "缺少高亮范围");

  // 有未答复的阻塞提问时不能通过。
  await page.locator(".question").getByRole("button", { name: "带建议" }).click();
  await page.locator(".question").waitFor({ state: "detached" });
  const second = await world.pending("WEB-43");
  await page.locator(`[data-delivery="${second}"]`).getByRole("button", { name: "通过" }).click();
  await dialog.getByRole("button", { name: "补充结果字段" }).click();
  await dialog.getByLabel("字段").fill("copy");
  await dialog.getByLabel("值", { exact: true }).fill("带建议");
  await dialog.getByRole("button", { name: "通过" }).click();
  await dialog.waitFor({ state: "detached" });
  assert.deepEqual((await world.issue("WEB-43")).result?.fields, { copy: "带建议" });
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
  assert.equal(await shown(), 4);

  await page.getByRole("button", { name: "保存视图" }).click();
  await page.getByRole("option", { name: "保存为视图" }).click();
  await page.getByLabel("名称").fill("跨项目搜索");
  await page.getByLabel("共享").check();
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("heading", { name: "跨项目搜索" }).waitFor();
  await card(page, "API-7").waitFor();
  assert.equal(await shown(), 4);
  const saved = (await world.as("lead").read("view.list", {})).find((v) => v.name === "跨项目搜索");
  assert.equal(saved?.visibility, "shared");
});

test("快捷键：移动、改优先级、搜索跳转、新建", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  await page.keyboard.press("g");
  await page.keyboard.press("a");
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
  await page.waitForURL(`${app.url}/issue/WEB-45`);

  await page.keyboard.press("c");
  await page.getByLabel("标题").last().fill("补充埋点");
  await page.keyboard.press("Control+Enter");
  await page.waitForURL(/\/issue\/(API|WEB)-\d+$/);
  await page.getByRole("heading", { name: "补充埋点" }).waitFor();
});

test("编辑描述时他人先改：保留草稿，再次保存才覆盖", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  await page.goto(`${app.url}/issue/WEB-45`);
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
  await page.locator(".event", { hasText: "字段命名" }).getByText("发起了讨论").waitFor();
  await page.goto(`${app.url}/issues`);
  await page.getByRole("button", { name: "显示", exact: true }).click();
  await page.getByRole("button", { name: "表格" }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("columnheader", { name: "优先级" }).waitFor();

  await page.setViewportSize({ width: 390, height: 800 });
  const paths = ["/", "/issues", "/issue/WEB-43", "/project/WEB", "/inbox", "/my/created"];
  paths.push("/projects", "/documents", "/drafts", "/views");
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
  await page.getByRole("button", { name: "移除条件" }).click();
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

  await page.getByRole("button", { name: "保存视图" }).click();
  await page.getByRole("option", { name: "保存为视图" }).click();
  await page.getByLabel("名称").fill("按层级");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.waitForURL(/\/view\//);
  await page.locator(".row.context").waitFor();
  const view = (await world.as("lead").read("view.list", {})).find((v) => v.name === "按层级");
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
  await page.waitForFunction("document.activeElement === document.body");

  await page.getByRole("link", { name: "标签" }).click();
  await page.getByLabel("新标签组").fill("平台");
  await page.keyboard.press("Enter");
  const group = page.locator(".settings section", { has: page.locator('input[value="平台"]') });
  await group.getByLabel("新标签").fill("安卓");
  await page.keyboard.press("Enter");
  await group.locator('input[value="安卓"]').waitFor();
  await group.getByRole("button", { name: "停用" }).click();
  await group.getByRole("button", { name: "启用" }).waitFor();
  const label = (await lead.read("label.list", {})).find((l) => l.name === "安卓");
  assert.deepEqual([label?.group?.name, label?.disabled], ["平台", true]);
  await group.getByRole("button", { name: "移动安卓" }).click();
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
  await page.waitForFunction(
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
  await page.goto(`${app.url}/projects`);
  const project = page.locator('[data-project="WEB"]');
  await project.getByRole("button", { name: "未填写健康度" }).click();
  await page.getByRole("option", { name: "有风险" }).click();
  await project.getByRole("img", { name: "有风险" }).waitFor();
  const show = async (layout: string) => {
    await page.getByRole("button", { name: "显示", exact: true }).click();
    await page.getByRole("button", { name: layout, exact: true }).click();
    await page.keyboard.press("Escape");
  };
  await show("看板");
  await project.dragTo(column(page, "已暂停"));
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
  await page.goto(`${app.url}/issue/WEB-42`);
  const comment = page.getByRole("textbox", { name: "评论" });
  await comment.fill("写到一半");
  // 不等自动保存就离开。
  await page.getByRole("link", { name: "草稿" }).click();
  await page.getByRole("button", { name: /写到一半/ }).click();
  await page.waitForFunction(`document.querySelector(".composer textarea")?.value === "写到一半"`);
  await comment.fill("写完了");
  await page.keyboard.press("Control+Enter");
  await page.locator(".comment", { hasText: "写完了" }).waitFor();
  assert.deepEqual(await lead.read("draft.list", {}), []);

  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "新建任务 C" }).click();
  await page.getByRole("textbox", { name: "标题" }).last().fill("补充埋点");
  await page.getByLabel("优先级").selectOption({ label: "高" });
  await page.keyboard.press("Escape");
  await page.getByText("已存为草稿").waitFor();
  await page.getByRole("link", { name: "草稿" }).click();
  await page.getByRole("button", { name: "补充埋点" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "新建" }).click();
  await page.waitForURL(/\/issue\//);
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
  await page.getByRole("option").first().click();
  await page.getByRole("button", { name: "恢复为此版本" }).click();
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
  await page.getByRole("link", { name: "周期", exact: true }).click();
  await page.getByRole("button", { name: "新建周期" }).click();
  await page.locator('[data-cycle="1"]').waitFor();

  await page.goto(`${app.url}/project/WEB`);
  await page.getByRole("button", { name: "团队", exact: true }).click();
  await page.getByRole("option", { name: "前端" }).click();
  await page.goto(`${app.url}/issue/WEB-45`);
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
  await page.getByRole("dialog").getByLabel("名称").fill("公测");
  await page.getByRole("dialog").getByLabel("目标日期").fill("2027-02-01");
  await page.getByRole("dialog").getByRole("button", { name: "新建" }).click();
  await page.locator(".milestone", { hasText: "公测" }).waitFor();
  const [label] = await world.as("lead").read("label.list", {});
  assert.ok(label);
  await page.getByRole("button", { name: "标签", exact: true }).click();
  await page.getByRole("option", { name: label.name }).click();
  await page.locator(".properties .chip", { hasText: label.name }).waitFor();

  await page.goto(`${app.url}/issue/WEB-42`);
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
  await page.getByRole("button", { name: "保存视图" }).click();
  await page.getByRole("option", { name: "保存为视图" }).click();
  await page.getByRole("dialog").getByLabel("名称").fill("没人负责");
  await page.getByRole("dialog").getByRole("button", { name: "保存" }).click();
  await page.waitForURL(/\/projects\/pvw_/);
  await page.getByRole("button", { name: "收藏", exact: true }).click();
  await page.locator(".sidebar").getByRole("link", { name: "没人负责" }).waitFor();
  await page.getByRole("button", { name: "显示", exact: true }).click();
  await page.getByRole("button", { name: "看板", exact: true }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "保存视图" }).click();
  await page.getByRole("option", { name: "更新“没人负责”" }).click();
  await page.getByRole("button", { name: "保存视图" }).waitFor({ state: "detached" });
  const [view] = await world.as("lead").read("project_view.list", {});
  assert.deepEqual(
    [view?.filter.lead, view?.display.layout, view?.favorite],
    [["none"], "board", true],
  );
});

test("成员：新建并拿到一次性令牌，停用后令牌失效且不能再指派", async (t) => {
  const { app, page, context } = await openApp(t, browser);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(`${app.url}/settings/members`);
  await page.getByRole("button", { name: "新建成员" }).click();
  await page.getByRole("dialog").getByLabel("标识").fill("designer");
  await page.getByRole("dialog").getByRole("button", { name: "新建" }).click();
  const token = await page.getByLabel("新令牌", { exact: true }).inputValue();
  await page.getByRole("dialog").getByRole("button", { name: "复制" }).click();
  await page.getByText("已复制").waitFor();
  await page.getByRole("button", { name: "活动" }).click();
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
  await page.getByRole("button", { name: "启用" }).waitFor();
  assert.equal(await status(), 401);
  await page.goto(`${app.url}/issue/WEB-45`);
  await page.locator(".properties").getByRole("button", { name: "无经办人" }).click();
  await page.getByRole("option", { name: "无经办人" }).waitFor();
  assert.equal(await page.getByRole("option", { name: "designer" }).count(), 0);
});

test("撤销令牌后网页回到登录", async (t) => {
  const { app, world, page } = await openApp(t, browser);
  await revokeCredential(world.db, app.human.id);
  await page.getByRole("button", { name: "登录" }).waitFor();
  await page.getByLabel("令牌").fill(app.agent.token);
  await page.getByRole("button", { name: "登录" }).click();
  await page.getByRole("alert").getByText("令牌无效，或不属于人").waitFor();
});
