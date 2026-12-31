import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { type Browser, chromium, type Page } from "playwright-core";
import type { StepRecord } from "../../src/contract/index.ts";
import { createCredential, createTraces, type Traces, withTraces } from "../../src/core/index.ts";
import { createEventsExtension, projectViews, withEvents } from "../../src/events/index.ts";
import { withLinks } from "../../src/links/index.ts";
import { createMcpHandler, createWaits, loadSignalSkills } from "../../src/mcp/index.ts";
import { withCredentials } from "../../src/server/auth.ts";
import { createHttpServer } from "../../src/server/http.ts";
import { World } from "../core/world.ts";

/** 代替外部平台的 API，其余地址一律查不到。 */
const TITLES: Record<string, object> = {
  "https://api.github.com/repos/acme/shop/issues/23": { title: "结账页在 Safari 上白屏" },
  "https://api.github.com/repos/acme/shop/issues/41": { title: "修复购物车合并时丢失数量" },
  "https://gitlab.com/api/v4/projects/acme%2Fapi%2Fcore/merge_requests/12": {
    title: "订单接口加上幂等键",
  },
};
const platforms: typeof fetch = async (url) =>
  Response.json(TITLES[String(url)] ?? {}, { status: TITLES[String(url)] ? 200 : 404 });

/** 标准样例加上真实的 HTTP 服务与构建好的网页。先运行 npm run build。 */
export async function startApp() {
  let traces: Traces | undefined;
  World.transport = (service, db) => {
    traces = createTraces(db);
    const events = withEvents(db, withTraces(service, traces));
    return withCredentials(db, withLinks(db, events, { fetch: platforms }));
  };
  const world = await World.sample(projectViews);
  const { db, service } = world;
  const record = traces?.record;
  const server = createHttpServer({
    db,
    service,
    ...(record && { record }),
    mcp: createMcpHandler({
      service,
      record,
      extensions: [createEventsExtension({ service }), await loadSignalSkills()],
      waits: createWaits(service),
    }),
    web: fileURLToPath(new URL("../../dist/web", import.meta.url)),
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const human = await createCredential(db, "lead", "web");
  const agent = await createCredential(db, "frontend", "mcp");
  return {
    world,
    traces: traces as Traces,
    url,
    human,
    agent,
    close: async () => {
      server.closeAllConnections();
      server.close();
      await db.destroy();
    },
  };
}
/** 两个会话的轨迹：一个领取到交付，中间写错过参数；另一个反复查同一份清单。 */
export async function sampleTraces({ traces, world }: { traces: Traces; world: World }) {
  const start = world.clock - 40 * 60_000;
  const record = (session: string, minute: number, steps: StepRecord[], tool = "signal_read") =>
    traces.record({
      caller: { memberId: "frontend", kind: "agent", session: { key: session } },
      client: "claude-code 2.1.358",
      tool,
      at: new Date(start + minute * 60_000),
      ms: 24,
      chars: steps.reduce((sum, step) => sum + (step.chars ?? 0), 0),
      steps: steps.map((step) => ({ ms: 12, ...step })),
    });
  const issue = "WEB-43";
  record("8f2c1d90-aaaa", 0, [{ operation: "claim.mine", input: {}, chars: 2 }]);
  record("8f2c1d90-aaaa", 0.1, [{ operation: "issue.claim", input: { issue }, chars: 6120 }]);
  record("8f2c1d90-aaaa", 0.2, [
    { operation: "signal_find", input: { query: "progress.report" }, chars: 840 },
  ]);
  record("8f2c1d90-aaaa", 14, [
    { operation: "progress.report", input: { issue, text: "已改好筛选条的布局" }, skipped: true },
    {
      operation: "comment.create",
      input: { issue, text: "窄屏下按钮会换行" },
      chars: 210,
      error: { code: "invalid_input", message: "可用参数：issue、body、replyTo" },
    },
  ]);
  record("8f2c1d90-aaaa", 14.1, [
    { operation: "progress.report", input: { issue, text: "已改好筛选条的布局" }, chars: 95 },
    { operation: "comment.create", input: { issue, body: "窄屏下按钮会换行" }, chars: 60 },
  ]);
  record("8f2c1d90-aaaa", 32, [
    {
      operation: "delivery.submit",
      input: { issue, note: "筛选条在三种宽度下都已核对", evidence: [], readUpTo: 88 },
      chars: 120,
    },
  ]);
  for (const minute of [33, 34, 35]) {
    record("b71e04aa-bbbb", minute, [
      { operation: "issue.list", input: { filter: { all: [] }, limit: 200 }, chars: 18_400 },
    ]);
  }
  await traces.flush();
}

export type App = Awaited<ReturnType<typeof startApp>>;

/** 未指定路径时使用系统安装的 Chrome。 */
export function launch(): Promise<Browser> {
  const executablePath = process.env.CHROMIUM_PATH;
  return chromium.launch(executablePath ? { executablePath } : { channel: "chrome" });
}

export async function signIn(page: Page, app: App) {
  await page.goto(app.url);
  await page.getByRole("button", { name: "用令牌登录" }).click();
  await page.getByLabel("令牌").fill(app.human.token);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await page.getByRole("heading", { name: "等我处理" }).waitFor();
}

/** 每个测试一个独立的数据库、服务和页面，页面报错即失败。 */
export async function openApp(t: TestContext, browser: Browser) {
  const app = await startApp();
  const context = await browser.newContext({
    viewport: { width: 1360, height: 860 },
    locale: "zh-CN",
  });
  const page = await context.newPage();
  const errors: Error[] = [];
  page.on("pageerror", (error) => errors.push(error));
  t.after(async () => {
    await context.close();
    await app.close();
    if (errors.length) throw errors[0];
  });
  await signIn(page, app);
  return { app, world: app.world, page, context };
}

/** 页面的 CSP 不允许 waitForFunction 执行字符串，改为反复求值。 */
export async function until(page: Page, expression: string) {
  for (let i = 0; i < 100; i++) {
    if (await page.evaluate(expression)) return;
    await page.waitForTimeout(50);
  }
  assert.fail(`一直不成立：${expression}`);
}
