import { tr } from "./i18n.ts";

/** 点正文里的站内链接时在哪个站内标签页打开。外部链接总在浏览器的新标签页打开。 */
export const LINK_TARGETS = {
  here: tr("当前标签页", "Same tab"),
  tab: tr("新标签页", "New tab"),
} as const;
export type LinkTarget = keyof typeof LINK_TARGETS;

const KEY = "link-target";
export const linkTarget = (): LinkTarget => (localStorage.getItem(KEY) === "tab" ? "tab" : "here");
export const setLinkTarget = (target: LinkTarget) => localStorage.setItem(KEY, target);

/** 链接文字就是网址本身。浏览器会把其中的中文转码，两种写法算同一个。 */
export const sameUrl = (text: string, href: string): boolean =>
  text === href ||
  (URL.canParse(text) && URL.canParse(href) && new URL(text).href === new URL(href).href);

/** 本站附件的 ID。 */
export const fileAt = (href: string): string | null => {
  const url = URL.parse(href, location.origin);
  if (url?.origin !== location.origin) return null;
  return /^\/files\/(\w+)$/.exec(url.pathname)?.[1] ?? null;
};

/** 指向本站页面的地址返回其路径，其他返回空。附件由服务端直接提供，不算页面。 */
export function innerPath(href: string): string | null {
  if (!href.startsWith("/") && !URL.canParse(href)) return null;
  const url = new URL(href, location.origin);
  if (url.origin !== location.origin || url.pathname.startsWith("/files/")) return null;
  // 任务以前的地址是 /issue/<编号>。
  const path = url.pathname.replace(/^\/issue\//, "/issues/");
  return path + url.search + url.hash;
}
