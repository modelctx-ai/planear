import { launch, signIn, startApp } from "./app.ts";

/**
 * 在有延迟的网络下依次点开各页，打印从点击到不再空白、到内容齐全各用多久，导航栏是否保留，
 * 以及点击后请求了什么。先运行 npm run build。
 *   node test/web/speed.ts [每个请求的延迟，默认 300] [点击前指针停留多久，默认 150]
 */
const [latency = 300, dwell = 150] = process.argv.slice(2).map(Number);
const PAGES = {
  所有任务: '.nav a[href="/issues"]',
  任务: '[data-issue="WEB-43"] a',
  项目: '.nav a[href="/projects"]',
  项目详情: 'main a[href="/project/WEB"]',
  项目的任务: 'main a[href="/project/WEB/issues"]',
  文档: '.nav a[href="/documents"]',
  收件箱: '.nav a[href="/inbox"]',
  首页: '.nav a[href="/"]',
};
/** 点击后逐帧记下主区的字数和是否在显示灰条。 */
const WATCH = `addEventListener("click", () => {
  const start = performance.now();
  const frames = (window.frames_ = []);
  const main = document.querySelector("main");
  const tick = () => {
    const at = performance.now() - start;
    frames.push([at, main.innerText.length, Boolean(main.querySelector(".loading"))]);
    if (at < 1500) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}, { once: true, capture: true })`;

const app = await startApp();
const browser = await launch();
try {
  const context = await browser.newContext({
    viewport: { width: 1360, height: 860 },
    locale: "zh-CN",
  });
  const page = await context.newPage();
  await signIn(page, app);
  const network = await context.newCDPSession(page);
  await network.send("Network.enable");
  await network.send("Network.emulateNetworkConditions", {
    offline: false,
    latency,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });
  let asked: string[] = [];
  page.on("request", (request) => {
    const body = request.postData() ?? "";
    const name = /result:(\w+)/.exec(body)?.[1];
    // 每秒一次的检查不算。
    if (name && !(name === "eventList" && body.includes('"input":{}'))) asked.push(name);
  });
  const reload = async () => {
    const start = Date.now();
    await page.reload();
    await page.getByRole("heading", { name: "等我处理" }).waitFor();
    console.log(`刷新后首页出现：${Date.now() - start}ms`);
  };
  await reload();
  await page.waitForTimeout(3000);
  await page.evaluate('document.querySelector(".nav").kept = true');
  for (const round of ["第一次", "再次"]) {
    for (const [name, link] of Object.entries(PAGES)) {
      await page.locator(link).first().hover();
      await page.waitForTimeout(dwell);
      await page.evaluate(WATCH);
      asked = [];
      await page.locator(link).first().click();
      await page.waitForTimeout(1600);
      const frames = (await page.evaluate("window.frames_")) as [number, number, boolean][];
      const size = frames.at(-1)?.[1];
      const blank = frames.findLast(([, , loading]) => loading)?.[0] ?? 0;
      const partial = frames.findLast(([, length]) => length !== size)?.[0] ?? 0;
      const kept = await page.evaluate('document.querySelector(".nav").kept === true');
      console.log(
        `${round} ${name}：空白 ${Math.round(blank)}ms，内容齐 ${Math.round(partial)}ms，` +
          `导航${kept ? "保留" : "重建"}，请求 ${asked.length} ${asked.join(" ")}`,
      );
    }
  }
  await reload();
} finally {
  await browser.close();
  await app.close();
}
