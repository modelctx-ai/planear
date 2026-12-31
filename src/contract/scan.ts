import type { Nodes } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";

interface Scan {
  /** 提到的 handle，不含 @，小写去重。是否存在由调用方核对。 */
  handles: string[];
  /** 提到的 Issue 编号，去重。 */
  identifiers: { key: string; number: number }[];
}

export const MENTION = /(?<![\w@./-])@([a-z0-9][a-z0-9_-]*)/gi;
export const IDENTIFIER = /(?<![\w-])([A-Z][A-Z0-9]{0,9})-(\d{1,9})(?![\w-])/g;

/** 找出 Markdown 正文中的提及和编号。代码块、行内代码、原始 HTML 和链接地址不算。 */
export function scan(...markdown: string[]): Scan {
  const handles = new Set<string>();
  const identifiers = new Map<string, { key: string; number: number }>();
  const visit = (node: Nodes) => {
    if (node.type === "text") {
      for (const [, handle = ""] of node.value.matchAll(MENTION)) handles.add(handle.toLowerCase());
      for (const [, key = "", number] of node.value.matchAll(IDENTIFIER)) {
        identifiers.set(`${key}-${Number(number)}`, { key, number: Number(number) });
      }
    }
    if ("children" in node) for (const child of node.children) visit(child);
  };
  for (const text of markdown) visit(fromMarkdown(text));
  return { handles: [...handles], identifiers: [...identifiers.values()] };
}
