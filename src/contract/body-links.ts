import type { Nodes, Root } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";

/** 网址后面紧跟的中文标点不属于网址，解析器却会连同后文一并收进链接。 */
const URL_END = /[，。；：！？、（）「」『』《》【】“”‘’…]/;

export function* nodesIn(node: Nodes): Generator<Nodes> {
  yield node;
  if ("children" in node) for (const child of node.children) yield* nodesIn(child);
}

/** 在标点前加空格断开，重新解析，后文的格式才能照常识别。空格由调用者去掉，位置由 original 换回原文的。 */
export function parseLinks(text: string, parse: (text: string) => Root, tree = parse(text)) {
  /** 断开处在原文中的位置，升序。 */
  let cuts: number[] = [];
  const original = (offset: number) =>
    offset - cuts.filter((cut, before) => cut + before < offset).length;
  for (;;) {
    const found = [...nodesIn(tree)].flatMap((node) => {
      if (node.type !== "link") return [];
      const start = original(node.position?.start.offset ?? 0);
      const length = text.startsWith(node.url, start) ? node.url.search(URL_END) : -1;
      return length > 0 ? [start + length] : [];
    });
    if (!found.length) return { tree, original };
    cuts = [...cuts, ...found].toSorted((a, b) => a - b);
    const edges = [0, ...cuts];
    tree = parse(edges.map((at, i) => text.slice(at, edges[i + 1])).join(" "));
  }
}
/** 断开时加的空格。 */
export const BREAK = new RegExp(`^ (?=${URL_END.source})`);

/** 正文中写出来的一个链接。任务编号和 @成员 不算。 */
export interface BodyLink {
  start: number;
  end: number;
  /** 原文，如 [标题](网址) 或网址。 */
  source: string;
  /** 原文相同的链接中第几个，从 1 开始。 */
  nth: number;
  url: string;
  /** 显示的文字，不含格式。只写了网址的为空。 */
  text: string | null;
  /** 方括号之间的原文。 */
  label: string | null;
}

const plain = (node: Nodes): string =>
  "value" in node ? node.value : "children" in node ? node.children.map(plain).join("") : "";

/** 找出正文中的链接。网页与服务端共用，两边认出的是同一个。 */
export function linksIn(markdown: string): BodyLink[] {
  const { tree, original } = parseLinks(markdown, (text) =>
    fromMarkdown(text, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] }),
  );
  const seen = new Map<string, number>();
  return [...nodesIn(tree)].flatMap((node) => {
    const { start: from, end: to } = node.position ?? {};
    if (node.type !== "link" || from?.offset === undefined || to?.offset === undefined) return [];
    const start = original(from.offset);
    const end = original(to.offset);
    const source = markdown.slice(start, end);
    const nth = (seen.get(source) ?? 0) + 1;
    seen.set(source, nth);
    const titled = source.startsWith("[");
    const first = node.children[0]?.position?.start.offset;
    const last = node.children.at(-1)?.position?.end.offset;
    const label =
      titled && first !== undefined && last !== undefined
        ? markdown.slice(original(first), original(last))
        : null;
    return [{ start, end, source, nth, url: node.url, text: titled ? plain(node) : null, label }];
  });
}

/** 文字中会被当成格式的字符前加反斜杠，显示时与所写的一样。 */
const literal = (text: string) =>
  text
    .replaceAll(/\s+/g, " ")
    .trim()
    .replaceAll(/[\\`*[\]<~|]|(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])|&(?=#?\w+;)/gu, "\\$&");

const UNSAFE = /[\s<>|]/g;
/** 写成 Markdown 链接。 */
export function linkSource(text: string, url: string): string {
  const to = url.replaceAll(UNSAFE, (c) => encodeURIComponent(c));
  return `[${literal(text)}](${/[()]/.test(to) ? `<${to}>` : to})`;
}

export interface LinkChange {
  /** 新的显示文字，不给则不变，留空则只写网址。 */
  text?: string | undefined;
  /** 新的网址，不给则不变，为空则取消链接，只留文字。 */
  url?: string | null | undefined;
}
/** 只改这一个链接，其余原样保留。 */
export function withLink(markdown: string, link: BodyLink, change: LinkChange): string {
  const put = (source: string) =>
    `${markdown.slice(0, link.start)}${source}${markdown.slice(link.end)}`;
  const text = change.text?.trim();
  if (change.url === null) return put(text ? literal(text) : (link.label ?? `\`${link.url}\``));
  const url = change.url ?? link.url;
  if (text) return put(linkSource(text, url));
  if (text === undefined && link.label !== null) {
    // 文字不变时保留其中的格式。
    const [, to = ""] = /^\[\]\((.*)\)$/s.exec(linkSource("", url)) ?? [];
    return put(`[${link.label}](${to})`);
  }
  // 与前后文字连在一起会认错的，用尖括号隔开；站内路径只能写成带文字的。
  const bare = url.replaceAll(UNSAFE, (c) => encodeURIComponent(c));
  for (const source of [bare, `<${bare}>`]) {
    const result = put(source);
    if (linksIn(result).some((l) => l.start === link.start && l.source === source)) return result;
  }
  return put(linkSource(url, url));
}
