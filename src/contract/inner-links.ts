import type { Nodes } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";

/** ID 前缀与所在页面。附件没有页面，地址由服务端直接提供。 */
const PAGES: Record<string, string> = {
  iss: "issues",
  prj: "project",
  doc: "document",
  viw: "view",
  gph: "graph",
  nod: "node",
  fil: "files",
};

/**
 * 没写成链接的站内地址：MCP 的资源地址、对象 ID 和页面路径，如 issue://WEB-42、project://WEB、
 * document://doc_…、fil_…、/node/nod_…。后面还有路径或参数的不算，以免只认出一半。
 */
export const INNER = new RegExp(
  `(?<![\\w./-])(?:issue://([A-Za-z][A-Za-z0-9]{0,9})-(\\d{1,9})|project://([A-Za-z][A-Za-z0-9]{0,9})|(?:[a-z]+://|/[a-z]+/)?((${Object.keys(PAGES).join("|")})_[0-9a-f]{32}))(?![\\w-]|[/#]\\S|\\?\\w)`,
  "g",
);

const WHOLE = new RegExp(`^${INNER.source}$`);

interface Inner {
  path: string;
  /** 地址里写的是项目短码时给出。项目是否存在由调用方核对。 */
  project?: string;
}
const innerOf = (match: RegExpMatchArray): Inner => {
  const [, issueKey, number, projectKey, id = "", prefix = ""] = match;
  const project = (issueKey ?? projectKey)?.toUpperCase();
  if (!project) return { path: `/${PAGES[prefix]}/${id}` };
  return { path: number ? `/issues/${project}-${number}` : `/project/${project}`, project };
};

/** 整段文字就是一个站内地址时，返回它的页面路径。 */
export function readInner(text: string): Inner | null {
  const match = WHOLE.exec(text.trim());
  return match && innerOf(match);
}

/** 正文中没写成链接的站内地址，换成页面路径。代码和链接里的不算。 */
export function innerPathsIn(markdown: string): string[] {
  const visit = (node: Nodes): string[] => {
    if (node.type === "text") return [...node.value.matchAll(INNER)].map((m) => innerOf(m).path);
    if (node.type === "link" || !("children" in node)) return [];
    return node.children.flatMap(visit);
  };
  return visit(fromMarkdown(markdown));
}
