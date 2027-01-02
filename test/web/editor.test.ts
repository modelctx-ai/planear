import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Browser, Page } from "playwright-core";
import { launch, openApp } from "./app.ts";

let browser: Browser;
before(async () => {
  browser = await launch();
});
after(() => browser.close());

const FIELD = 'main textarea[aria-label="描述"]';
const written = (page: Page) => page.locator(FIELD).inputValue();
/** 把描述换成给出的文字，并选中其中一段。 */
async function write(page: Page, text: string, selected = "") {
  await page.locator(FIELD).fill(text);
  await select(page, selected);
}
/** 没有给出文字时把光标放到末尾。真的按键，页面才知道选区变了。 */
async function select(page: Page, part: string) {
  const at = (await written(page)).indexOf(part);
  await page.locator(FIELD).press(part ? "Control+Home" : "Control+End");
  if (!part) return;
  for (let i = 0; i < at; i++) await page.keyboard.press("ArrowRight");
  for (const _ of part) await page.keyboard.press("Shift+ArrowRight");
}
const paste = (page: Page, data: Record<string, string>) =>
  page.evaluate(`{
    const clipboardData = new DataTransfer();
    for (const [type, value] of Object.entries(${JSON.stringify(data)})) clipboardData.setData(type, value);
    document.querySelector(${JSON.stringify(FIELD)}).dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
    );
  }`);

test("正文编辑：快捷键与工具条、续写列表、插入菜单、粘贴，Esc 保存后离开", async (t) => {
  const { page, app } = await openApp(t, browser);
  await page.goto(`${app.url}/issues/WEB-45`);
  await page.getByRole("button", { name: /^(添加|编辑)描述$/ }).click();

  await write(page, "按类型分组显示", "类型");
  const bar = page.getByRole("toolbar", { name: "格式" });
  await bar.waitFor();
  await page.keyboard.press("Control+b");
  assert.equal(await written(page), "按**类型**分组显示");
  assert.equal(
    await bar.getByRole("button", { name: /^加粗/ }).getAttribute("aria-pressed"),
    "true",
  );
  await bar.getByRole("button", { name: /^加粗/ }).click();
  assert.equal(await written(page), "按类型分组显示");
  await page.keyboard.press("Control+z");
  assert.equal(await written(page), "按**类型**分组显示");

  // 有选中文字时 ⌘K 是链接，不打开命令菜单。
  await write(page, "见文档", "文档");
  await page.keyboard.press("Control+k");
  await page.keyboard.type("https://a.example/b");
  assert.equal(await written(page), "见[文档](https://a.example/b)");
  assert.equal(await page.locator("dialog[open]").count(), 0);

  await write(page, "- 一");
  await page.keyboard.press("Enter");
  await page.keyboard.type("二");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("三");
  assert.equal(await written(page), "- 一\n  - 二\n- 三");
  await page.keyboard.press("Alt+ArrowUp");
  assert.equal(await written(page), "- 一\n- 三\n  - 二");

  await write(page, "");
  await page.keyboard.type("/折");
  await page.getByRole("option", { name: /折叠块/ }).waitFor();
  await page.keyboard.press("Enter");
  await page.keyboard.type("里面的内容");
  assert.match(
    await written(page),
    /^<details>\n<summary>标题<\/summary>\n\n里面的内容\n\n<\/details>/,
  );
  await select(page, "");
  await page.keyboard.type("路径 src/web 与 /没有");
  assert.equal(await page.getByRole("listbox").count(), 0);

  await page.keyboard.press("Escape");
  await page.locator(".markdown details summary").click();
  await page.locator(".markdown details p").waitFor();
  assert.equal(await page.locator(FIELD).count(), 0);
  assert.match((await app.world.issue("WEB-45")).description, /里面的内容/);

  await page.getByRole("button", { name: "编辑描述" }).press("Enter");
  await write(page, "见说明", "说明");
  await paste(page, { "text/plain": "https://a.example/x" });
  assert.equal(await written(page), "见[说明](https://a.example/x)");
  await write(page, "");
  await paste(page, {
    "text/plain": "标题 一 二 WEB-42",
    "text/html": `<meta charset="utf-8"><b style="font-weight:normal"><h2>标题</h2><ul><li>一</li><li><strong>二</strong></li></ul><p><a href="${app.url}/issues/WEB-42">WEB-42</a></p><table><tr><th>列</th></tr><tr><td>值</td></tr></table></b>`,
  });
  for (let i = 0; i < 40 && !(await written(page)); i++) await page.waitForTimeout(50);
  assert.equal(await written(page), "## 标题\n\n- 一\n- **二**\n\nWEB-42\n\n| 列 |\n| - |\n| 值 |");
});

test("连按 Esc 只保存一次，不会与自己刚存的冲突", async (t) => {
  const { page, app, world } = await openApp(t, browser);
  await page.goto(`${app.url}/issue/WEB-45`);
  await page.getByRole("button", { name: /^(添加|编辑)描述$/ }).click();
  await write(page, "新的描述");
  // 一直按到输入框消失。用消息而不是定时器，才能落在存好与重绘之间。
  await page.evaluate(`new Promise((resolve) => {
    const field = document.querySelector(${JSON.stringify(FIELD)});
    const { port1, port2 } = new MessageChannel();
    const until = Date.now() + 1500;
    port1.onmessage = () => {
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      if (field.isConnected && Date.now() < until) port2.postMessage(0);
      else resolve();
    };
    port2.postMessage(0);
  })`);
  await page.locator(FIELD).waitFor({ state: "detached" });
  assert.equal(await page.getByText("再次保存将覆盖").count(), 0);
  assert.equal((await world.issue("WEB-45")).description, "新的描述");
});
