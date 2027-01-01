import assert from "node:assert/strict";
import { test } from "node:test";
import {
  active,
  block,
  type Edit,
  enter,
  indent,
  link,
  moveLines,
  type State,
  toggle,
} from "../web/src/common/format.ts";

/** 用 | 标出光标，两个 | 之间为选中的文字。 */
function at(marked: string): State {
  const [before = "", middle = "", after] = marked.split("|");
  return after === undefined
    ? { text: before + middle, start: before.length, end: before.length }
    : { text: before + middle + after, start: before.length, end: before.length + middle.length };
}
function shown(marked: string, edit: (state: State) => Edit | null): string | null {
  const state = at(marked);
  const done = edit(state);
  if (!done) return null;
  const text = state.text.slice(0, done.from) + done.insert + state.text.slice(done.to);
  const [start, end] = done.select;
  return start === end
    ? `${text.slice(0, start)}|${text.slice(start)}`
    : `${text.slice(0, start)}|${text.slice(start, end)}|${text.slice(end)}`;
}

test("行内格式：加上再去掉，加粗与斜体互不影响，选中时带了空格或记号也一样", () => {
  const cases: [string, Parameters<typeof toggle>[1], string][] = [
    ["改成|按类型|分组", "bold", "改成**|按类型|**分组"],
    ["改成**|按类型|**分组", "bold", "改成|按类型|分组"],
    ["改成|**按类型**|分组", "bold", "改成|按类型|分组"],
    ["改成| 按类型 |分组", "italic", "改成 *|按类型|* 分组"],
    ["**|重点|**", "italic", "***|重点|***"],
    ["***|重点|***", "italic", "**|重点|**"],
    ["***|重点|***", "bold", "*|重点|*"],
    ["写|这里", "code", "写`|`这里"],
    ["|旧|", "strike", "~~|旧|~~"],
  ];
  for (const [from, format, to] of cases)
    assert.equal(
      shown(from, (s) => toggle(s, format)),
      to,
    );
  assert.deepEqual([...active(at("- **|重点|**"))], ["bold", "bullets"]);
});

test("整行格式：多行一起改，可互相转换，有序列表重新编号", () => {
  const cases: [string, Parameters<typeof toggle>[1], string][] = [
    ["标|题", "h2", "## 标|题"],
    ["## 标|题", "h2", "标|题"],
    ["# 标|题", "h3", "### 标|题"],
    ["|一\n二|\n三", "numbers", "|1. 一\n2. 二|\n三"],
    ["|1. 一\n2. 二|", "tasks", "|- [ ] 一\n- [ ] 二|"],
    ["|- [x] 一\n- [ ] 二|", "tasks", "|一\n二|"],
    ["|- 一\n\n- 二|", "quote", "|> - 一\n\n> - 二|"],
    ["|", "bullets", "- |"],
  ];
  for (const [from, format, to] of cases)
    assert.equal(
      shown(from, (s) => toggle(s, format)),
      to,
    );
});

test("列表：回车续写，空项先退一级再退出；代码块里不续写", () => {
  const cases: [string, string | null][] = [
    ["- 一|", "- 一\n- |"],
    ["9. 一|二", "9. 一\n10. |二"],
    ["- [x] 一|", "- [x] 一\n- [ ] |"],
    ["- 一\n  - |", "- 一\n- |"],
    ["- 一\n- |", "- 一\n|"],
    ["> 引用|", "> 引用\n> |"],
    ["普通|", null],
    ["```\n- 一|", null],
  ];
  for (const [from, to] of cases) assert.equal(shown(from, enter), to, from);
});

test("缩进与移动行：下级对齐上一项的文字，不在列表里时不处理", () => {
  const cases: [string, (s: State) => Edit | null, string | null][] = [
    ["1. 一\n- 二|", (s) => indent(s, false), "1. 一\n   - 二|"],
    ["- 一\n|- 二\n- 三|", (s) => indent(s, false), "- 一\n  |- 二\n  - 三|"],
    ["- 一\n  - 二|", (s) => indent(s, true), "- 一\n- 二|"],
    ["普通|", (s) => indent(s, false), null],
    ["一\n二|\n三", (s) => moveLines(s, -1), "二|\n一\n三"],
    ["一\n二|\n三", (s) => moveLines(s, 1), "一\n三\n二|"],
    ["一|", (s) => moveLines(s, 1), null],
  ];
  for (const [from, edit, to] of cases) assert.equal(shown(from, edit), to, from);
});

test("链接与成段插入", () => {
  assert.equal(
    shown("见|说明|", (s) => link(s)),
    "见[说明](|)",
  );
  assert.equal(
    shown("见|说明|", (s) => link(s, "https://a.b")),
    "见[说明](https://a.b)|",
  );
  assert.equal(
    shown("前文|", (s) => block(s, "---")),
    "前文\n\n---|\n",
  );
});
