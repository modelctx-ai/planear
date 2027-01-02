import assert from "node:assert/strict";
import { test } from "node:test";
import { innerPathsIn, readInner } from "../../src/contract/index.ts";

const HEX = "94053d80d2714ef5a840872669d218b2";

test("认出没写成链接的站内地址，代码、链接和网址里的不算", () => {
  const found = (text: string) => innerPathsIn(text);
  assert.deepEqual(found(`用 file.get 读取 fil_${HEX}。交接见《方法》document://doc_${HEX}`), [
    `/files/fil_${HEX}`,
    `/document/doc_${HEX}`,
  ]);
  assert.deepEqual(found(`issue://web-42、project://WEB，view://viw_${HEX}`), [
    "/issues/WEB-42",
    "/project/WEB",
    `/view/viw_${HEX}`,
  ]);
  assert.deepEqual(found(`/node/nod_${HEX} gph_${HEX}`), [`/node/nod_${HEX}`, `/graph/gph_${HEX}`]);
  for (const text of [
    `\`doc_${HEX}\``,
    `[名称](/document/doc_${HEX})`,
    `https://other.example/document/doc_${HEX}`,
    `doc_${HEX}0`,
    `/graph/gph_${HEX}?q=x`,
    "doc_missing",
    "project://WEB-42",
  ])
    assert.deepEqual(found(text), [], text);
});

test("整段只是一个地址时才换成路径", () => {
  assert.equal(readInner(`document://doc_${HEX}`)?.path, `/document/doc_${HEX}`);
  assert.deepEqual(readInner("issue://WEB-42"), { path: "/issues/WEB-42", project: "WEB" });
  assert.equal(readInner(`见 doc_${HEX}`), null);
  assert.equal(readInner("https://example.com"), null);
});
