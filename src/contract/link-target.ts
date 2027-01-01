/** 从网址识别它指向哪个平台的什么内容。服务端与网页共用，不依赖其他模块。 */

export const LINK_PLATFORMS = [
  "github",
  "gitlab",
  "linear",
  "notion",
  "figma",
  "google",
  "slack",
  "feishu",
  "jira",
  "confluence",
] as const;
export type LinkPlatform = (typeof LINK_PLATFORMS)[number];

export const LINK_KINDS = [
  "issue",
  "pull",
  "merge",
  "discussion",
  "epic",
  "project",
  "milestone",
  "initiative",
  "repository",
  "commit",
  "branch",
  "folder",
  "file",
  "release",
  "run",
  "snippet",
  "document",
  "sheet",
  "slides",
  "form",
  "database",
  "view",
  "design",
  "whiteboard",
  "mindmap",
  "minutes",
  "prototype",
  "message",
  "channel",
  "page",
] as const;
export type LinkKind = (typeof LINK_KINDS)[number];

export interface LinkTarget {
  platform: LinkPlatform;
  kind: LinkKind;
  /** 平台上显示的编号，如 #23、!12、ENG-123。 */
  ref: string | null;
  /** 网址里就能读出的名称。 */
  title: string | null;
  /** 所在的仓库、群组等，查询标题时用。 */
  scope: string;
  id: string;
}

type Found = Pick<LinkTarget, "kind"> & Partial<LinkTarget>;
interface Address {
  url: URL;
  host: string;
  /** 路径各段，已解码。 */
  path: string[];
}

const isNumber = (text: string | undefined): text is string => /^\d+$/.test(text ?? "");
const words = (slug: string) => slug.replaceAll(/[-_+]+/g, " ").trim() || null;
const under = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

/** 代码托管平台上，仓库内各种页面共有的写法。 */
function codePage(section: string | undefined, rest: string[], hash: string): Found | null {
  const [id = "", ...path] = rest;
  switch (section) {
    case "commit":
      return id ? { kind: "commit", ref: id.slice(0, 7), id } : null;
    case "blob": {
      const [, from, to] = /^#L(\d+)(?:-L?(\d+))?/.exec(hash) ?? [];
      const lines = from ? `:${from}${to ? `-${to}` : ""}` : "";
      return path.length ? { kind: "file", title: path.join("/") + lines } : null;
    }
    case "tree":
      if (!id) return null;
      return path.length
        ? { kind: "folder", title: path.join("/") }
        : { kind: "branch", title: id };
    case "milestones":
    case "milestone":
      return isNumber(id) ? { kind: "milestone", ref: `#${id}`, id } : null;
    default:
      return null;
  }
}

/** 第一段是站点自己的页面，不是账号。 */
const GITHUB_PAGES = new Set(
  "about apps collections enterprise explore features issues login marketplace new notifications organizations orgs pulls search security settings sponsors stars topics trending users".split(
    " ",
  ),
);

function github({ host, url, path }: Address): Found | null {
  if (host === "gist.github.com") return path[1] ? { kind: "snippet" } : null;
  if (host !== "github.com") return null;
  const [owner = "", name = "", section, ...rest] = path;
  const [id = ""] = rest;
  if ((owner === "orgs" || owner === "users") && section === "projects" && isNumber(id))
    return { kind: "project", ref: `#${id}`, scope: `${owner}/${name}`, id };
  if (!owner) return null;
  const page: Found = { kind: "page", title: path.join("/") };
  if (!name || GITHUB_PAGES.has(owner)) return page;
  const scope = `${owner}/${name.replace(/\.git$/, "")}`;
  const numbered = { issues: "issue", pull: "pull", discussions: "discussion" } as const;
  const inside = (): Found => {
    if (!section) return { kind: "repository", title: scope };
    if (Object.hasOwn(numbered, section) && isNumber(id))
      return { kind: numbered[section as keyof typeof numbered], ref: `#${id}`, id };
    if (section === "releases" && id === "tag" && rest[1]) {
      const tag = rest.slice(1).join("/");
      return { kind: "release", title: tag, id: tag };
    }
    if (section === "actions" && id === "runs" && isNumber(rest[1]))
      return { kind: "run", id: rest[1] };
    if (section === "wiki" && id) return { kind: "page", title: words(id) };
    return codePage(section, rest, url.hash) ?? page;
  };
  return { scope, ...inside() };
}

const GITLAB_SECTIONS = new Set(
  "issues work_items merge_requests epics milestones commit blob tree releases pipelines snippets wikis".split(
    " ",
  ),
);

/** 自建的域名各不相同，靠 GitLab 独有的 /-/ 路径识别。 */
function gitlab({ host, url, path }: Address): Found | null {
  const named = host === "gitlab.com" || host.startsWith("gitlab.");
  let split = path.indexOf("-");
  let sections = path.slice(split + 1);
  if (split < 0) {
    // 旧网址没有 /-/。
    split = path.findIndex((part, i) => i > 1 && GITLAB_SECTIONS.has(part) && path[i + 1]);
    sections = split < 0 ? [] : path.slice(split);
    if (!named) return null;
  }
  const [section = "", ...rest] = sections;
  if (!named && !(split > 1 && GITLAB_SECTIONS.has(section))) return null;
  if (!path.length) return null;
  const owner = (split < 0 ? path : path.slice(0, split)).join("/").replace(/\.git$/, "");
  const page: Found = { kind: "page", title: path.filter((part) => part !== "-").join("/") };
  if (!owner.includes("/") || (path[0] === "groups" && !section)) return page;
  const [id = ""] = rest;
  const inside = (): Found => {
    if (!section) return { kind: "repository", title: owner };
    if ((section === "issues" || section === "work_items") && isNumber(id))
      return { kind: "issue", ref: `#${id}`, id };
    if (section === "merge_requests" && isNumber(id)) return { kind: "merge", ref: `!${id}`, id };
    if (section === "epics" && isNumber(id)) return { kind: "epic", ref: `&${id}`, id };
    if (section === "pipelines" && isNumber(id)) return { kind: "run", ref: `#${id}`, id };
    if (section === "releases" && id) return { kind: "release", title: id, id };
    if (section === "snippets" && id) return { kind: "snippet", ref: `$${id}` };
    if (section === "wikis" && id) return { kind: "page", title: words(rest.at(-1) ?? id) };
    return codePage(section, rest, url.hash) ?? page;
  };
  return { scope: owner, ...inside() };
}

function linear({ host, path }: Address): Found | null {
  if (host !== "linear.app") return null;
  const [scope = "", section, slug = "", name = ""] = path;
  if (section === "issue" && slug)
    return { kind: "issue", ref: slug.toUpperCase(), title: words(name), scope, id: slug };
  const kinds = {
    project: "project",
    document: "document",
    initiative: "initiative",
    view: "view",
  } as const;
  if (!section || !slug || !Object.hasOwn(kinds, section)) return { kind: "page", scope };
  // 名称后面跟着一段短标识，如 launch-plan-1a2b3c4d5e6f。
  const [, title = "", id = slug] = /^(?:(.*)-)?([0-9a-f]{12})$/.exec(slug) ?? [];
  return { kind: kinds[section as keyof typeof kinds], title: words(title), scope, id };
}

function notion({ host, url, path }: Address): Found | null {
  if (!["notion.so", "notion.com", "notion.site"].some((domain) => under(host, domain)))
    return null;
  // 在数据库里点开一页时，p 才是正在看的那一页。
  const opened = url.searchParams.get("p");
  const [, title = "", id] = /^(?:(.*)-)?([0-9a-f]{32})$/.exec(opened ?? path.at(-1) ?? "") ?? [];
  if (!id) return null;
  const database = !opened && url.searchParams.has("v");
  return { kind: database ? "database" : "page", title: words(title), id };
}

function figma({ host, path }: Address): Found | null {
  if (host !== "figma.com") return null;
  const kinds: Record<string, LinkKind> = {
    design: "design",
    file: "design",
    board: "whiteboard",
    slides: "slides",
    proto: "prototype",
  };
  const kind = kinds[path[0] ?? ""];
  return kind && path[1] ? { kind, title: words(path[2] ?? "") } : null;
}

function google({ host, path }: Address): Found | null {
  if (host === "drive.google.com") {
    if (path.includes("folders")) return { kind: "folder" };
    return path[0] === "file" ? { kind: "file" } : null;
  }
  if (host !== "docs.google.com") return null;
  const kinds: Record<string, LinkKind> = {
    document: "document",
    spreadsheets: "sheet",
    presentation: "slides",
    forms: "form",
  };
  const kind = kinds[path[0] ?? ""];
  return kind ? { kind } : null;
}

function slack({ host, path }: Address): Found | null {
  if (!under(host, "slack.com") || (path[0] !== "archives" && path[0] !== "client")) return null;
  return { kind: path[0] === "archives" && path[2] ? "message" : "channel" };
}

function feishu({ host, path }: Address): Found | null {
  const domains = ["feishu.cn", "feishu.net", "larksuite.com", "larkoffice.com"];
  if (!domains.some((domain) => under(host, domain))) return null;
  if (path[0] === "share" && path[1] === "base") return { kind: "form" };
  const kinds: Record<string, LinkKind> = {
    docx: "document",
    docs: "document",
    doc: "document",
    wiki: "page",
    sheets: "sheet",
    base: "database",
    bitable: "database",
    slides: "slides",
    board: "whiteboard",
    mindnotes: "mindmap",
    minutes: "minutes",
    file: "file",
    drive: "folder",
  };
  const kind = kinds[path[0] ?? ""];
  return kind && path[1] ? { kind } : null;
}

const JIRA_KEY = /^[A-Z][A-Z0-9_]+-\d+$/;

function jira({ host, url, path }: Address): Found | null {
  if (!under(host, "atlassian.net") || path[0] === "wiki") return null;
  const issue =
    url.searchParams.get("selectedIssue") ?? (path[0] === "browse" ? path[1] : "") ?? "";
  if (JIRA_KEY.test(issue)) return { kind: "issue", ref: issue, id: issue };
  const at = path.indexOf("projects");
  const project = path[0] === "browse" ? path[1] : at >= 0 ? path[at + 1] : undefined;
  return /^[A-Z][A-Z0-9_]+$/.test(project ?? "")
    ? { kind: "project", ref: project ?? null, id: project ?? "" }
    : null;
}

function confluence({ host, path }: Address): Found | null {
  if (!under(host, "atlassian.net") || path[0] !== "wiki") return null;
  const at = path.indexOf("pages");
  const id = path[at + 1];
  if (at < 0 || !isNumber(id)) return { kind: "page" };
  return { kind: "document", title: words(path[at + 2] ?? ""), id };
}

const READERS: Record<LinkPlatform, (address: Address) => Found | null> = {
  github,
  gitlab,
  linear,
  notion,
  figma,
  google,
  slack,
  feishu,
  jira,
  confluence,
};

/** 认不出时返回空。 */
export function readLink(href: string): LinkTarget | null {
  const url = URL.parse(href);
  if (!url || !/^https?:$/.test(url.protocol)) return null;
  let path: string[];
  try {
    path = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return null;
  }
  const address = { url, host: url.hostname.replace(/^www\./, ""), path };
  for (const platform of LINK_PLATFORMS) {
    const found = READERS[platform](address);
    if (found) return { ref: null, title: null, scope: "", id: "", ...found, platform };
  }
  return null;
}

/** 粘贴的克隆地址或仓库内任一页面，统一成仓库主页的地址。不像仓库时返回空。 */
export function repositoryUrl(text: string): string | null {
  const [, host, path] = /^(?:ssh:\/\/)?[\w.-]+@([\w.-]+)(?::\d+\/|[:/])(.+)$/.exec(text) ?? [];
  const url = URL.parse(host ? `https://${host}/${path}` : text);
  if (!url || !/^https?:$/.test(url.protocol)) return null;
  const target = readLink(url.href);
  const code = target?.platform === "github" || target?.platform === "gitlab";
  const name = code
    ? target.scope
    : url.pathname.replaceAll(/^\/+|\/+$/g, "").replace(/\.git$/, "");
  return name ? `${url.origin}/${name}` : null;
}

/** 平台提供的 SSH 备用域名，与主域名是同一批仓库。 */
const SSH_HOSTS: Record<string, string> = {
  "ssh.github.com": "github.com",
  "altssh.gitlab.com": "gitlab.com",
};

/**
 * 用来比较两个地址是否指向同一仓库，如 github.com/acme/shop。协议、账号、端口、www、大小写
 * 和 .git 不影响结果，也可以省略协议。只有「组/仓库」没有主机时返回空。
 */
export function repositoryKey(text: string): string | null {
  const address = text.trim().replace(/^git:\/\//, "https://");
  const bare = /^[\w-]+(?:\.[\w-]+)+(?::\d+)?\//.test(address);
  const url = URL.parse(repositoryUrl(bare ? `https://${address}` : address) ?? "");
  if (!url) return null;
  const host = url.hostname.replace(/^www\./, "");
  return `${SSH_HOSTS[host] ?? host}${url.pathname}`.toLowerCase();
}
