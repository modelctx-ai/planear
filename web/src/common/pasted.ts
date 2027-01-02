import type { ClipboardEvent } from "react";
import { readLink } from "../../../src/contract/link-target.ts";
import { innerPath, sameUrl } from "../lib/links.ts";

/** 网页标题末尾由平台加上的部分，图标已经说明是哪个平台。 */
const SITE =
  /( by \S+)? · Pull Request #\d+ · .*$| · Issue #\d+ · .*$| · [^·]+ · Discussion #\d+.*$| \([#!]\d+\) · .* · GitLab$| · GitHub$| \| Notion$| - Google [^-]+$| - (飞书云文档|Feishu Docs|Lark Docs)$| – Figma$| - Jira$/;

/** 剪贴板里恰好是一个带标题的外部链接时，返回网址和标题，标题前补上编号。 */
export function pastedLink(data: DataTransfer): { url: string; title: string } | null {
  const html = data.getData("text/html");
  if (!html) return null;
  const { body } = new DOMParser().parseFromString(html, "text/html");
  const [link, ...others] = body.querySelectorAll("a");
  const url = link?.getAttribute("href") ?? "";
  if (!link || others.length || !/^https?:/.test(url) || !URL.canParse(url)) return null;
  const text = link.textContent.trim();
  const plain = data.getData("text/plain").trim();
  if (body.textContent.trim() !== text || innerPath(url) !== null) return null;
  // 只复制了链接文字时，认得出平台才补上网址，其余仍按文字粘贴。
  if (!sameUrl(plain, url) && !(plain === text && readLink(url))) return null;
  const title = text.replaceAll(/\s+/g, " ").replace(SITE, "").trim();
  if (!title || sameUrl(title, url)) return null;
  const ref = readLink(url)?.ref;
  return { url, title: ref && !title.includes(ref) ? `${ref} ${title}` : title };
}

const BLOCKS = "h1, h2, h3, h4, h5, h6, ul, ol, table, pre, blockquote, a[href]";
const MARKS = "strong, b, em, i, del, s, code";

/**
 * 剪贴板里值得保留格式的内容，已改成适合转成 Markdown 的样子。代码编辑器也会给出 HTML，
 * 但只有颜色，没有标题、列表这些，照文字粘贴。
 */
export function richText(data: DataTransfer): HTMLElement | null {
  const html = data.getData("text/html");
  if (!html || data.files.length) return null;
  const { body } = new DOMParser().parseFromString(html, "text/html");
  // 只有一个网址时照文字粘贴，显示时自会成为链接。
  if (sameUrl(body.textContent.trim(), body.querySelector("a")?.href ?? "")) return null;
  for (const extra of body.querySelectorAll("style, script, meta, title, button")) extra.remove();
  // 有的软件用不加粗的 b 包住全部内容。
  for (const plain of body.querySelectorAll<HTMLElement>("b, strong"))
    if (/^(normal|[1-4]00)$/.test(plain.style.fontWeight)) plain.replaceWith(...plain.childNodes);
  // 从本站复制的编号和 @成员 写回原样，不写成网址。
  for (const anchor of body.querySelectorAll("a")) {
    const path = innerPath(anchor.href);
    const handle = path && /^\/member\/([^/]+)$/.exec(path)?.[1];
    const text = anchor.textContent.trim();
    if (handle && text.startsWith("@")) anchor.replaceWith(`@${handle}`);
    else if (path === `/issues/${text}`) anchor.replaceWith(text);
  }
  return body.querySelector(`${BLOCKS}, ${MARKS}`) ? body : null;
}

/** 用于填网址的输入框：粘贴时把标题一并填进前后的标题框，已经填了的不动。 */
export const pasteLink = (titleName: string) => (event: ClipboardEvent<HTMLInputElement>) => {
  const link = pastedLink(event.clipboardData);
  if (!link) return;
  event.preventDefault();
  const field = event.currentTarget;
  field.value = link.url;
  const title = field.parentElement?.querySelector<HTMLInputElement>(`[name="${titleName}"]`);
  if (title && !title.value) title.value = link.title;
};
