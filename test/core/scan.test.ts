import assert from "node:assert/strict";
import { test } from "node:test";
import { scan } from "../../src/core/ops/shared/scan.ts";

test("识别正文中的提及和编号", () => {
  assert.deepEqual(scan("请@Lead 与 **@front-end** 看 WEB-42、API-7，再看 WEB-42。"), {
    handles: ["lead", "front-end"],
    identifiers: [
      { key: "WEB", number: 42 },
      { key: "API", number: 7 },
    ],
  });
});

test("代码、链接地址、邮箱和相似写法不算", () => {
  const text = [
    "`@a WEB-1` 与 x@b.com、v1-WEB-2、WEB-3-x、web-4",
    "[说明](https://example.com/@c/WEB-5) <https://example.com/@d>",
    "```\n@e WEB-6\n```",
    "    @f WEB-7",
  ].join("\n\n");
  assert.deepEqual(scan(text), { handles: [], identifiers: [] });
});
