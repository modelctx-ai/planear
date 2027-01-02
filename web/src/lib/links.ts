import type { Workspace } from "../../../src/contract/index.ts";
import { queryClient, useRead } from "./api.ts";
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

/** 网页的页面。首页、MCP 地址和邀请链接写的是地址本身，用别的地址写时照原样。 */
const PAGE =
  /^\/(archive|documents?|drafts|files|graphs?|inbox|issues?|members?|my|new|node|projects?|search|settings|teams?|views?)(\/|$)/;
const WORKSPACE = ["workspace.get", {}];
/** 显示链接的部件用它，读到本站的其他地址后重新显示。 */
export const useAddresses = () => void useRead("workspace.get", {});

/** 本站的网址。用本站别的地址写的也算，如在内网打开时正文里的公网域名。 */
function ownUrl(href: string): URL | null {
  const url = href.startsWith("/") || URL.canParse(href) ? new URL(href, location.origin) : null;
  if (!url || url.origin === location.origin) return url;
  const known = queryClient.getQueryData<Workspace>(WORKSPACE)?.addresses;
  // 代理可能没有说明外层是 https，因此只比主机。
  const ours = /^https?:$/.test(url.protocol) && known?.some((a) => new URL(a).host === url.host);
  return ours && PAGE.test(url.pathname) ? url : null;
}

/** 本站附件的 ID。 */
export const fileAt = (href: string): string | null =>
  /^\/files\/(\w+)$/.exec(ownUrl(href)?.pathname ?? "")?.[1] ?? null;

/** 指向本站页面的地址返回其路径，其他返回空。附件由服务端直接提供，不算页面。 */
export function innerPath(href: string): string | null {
  const url = ownUrl(href);
  if (!url || url.pathname.startsWith("/files/")) return null;
  // 任务以前的地址是 /issue/<编号>。
  const path = url.pathname.replace(/^\/issue\//, "/issues/");
  return path + url.search + url.hash;
}

/** 本站的换成当前地址下的路径，不绕到别的地址重新登录。 */
export function localUrl(href: string): string {
  const file = fileAt(href);
  return innerPath(href) ?? (file ? `/files/${file}` : href);
}
