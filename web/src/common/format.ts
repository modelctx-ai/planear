/**
 * 在 Markdown 原文上加减格式。都是不碰页面的函数：给出现在的文字与选区，得到要替换哪一段、
 * 换成什么、之后选中哪里。写法见 docs/ui/editor.md。
 */

export interface State {
  text: string;
  start: number;
  end: number;
}
export interface Edit {
  /** 被替换的一段。 */
  from: number;
  to: number;
  insert: string;
  /** 替换后的选区，位置按替换后的全文计。 */
  select: [start: number, end: number];
}

const INLINE = { bold: "**", italic: "*", strike: "~~", code: "`" } as const;
type Inline = keyof typeof INLINE;
const LINE = {
  h1: "# ",
  h2: "## ",
  h3: "### ",
  bullets: "- ",
  numbers: "1. ",
  tasks: "- [ ] ",
  quote: "> ",
} as const;
type Line = keyof typeof LINE;
export type Format = Inline | Line;

const isInline = (format: Format): format is Inline => format in INLINE;

const runOf = (text: string, mark: string) =>
  text.length - text.replace(new RegExp(`\\${mark}+$`), "").length;
const reverse = (text: string) => [...text].toReversed().join("");

/** 紧贴选区两侧的同种记号各有几个，取少的一侧。 */
function around({ text, start, end }: State, mark: string) {
  const char = mark[0] as string;
  return Math.min(runOf(text.slice(0, start), char), runOf(reverse(text.slice(end)), char));
}
/** `***` 是加粗加斜体，因此斜体看单数，加粗看是否有两个。 */
const wrapped = (count: number, format: Inline) =>
  format === "italic" ? count % 2 === 1 : count >= INLINE[format].length;

/** 去掉选区首尾的空格和记号，光标落在记号外面也算选中了里面的字。 */
function trimmed({ text, start, end }: State, mark: string): State {
  let [from, to] = [start, end];
  while (from < to && /\s/.test(text[from] as string)) from += 1;
  while (to > from && /\s/.test(text[to - 1] as string)) to -= 1;
  const inner = text.slice(from, to);
  const char = mark[0] as string;
  const count = Math.min(runOf(reverse(inner), char), runOf(inner, char));
  return count > 0 && inner.length > count * 2
    ? { text, start: from + count, end: to - count }
    : { text, start: from, end: to };
}

function toggleInline(state: State, format: Inline): Edit {
  const mark = INLINE[format];
  const at = trimmed(state, mark);
  const { start, end } = at;
  const inner = state.text.slice(start, end);
  const size = mark.length;
  if (wrapped(around(at, mark), format)) {
    return {
      from: start - size,
      to: end + size,
      insert: inner,
      select: [start - size, end - size],
    };
  }
  return {
    from: start,
    to: end,
    insert: `${mark}${inner}${mark}`,
    select: [start + size, end + size],
  };
}

/** 选区所在的整行。选区停在下一行行首时不算那一行。 */
function lineRange({ text, start, end }: State) {
  const last = end > start && text[end - 1] === "\n" ? end - 1 : end;
  const from = text.lastIndexOf("\n", start - 1) + 1;
  const next = text.indexOf("\n", last);
  return { from, to: next < 0 ? text.length : next };
}

const ITEM = /^(\s*)([-*+]|\d+[.)])( +\[[ xX]\])?( +|$)/;
const PREFIX = /^(\s*)(?:#{1,6} +|> ?|(?:[-*+]|\d+[.)])(?: +\[[ xX]\])?(?: +|$))/;
/** 这一行现在的写法。 */
const PATTERN: Record<Line, RegExp> = {
  h1: /^# /,
  h2: /^## /,
  h3: /^### /,
  tasks: /^\s*[-*+] +\[[ xX]\]( |$)/,
  bullets: /^\s*[-*+] +(?!\[[ xX]\]( |$))/,
  numbers: /^\s*\d+[.)] /,
  quote: /^\s*> ?/,
};

function toggleLines(state: State, format: Line): Edit {
  const { from, to } = lineRange(state);
  const lines = state.text.slice(from, to).split("\n");
  const filled = lines.filter((line) => line.trim());
  const on = filled.length > 0 && filled.every((line) => PATTERN[format].test(line));
  let number = 0;
  const changed = lines.map((line) => {
    if (!line.trim() && lines.length > 1) return line;
    const indent = /^\s*/.exec(line)?.[0] ?? "";
    // 引用里可以有列表，因此只在外面加，不换掉里面的。
    if (format === "quote") return on ? line.replace(/^(\s*)> ?/, "$1") : `> ${line}`;
    const body = line.replace(PREFIX, "");
    if (on) return indent + body;
    number += 1;
    const heading = format.startsWith("h");
    return (heading ? "" : indent) + (format === "numbers" ? `${number}. ` : LINE[format]) + body;
  });
  const insert = changed.join("\n");
  if (state.start !== state.end) return { from, to, insert, select: [from, from + insert.length] };
  // 没有选中时光标跟着原来的字走。
  const rest = state.text.length - (state.text.length - to) - state.start;
  const caret = from + Math.max(0, insert.length - rest);
  return { from, to, insert, select: [caret, caret] };
}

export const toggle = (state: State, format: Format) =>
  isInline(format) ? toggleInline(state, format) : toggleLines(state, format);

/** 选区已有的格式，工具条据此亮起。 */
export function active(state: State): Set<Format> {
  const { from, to } = lineRange(state);
  const lines = state.text
    .slice(from, to)
    .split("\n")
    .filter((line) => line.trim());
  return new Set([
    ...(Object.keys(INLINE) as Inline[]).filter((format) =>
      wrapped(around(trimmed(state, INLINE[format]), INLINE[format]), format),
    ),
    ...(Object.keys(LINE) as Line[]).filter(
      (format) => lines.length > 0 && lines.every((line) => PATTERN[format].test(line)),
    ),
  ]);
}

/** 把选中的字变成链接。没有网址时光标停在括号里。 */
export function link({ text, start, end }: State, url = ""): Edit {
  const label = text.slice(start, end);
  const insert = `[${label}](${url})`;
  const caret = url ? start + insert.length : start + insert.length - 1;
  return { from: start, to: end, insert, select: [caret, caret] };
}

/** 光标是否在代码块里，那里的字照原样写。 */
const inCode = (text: string, at: number) =>
  (text.slice(0, at).match(/^ {0,3}(```|~~~)/gm)?.length ?? 0) % 2 === 1;

/** 在列表或引用里回车：续写下一项，空项则退出。其余交给浏览器。 */
export function enter(state: State): Edit | null {
  const { text, start, end } = state;
  if (inCode(text, start)) return null;
  const from = text.lastIndexOf("\n", start - 1) + 1;
  const line = text.slice(from, start);
  const item = ITEM.exec(line);
  const quote = /^\s*> ?/.exec(line)?.[0];
  const lead = item?.[0] ?? quote;
  if (!lead) return null;
  const { to } = lineRange({ text, start, end: start });
  if (!line.slice(lead.length).trim() && !text.slice(start, to).trim()) {
    if (item?.[1]) return indent({ text, start, end: start }, true);
    return { from, to, insert: "", select: [from, from] };
  }
  const [, space = "", mark = "", task = "", gap = ""] = item ?? [];
  const next = mark.replace(/\d+/, (n) => String(Number(n) + 1));
  const prefix = item ? `${space}${next}${task && " [ ]"}${gap || " "}` : lead;
  const caret = start + 1 + prefix.length;
  return { from: start, to: end, insert: `\n${prefix}`, select: [caret, caret] };
}

/** 缩进或退回一级。不在列表里时为空，Tab 照常移到下一个控件。 */
export function indent(state: State, back: boolean): Edit | null {
  const { text } = state;
  const { from, to } = lineRange(state);
  if (inCode(text, from)) return null;
  const lines = text.slice(from, to).split("\n");
  if (!lines.some((line) => ITEM.test(line))) return null;
  // 下级须与上一项的文字对齐才算嵌套，「1. 」要三格，「- 」要两格。
  const before = text.slice(0, Math.max(0, from - 1)).split("\n");
  const above = ITEM.exec(before.at(-1) ?? "") ?? ITEM.exec(lines[0] ?? "");
  const step = (above?.[2]?.length ?? 1) + 1;
  const changed = lines.map((line) => {
    if (!line.trim()) return line;
    return back ? line.replace(new RegExp(`^ {1,${step}}|^\t`), "") : " ".repeat(step) + line;
  });
  const insert = changed.join("\n");
  const first = (changed[0]?.length ?? 0) - (lines[0]?.length ?? 0);
  const total = insert.length - (to - from);
  const start = Math.max(from, state.start + first);
  return { from, to, insert, select: [start, Math.max(start, state.end + total)] };
}

/** 把所在的行与上一行或下一行对调。 */
export function moveLines(state: State, by: 1 | -1): Edit | null {
  const { text } = state;
  const { from, to } = lineRange(state);
  const own = text.slice(from, to);
  if (by === -1) {
    if (from === 0) return null;
    const above = text.lastIndexOf("\n", from - 2) + 1;
    const other = text.slice(above, from - 1);
    const shift = from - above;
    return {
      from: above,
      to,
      insert: `${own}\n${other}`,
      select: [state.start - shift, state.end - shift],
    };
  }
  if (to === text.length) return null;
  const next = text.indexOf("\n", to + 1);
  const below = next < 0 ? text.length : next;
  const other = text.slice(to + 1, below);
  const shift = other.length + 1;
  return {
    from,
    to: below,
    insert: `${other}\n${own}`,
    select: [state.start + shift, state.end + shift],
  };
}

/** 单独成段地插入一块，前后补上空行。caret 为光标在块内的位置。 */
export function block({ text, start, end }: State, body: string, caret = body.length): Edit {
  const before = text.slice(0, start);
  const lead = !before || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
  const trail = /^\n/.test(text.slice(end)) ? "" : "\n";
  const at = start + lead.length + caret;
  return { from: start, to: end, insert: `${lead}${body}${trail}`, select: [at, at] };
}
