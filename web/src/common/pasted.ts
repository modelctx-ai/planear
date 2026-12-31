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
