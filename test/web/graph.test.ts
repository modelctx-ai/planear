import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Browser, Page } from "playwright-core";
import { launch, openApp, until } from "./app.ts";

let browser: Browser;
before(async () => {
  browser = await launch();
});
after(() => browser.close());

/** 节点的位置，cytoscape 把实例记在容器上。等它整个露在画面里。 */
const CY = `document.querySelector(".graph-canvas")?._cyreg?.cy`;
async function point(page: Page, node: string) {
  await until(
    page,
    `(() => {
      const box = document.querySelector(".graph-canvas");
      const node = ${CY}?.$id(${JSON.stringify(node)});
      if (!node?.length || ${CY}.width() !== box.clientWidth) return false;
      const { x1, y1, x2, y2 } = node.renderedBoundingBox();
      return x1 >= 0 && y1 >= 0 && x2 <= box.clientWidth && y2 <= box.clientHeight;
    })()`,
  );
  const at = (await page.evaluate(`(() => {
    const box = document.querySelector(".graph-canvas").getBoundingClientRect();
    const { x, y } = ${CY}.$id(${JSON.stringify(node)}).renderedPosition();
    return { x: box.x + x, y: box.y + y };
  })()`)) as { x: number; y: number };
  return [at.x, at.y] as const;
}
const shown = (page: Page, nodes: number, links: number) =>
  page.getByRole("img", { name: `${nodes} 个节点，${links} 条关系`, exact: true }).waitFor();

test("图谱：定义类型、新建节点和关系，在任务里用 @ 引用并跳到它", async (t) => {
  const { page, app } = await openApp(t, browser);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`${app.url}/graphs`);
  await page.getByRole("button", { name: "新建图谱 N G" }).click();
  await page.getByLabel("名称").fill("供应链");
  await page.keyboard.press("Control+Enter");

  const define = async (button: string, name: string) => {
    await page.getByRole("button", { name: button }).click();
    await page.getByLabel("名称").fill(name);
  };
  await define("新建节点类型", "供应商");
  await page.getByRole("button", { name: "添加属性" }).click();
  await page.getByLabel("属性名").fill("地区");
  await page.getByRole("button", { name: "新建", exact: true }).click();
  await define("新建节点类型", "零件");
  await page.getByRole("button", { name: "新建", exact: true }).click();
  await define("新建关系", "供应");
  const ends = (name: string) => page.getByRole("group", { name });
  await ends("起点类型").getByRole("button", { name: "供应商" }).click();
  await ends("终点类型").getByRole("button", { name: "零件" }).click();
  await page.getByRole("button", { name: "新建", exact: true }).click();
  await page.getByText("供应供应商零件").waitFor();

  await page.getByRole("link", { name: "浏览" }).click();
  await page.getByRole("button", { name: "新建节点" }).click();
  await page.getByLabel("名称").fill("华星");
  await page.getByLabel("key").fill("S1");
  await page.getByLabel("地区").fill("苏州");
  await page.keyboard.press("Control+Enter");
  const panel = page.getByRole("complementary", { name: "详情" });
  await panel.getByRole("heading", { name: "华星" }).waitFor();
  await panel.getByText("苏州").waitFor();

  await page.getByRole("button", { name: "新建节点" }).click();
  // 编号已有人用时不能悄悄改到它。
  await page.getByLabel("名称").fill("屏幕");
  await page.getByLabel("key").fill("S1");
  await page.getByLabel("类型").selectOption("零件");
  await page.keyboard.press("Control+Enter");
  await page.getByText("已有 key 为“S1”的节点：华星").waitFor();
  await page.getByLabel("key").fill("P1");
  await page.keyboard.press("Control+Enter");
  await panel.getByRole("heading", { name: "屏幕" }).waitFor();
  await panel.getByRole("button", { name: "添加关系" }).click();
  await page.getByRole("option", { name: "供应" }).click();
  await page.getByRole("option", { name: "华星" }).click();
  await shown(page, 2, 1);

  await page.goto(`${app.url}/issues/WEB-45`);
  await page.getByRole("button", { name: /^(添加|编辑)描述$/ }).click();
  const field = page.locator('main textarea[aria-label="描述"]');
  await field.fill("");
  await page.keyboard.type("先问 @华星");
  await page.getByRole("option", { name: "华星" }).click();
  assert.match(await field.inputValue(), /^先问 \[华星\]\(\/node\/nod_[0-9a-f]{32}\) $/);
  await page.keyboard.press("Escape");
  // 正文和属性栏都有。
  await page.locator(".properties").getByRole("link", { name: "华星" }).waitFor();
  await page.locator(".markdown").getByRole("link", { name: "华星" }).click();
  await panel.getByRole("heading", { name: "华星" }).waitFor();
  await shown(page, 2, 1);
  await panel.getByText("提到它的").waitFor();
});

test("图谱：带语句的地址直接打开画面，可点选、展开、移走并复制成新地址", async (t) => {
  const { page, app, world, context } = await openApp(t, browser);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const agent = world.as("codex/a");
  const graph = "供应链";
  await agent.do("graph.create", {
    name: graph,
    types: [{ name: "供应商" }, { name: "零件" }, { name: "产品" }],
    relations: [{ name: "供应" }, { name: "组成" }],
  });
  await agent.do("graph.apply", {
    graph,
    nodes: [
      { key: "S1", type: "供应商", name: "华星" },
      { key: "S2", type: "供应商", name: "华 星" },
      { key: "P1", type: "零件", name: "屏幕" },
      { key: "M1", type: "产品", name: "平板" },
    ],
    links: [
      { from: "S1", relation: "供应", to: "P1" },
      { from: "P1", relation: "组成", to: "M1" },
    ],
  });
  const id = async (node: string) => (await agent.read("graph.node", { graph, node })).id;

  const open = (query: string) =>
    page.goto(`${app.url}/graph/${encodeURIComponent(graph)}?q=${encodeURIComponent(query)}`);
  await open("MATCH (s:供应商)-[r]->(p) RETURN s, r, p");
  await shown(page, 2, 1);
  // 靠右的节点点开后，不会被右侧的详情挡住。
  await point(page, await id("P1"));
  await page.evaluate(`(() => {
    const at = ${CY}.$id(${JSON.stringify(await id("P1"))}).renderedPosition();
    ${CY}.panBy({ x: ${CY}.width() - 60 - at.x, y: 0 });
  })()`);
  await page.mouse.click(...(await point(page, await id("P1"))));
  const panel = page.getByRole("complementary", { name: "详情" });
  await panel.getByRole("heading", { name: "屏幕" }).waitFor();
  await page.mouse.dblclick(...(await point(page, await id("P1"))));
  await shown(page, 3, 2);
  // 藏起一类，复制的地址打开后还是这几个。
  await page
    .locator(".legend")
    .getByRole("button", { name: /^供应商/ })
    .click();
  await shown(page, 2, 1);
  await page.getByRole("button", { name: "复制当前画面的链接" }).click();
  await page.getByText("已复制当前画面的链接").waitFor();
  await page.goto(await page.evaluate("navigator.clipboard.readText()"));
  await shown(page, 2, 1);
  await page.locator(".legend").getByRole("button", { name: /^产品/ }).waitFor();

  await open(
    "MATCH (s:供应商) RETURN s.name AS 名称, COUNT { (s)-->() } AS 条数 ORDER BY 条数 DESC",
  );
  await page.getByRole("row", { name: "华星 1" }).waitFor();
  const query = page.getByLabel("Cypher 语句");
  await query.fill("MATCH (n RETURN n");
  await query.press("Enter");
  await page.getByText(/syntax error/).waitFor();

  // 待维护：合并重复的，其余交给任务。
  await page.getByRole("link", { name: /^待维护/ }).click();
  await page.getByRole("button", { name: "合并" }).click();
  await page.getByRole("option", { name: "华星 S1" }).click();
  await page.getByRole("option", { name: "并入“华星”" }).click();
  await page.getByText("没有要维护的").waitFor();
  assert.equal((await agent.read("graph.node", { graph, node: "S2" })).key, "S1");
  await agent.do("graph.apply", { graph, nodes: [{ key: "P2", type: "零件", name: "外壳" }] });
  await page.getByRole("button", { name: "新建任务处理这些" }).click();
  assert.match(
    await page.getByRole("dialog").getByLabel("描述").inputValue(),
    /\[供应链\]\(\/graph\/gph_\w+\/maintenance\)\n\n- \[外壳\]\(\/node\/nod_/,
  );
});

test("网络不通时说明原因，重试后画出；画图的文件没下载下来时可以刷新", async (t) => {
  const { page, app, world } = await openApp(t, browser);
  const agent = world.as("codex/a");
  const { graph } = await agent.do("graph.create", { name: "供应链", types: [{ name: "零件" }] });
  await agent.do("graph.apply", { graph: graph.id, nodes: [{ key: "P1", type: "零件" }] });
  let down = true;
  await page.route("**/graphql", (route) =>
    down && route.request().postData()?.includes("graphView") ? route.abort() : route.continue(),
  );
  await page.goto(`${app.url}/graph/${graph.id}`);
  await page.locator(".explorer .loading").waitFor();
  await page.getByText("无法连接服务").waitFor();
  down = false;
  await page.getByRole("button", { name: "重试" }).click();
  await shown(page, 1, 0);

  await page.route(/assets\/canvas-/, (route) => route.abort());
  await page.reload();
  await page.getByText("这部分没有下载下来").waitFor();
  await page.unroute(/assets\/canvas-/);
  await page.getByRole("button", { name: "刷新页面" }).click();
  await shown(page, 1, 0);
});

test("图谱：点左侧的类型、关系和属性各看一小片，换成表和原始内容，耗时记在查询页", async (t) => {
  const { page, app, world } = await openApp(t, browser);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const agent = world.as("codex/a");
  const graph = "供应链";
  await agent.do("graph.create", {
    name: graph,
    types: [{ name: "供应商", fields: [{ name: "地区" }] }, { name: "零件" }, { name: "没用到" }],
    relations: [{ name: "供应" }],
  });
  await agent.do("graph.apply", {
    graph,
    nodes: [
      { key: "S1", type: "供应商", name: "华星", fields: { 地区: "苏州" } },
      { key: "S2", type: "供应商", name: "远东" },
      { key: "P1", type: "零件", name: "屏幕" },
    ],
    links: [{ from: "S1", relation: "供应", to: "P1" }],
  });
  await page.goto(`${app.url}/graph/${encodeURIComponent(graph)}`);
  await page.locator('[aria-current="page"]', { hasText: "浏览" }).waitFor();
  await shown(page, 3, 1);
  const schema = page.getByRole("complementary", { name: "图谱内容" });
  const pick = (name: string) => schema.getByRole("button", { name, exact: true }).click();
  const totals = page.locator(".result-totals");
  assert.equal(await schema.getByText("没用到").count(), 0);
  await pick("供应 1");
  await shown(page, 2, 1);
  await totals.getByText("1 条记录").waitFor();
  await totals.getByText(/毫秒$/).waitFor();
  await pick("供应商 2");
  await shown(page, 2, 0);

  // 选定表之后，换一条语句仍是表。
  await page.getByRole("button", { name: "表", exact: true }).click();
  await page.getByRole("row", { name: "华星 供应商 S1 苏州" }).waitFor();
  await pick("地区");
  await page.getByRole("row", { name: "华星 苏州" }).waitFor();
  await page.getByRole("button", { name: "华星" }).click();
  await page
    .getByRole("complementary", { name: "详情" })
    .getByRole("heading", { name: "华星" })
    .waitFor();
  await page.getByRole("button", { name: "原始" }).click();
  assert.match(await page.locator(".query-raw").innerText(), /"苏州"/);

  // 窄屏时列表收起，点开盖在画面上，选一项即收起。
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page.getByRole("button", { name: "图谱内容" }).waitFor();
  assert.equal(await schema.count(), 0);
  await page.getByRole("button", { name: "图谱内容" }).click();
  await pick("零件 1");
  await shown(page, 1, 0);
  assert.equal(await schema.count(), 0);

  const { id } = await agent.read("graph.get", { graph });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${app.url}/graph/${id}/queries`);
  await page.getByRole("button", { name: "耗时" }).click();
  await page.getByRole("link", { name: "MATCH (n:`零件`) RETURN n LIMIT 25" }).first().click();
  await shown(page, 1, 0);
});
