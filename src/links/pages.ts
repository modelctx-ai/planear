import type { LinkTarget } from "../contract/link-target.ts";
import type { Lookup, Page } from "./lookup.ts";

/**
 * 不用令牌也能读到的公开网页。只读平台自己域名下的网页，读到的是任何人不登录都能看到的内容。
 * 没有权限时平台会转到登录页或给出通用标题，两种都按查不到处理。
 */

const page = (
  url: string,
  domains: string[],
  title: (html: string) => unknown,
  more: Partial<Page> = {},
): Lookup => ({
  url,
  // Notion 只向自称机器人的访问者给出带标题的网页。
  headers: { accept: "text/html", "user-agent": "SignalBot/1.0 (link preview)" },
  title: (html) => title(html as string),
  page: { domains, timeout: 5000, ...more },
});

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (text: string) =>
  text.replaceAll(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w+));/gi, (all, decimal, hex, name) => {
    const code = decimal ? Number(decimal) : Number.parseInt(hex, 16);
    if (name) return ENTITIES[name.toLowerCase()] ?? all;
    return code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });

const ogTitle = (html: string): string | null => {
  const [, title] = /<meta property="og:title" content="([^"]*)"/.exec(html) ?? [];
  return title ? decode(title) : null;
};
/** 标题带平台固定的后缀时才算，其余是平台自己的介绍。 */
const before = (suffix: RegExp) => (html: string) => {
  const title = ogTitle(html) ?? "";
  const at = title.search(suffix);
  return at > 0 ? title.slice(0, at) : null;
};

const GITHUB_SUFFIX = {
  issue: / · Issue #\d+ · [^·]+$/,
  pull: / by \S+ · Pull Request #\d+ · [^·]+$/,
  discussion: / · [^·]+ · Discussion #\d+$/,
};
/** API 限流，或只有带令牌才能查时，改读网页。 */
export function githubPage({ kind, scope, id }: LinkTarget): Lookup[] {
  const paths = { issue: "issues", pull: "pull", discussion: "discussions" };
  if (kind !== "issue" && kind !== "pull" && kind !== "discussion") return [];
  const [owner = "", name = ""] = scope.split("/").map(encodeURIComponent);
  const url = `https://github.com/${owner}/${name}/${paths[kind]}/${encodeURIComponent(id)}`;
  return [page(url, ["github.com"], before(GITHUB_SUFFIX[kind]))];
}

export function notionPage({ id }: LinkTarget, { hostname }: URL): Lookup {
  const base = hostname.endsWith(".notion.site")
    ? `https://${hostname}`
    : "https://app.notion.com/p";
  return page(`${base}/${id}`, ["notion.com", "notion.so", "notion.site"], before(/ \| Notion$/));
}

export function googlePage(_: LinkTarget, { hostname, pathname, searchParams }: URL): Lookup {
  // 早年分享的文件要带上这个参数才能打开。
  const key = searchParams.get("resourcekey");
  const query = key ? `?resourcekey=${encodeURIComponent(key)}` : "";
  // 登录页在 accounts.google.com，不跟过去。
  return page(`https://${hostname}${pathname}${query}`, [hostname], ogTitle);
}

const FEISHU_TITLE = /id="ccm-opendoc-document-permission"[^>]*>\s*\{"title":("(?:[^"\\]|\\.)*")/;
export function feishuPage(_: LinkTarget, { hostname, pathname }: URL): Lookup {
  return page(
    `https://${hostname}${pathname}`,
    ["feishu.cn", "feishu.net", "larksuite.com", "larkoffice.com"],
    (html) => {
      const [, title] = FEISHU_TITLE.exec(html) ?? [];
      return title && JSON.parse(title);
    },
    // 公开文档先经登录站点领一个访客身份再跳回来，前后有八九次跳转。
    { timeout: 20_000, cookies: true },
  );
}
