import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { Page } from "playwright-core";
import { launch, sampleTraces, signIn, startApp } from "./app.ts";

/**
 * 用标准样例给页面截图，每次数据相同，便于对比改动前后。先运行 npm run build。
 *   node test/web/shoot.ts --out /tmp/before [--dark] /issues /issue/WEB-43
 */
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: "string", default: "/tmp/shots" },
    dark: { type: "boolean", default: false },
  },
});
const SIZES = [
  { width: 1440, height: 900 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
];

/** 超出屏幕右侧、又不在横向滚动或裁切容器里的元素。 */
const overflowing = (page: Page) =>
  page.evaluate(`[...document.querySelectorAll("main *")]
    .filter((e) => {
      const box = e.getBoundingClientRect();
      if (!box.width || !box.height || box.right <= innerWidth + 1) return false;
      for (let p = e.parentElement; p && p.tagName !== "MAIN"; p = p.parentElement)
        if (getComputedStyle(p).overflowX !== "visible") return false;
      return true;
    })
    .slice(0, 5)
    .map((e) => e.tagName.toLowerCase() + [...e.classList].map((c) => "." + c).join(""))`) as Promise<
    string[]
  >;

await mkdir(values.out, { recursive: true });
const app = await startApp();
await sampleTraces(app);
const browser = await launch();
try {
  const context = await browser.newContext({
    colorScheme: values.dark ? "dark" : "light",
    locale: "zh-CN",
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => {
    console.error(`页面报错 ${page.url()}：${error.message}`);
    process.exitCode = 1;
  });
  await signIn(page, app);
  for (const path of positionals.length ? positionals : ["/"]) {
    const name = path.replace(/^\//, "").replaceAll(/[^\w-]+/g, "-") || "home";
    for (const size of SIZES) {
      await page.setViewportSize(size);
      await page.goto(app.url + path);
      // 有后台轮询，不能等 networkidle；标题出现后再留时间给其余数据。
      await page.locator("main h1, main h2").first().waitFor();
      await page.waitForTimeout(400);
      const file = join(values.out, `${name}-${size.width}`);
      await page.screenshot({ path: `${file}.png` });
      const over = await overflowing(page);
      const scrolled = await page.evaluate(`(() => {
        const main = document.querySelector("main");
        main.scrollTo(0, main.scrollHeight);
        return main.scrollTop > 0;
      })()`);
      if (scrolled) await page.screenshot({ path: `${file}-end.png` });
      console.log(`${file}.png${scrolled ? "，另有滚动到底 -end.png" : ""}`);
      if (over.length) {
        console.error(`  横向溢出：${over.join("、")}`);
        process.exitCode = 1;
      }
    }
  }
} finally {
  await browser.close();
  await app.close();
}
