import type { Nodes } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";

/** 正文中可勾选的一项。 */
export interface ChecklistItem {
  /** 列表项在正文中的起点。 */
  start: number;
  /** 方括号之间那个字符的位置。 */
  mark: number;
  checked: boolean;
  /** 方框之后到行尾的原文。 */
  text: string;
  /** 文字相同的项中第几条，从 1 开始。 */
  nth: number;
}

const BOX = /^(?:[-*+]|\d+[.)])\s+\[([ \t\nxX])\][ \t]+(\S.*)/;

/** 找出 `- [ ]` 清单项。代码块里的不算。网页与服务端共用，两边认出的是同一条。 */
export function checklistOf(markdown: string): ChecklistItem[] {
  const items: ChecklistItem[] = [];
  const seen = new Map<string, number>();
  const visit = (node: Nodes) => {
    const start = node.type === "listItem" ? node.position?.start.offset : undefined;
    const box = start === undefined ? null : BOX.exec(markdown.slice(start));
    if (start !== undefined && box) {
      const text = (box[2] ?? "").trimEnd();
      const nth = (seen.get(text) ?? 0) + 1;
      seen.set(text, nth);
      const mark = start + box[0].indexOf("[") + 1;
      items.push({ start, mark, checked: /x/i.test(box[1] ?? ""), text, nth });
    }
    if ("children" in node) for (const child of node.children) visit(child);
  };
  visit(fromMarkdown(markdown));
  return items;
}

/** 只改方框里的那个字符，其余原样保留。 */
export const withMark = (markdown: string, { mark }: ChecklistItem, checked: boolean) =>
  `${markdown.slice(0, mark)}${checked ? "x" : " "}${markdown.slice(mark + 1)}`;
