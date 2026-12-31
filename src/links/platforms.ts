import type { LinkTarget } from "../contract/link-target.ts";
import type { Lookup } from "./lookup.ts";
import { feishuPage, githubPage, googlePage, notionPage } from "./pages.ts";

export interface LinkSettings {
  githubToken?: string | undefined;
  /** 自建 GitLab 的地址。令牌只发往这里。 */
  gitlabUrl?: string | undefined;
  gitlabToken?: string | undefined;
  linearToken?: string | undefined;
  notionToken?: string | undefined;
}

/** 按顺序试，查到为止。 */
type Finder = (target: LinkTarget, url: URL) => Lookup[];
type Single = (target: LinkTarget, url: URL) => Lookup | null;

/** 按路径取值，中途没有就返回空。 */
const at =
  (...path: (string | number)[]) =>
  (data: unknown): unknown =>
    path.reduce<unknown>((value, key) => (value as Record<string, unknown> | null)?.[key], data);

const segments = (scope: string) => scope.split("/").map(encodeURIComponent).join("/");

function github({ githubToken: token }: LinkSettings): Single {
  const headers = {
    accept: "application/vnd.github+json",
    "user-agent": "signal",
    ...(token && { authorization: `Bearer ${token}` }),
  };
  const get = (path: string, title: Lookup["title"]): Lookup => ({
    url: `https://api.github.com/${path}`,
    headers,
    title,
  });
  return ({ kind, scope, id }) => {
    const repository = `repos/${segments(scope)}`;
    const key = encodeURIComponent(id);
    switch (kind) {
      case "issue":
      case "pull":
        return get(`${repository}/issues/${key}`, at("title"));
      case "milestone":
        return get(`${repository}/milestones/${key}`, at("title"));
      case "commit":
        return get(`${repository}/commits/${key}`, at("commit", "message"));
      case "release":
        return get(`${repository}/releases/tags/${key}`, at("name"));
      case "run":
        return get(`${repository}/actions/runs/${key}`, at("display_title"));
      case "project":
        return get(`${segments(scope)}/projectsV2/${key}`, at("title"));
      case "discussion": {
        // 只有 GraphQL 能读讨论，而它必须带令牌。
        if (!token) return null;
        const [owner, name] = scope.split("/");
        return {
          url: "https://api.github.com/graphql",
          headers,
          body: {
            query:
              "query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){discussion(number:$number){title}}}",
            variables: { owner, name, number: Number(id) },
          },
          title: at("data", "repository", "discussion", "title"),
        };
      }
      default:
        return null;
    }
  };
}

const GITLAB = "https://gitlab.com";

function gitlab({ gitlabUrl = GITLAB, gitlabToken }: LinkSettings): Single {
  const own = new URL(gitlabUrl).origin;
  return ({ kind, scope, id }, { origin }) => {
    if (origin !== own && origin !== GITLAB) return null;
    const token = origin === own ? gitlabToken : undefined;
    const get = (path: string, title: Lookup["title"]): Lookup => ({
      url: `${origin}/api/v4/${path}`,
      headers: token ? { "private-token": token } : {},
      title,
    });
    const group = scope.startsWith("groups/") ? scope.slice("groups/".length) : null;
    const owner = group
      ? `groups/${encodeURIComponent(group)}`
      : `projects/${encodeURIComponent(scope)}`;
    const key = encodeURIComponent(id);
    switch (kind) {
      case "issue":
        return group ? null : get(`${owner}/issues/${key}`, at("title"));
      case "merge":
        return get(`${owner}/merge_requests/${key}`, at("title"));
      case "epic":
        return get(`${owner}/epics/${key}`, at("title"));
      case "milestone":
        return get(`${owner}/milestones?iids[]=${key}`, at(0, "title"));
      case "commit":
        return get(`${owner}/repository/commits/${key}`, at("title"));
      case "release":
        return get(`${owner}/releases/${key}`, at("name"));
      default:
        return null;
    }
  };
}

function linear({ linearToken }: LinkSettings): Single {
  const fields: Partial<Record<LinkTarget["kind"], [name: string, field: string]>> = {
    issue: ["issue", "title"],
    document: ["document", "title"],
    project: ["project", "name"],
    initiative: ["initiative", "name"],
    view: ["customView", "name"],
  };
  return ({ kind, id }) => {
    const [name, field] = fields[kind] ?? [];
    if (!linearToken || !name || !field) return null;
    return {
      url: "https://api.linear.app/graphql",
      headers: { authorization: linearToken },
      body: { query: `query($id:String!){${name}(id:$id){${field}}}`, variables: { id } },
      title: at("data", name, field),
    };
  };
}

function notion({ notionToken }: LinkSettings): Single {
  const plain = (parts: unknown) =>
    Array.isArray(parts) ? parts.map((part) => part?.plain_text ?? "").join("") : null;
  return ({ kind, id }) => {
    if (!notionToken) return null;
    const database = kind === "database";
    return {
      url: `https://api.notion.com/v1/${database ? "databases" : "pages"}/${id}`,
      headers: { authorization: `Bearer ${notionToken}`, "notion-version": "2022-06-28" },
      title: (data) => {
        if (database) return plain(at("title")(data));
        // 标题那一栏的名字由用户取，按类型找。
        const properties = Object.values((at("properties")(data) ?? {}) as object);
        return plain(properties.find((property) => property?.type === "title")?.title);
      },
    };
  };
}

/** 允许匿名访问的站点不用令牌。 */
const jira: Single = ({ kind, id }, { hostname }) => {
  const path = kind === "issue" ? `issue/${id}?fields=summary` : `project/${id}`;
  return {
    url: `https://${hostname}/rest/api/3/${path}`,
    headers: {},
    title: kind === "issue" ? at("fields", "summary") : at("name"),
  };
};
const confluence: Single = ({ id }, { hostname }) =>
  id
    ? { url: `https://${hostname}/wiki/api/v2/pages/${id}`, headers: {}, title: at("title") }
    : null;

/** 能查标题的平台。没有列出的只显示网址中读得出的内容。 */
export function createFinder(settings: LinkSettings): Finder {
  const api = {
    github: github(settings),
    gitlab: gitlab(settings),
    linear: linear(settings),
    notion: notion(settings),
    jira,
    confluence,
  } satisfies Partial<Record<LinkTarget["platform"], Single>>;
  const pages: Partial<Record<LinkTarget["platform"], (target: LinkTarget, url: URL) => Lookup[]>> =
    {
      github: githubPage,
      notion: (target, url) => [notionPage(target, url)],
      google: (target, url) => [googlePage(target, url)],
      feishu: (target, url) => [feishuPage(target, url)],
    };
  return (target, url) => {
    const { platform } = target;
    const first = platform in api ? api[platform as keyof typeof api](target, url) : null;
    return [...(first ? [first] : []), ...(pages[platform]?.(target, url) ?? [])];
  };
}
