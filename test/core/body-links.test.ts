import assert from "node:assert/strict";
import { test } from "node:test";
import { type LinkChange, linksIn, withLink } from "../../src/contract/index.ts";
import { World } from "./world.ts";

const DOC = "https://acme.feishu.cn/docx/AbC";
const BODY = `见${DOC}，还有 [**旧**名](${DOC}) 和 \`${DOC}\`。

| 来源 |
| --- |
| [a \\| b](/issue/WEB-42) ${DOC} |

![图](${DOC}) [引用][1]

[1]: ${DOC}`;

test("认出正文里的链接，代码、图片和引用式的不算", () => {
  assert.deepEqual(
    linksIn(BODY).map(({ source, nth, text }) => [source, nth, text]),
    [
      [DOC, 1, null],
      [`[**旧**名](${DOC})`, 1, "旧名"],
      ["[a \\| b](/issue/WEB-42)", 1, "a | b"],
      [DOC, 2, null],
    ],
  );
});

test("改文字、网址或取消链接，其余原样，写的字符原样显示", () => {
  const change = (body: string, to: LinkChange) => {
    const [link] = linksIn(body);
    assert.ok(link);
    return withLink(body, link, to);
  };
  const other = "https://x.com/a_(b)";
  assert.equal(change(`看 ${DOC}。`, { text: "支付方案" }), `看 [支付方案](${DOC})。`);
  assert.equal(change(`看 ${DOC}。`, { url: other }), `看 ${other}。`);
  assert.equal(change(`看 [**旧**名](${DOC})。`, { url: other }), `看 [**旧**名](<${other}>)。`);
  assert.equal(change(`看 [旧名](${DOC})。`, { text: "" }), `看 ${DOC}。`);
  // 紧跟着字母时，光写网址会把后文算进去。
  assert.equal(change(`[旧名](${DOC})abc`, { text: "" }), `<${DOC}>abc`);
  assert.equal(change(`看 [**旧**名](${DOC})。`, { url: null }), "看 **旧**名。");
  assert.equal(change(`看 ${DOC}。`, { url: null, text: "支付方案" }), "看 支付方案。");
  assert.equal(change(`看 ${DOC}。`, { url: null }), `看 \`${DOC}\`。`);
  const odd = "a [b] *c* _d_ my_file | `e` \\ &lt; <i>";
  assert.equal(linksIn(change(`| x |\n| - |\n| ${DOC} |`, { text: odd }))[0]?.text, odd);
});

test("与他人的修改互不覆盖，已被改掉的不改，权限同编辑", async () => {
  const w = await World.sample();
  const lead = w.as("lead");
  const { version } = await w.issue("WEB-45");
  await lead.do("issue.update", { issue: "WEB-45", version, description: `- ${DOC}\n- ${DOC}` });
  const edit = (who: string, rest: object) =>
    w.as(who).do("text.edit_link", { target: "WEB-45", link: DOC, ...rest });
  await w.step(() => edit("codex/a", { nth: 2, text: "支付方案" }), ["issue.updated"]);
  assert.deepEqual(await edit("review/a", { url: "https://x.com/" }), { link: "https://x.com/" });
  assert.equal((await w.issue("WEB-45")).description, `- https://x.com/\n- [支付方案](${DOC})`);
  await w.step(() => edit("lead", { link: "https://x.com/", text: "" }), []);

  await lead.rejected("text.edit_link", { target: "WEB-45", link: DOC, text: "x" }, "not_found");
  await lead.rejected(
    "text.edit_link",
    { target: "WEB-45", link: "https://x.com/", url: "javascript:alert(1)" },
    "invalid_input",
  );
  const { comment } = await lead.do("comment.create", { issue: "WEB-45", body: DOC });
  const own = { target: comment.id, link: DOC, url: null, text: "方案" };
  await w.as("codex/a").rejected("text.edit_link", own, "not_allowed");
  assert.deepEqual(await lead.do("text.edit_link", own), { link: null });
});
