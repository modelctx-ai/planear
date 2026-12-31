import { FileText, MessageSquare, Newspaper } from "lucide-react";
import { navigate } from "wouter/use-browser-location";
import type { SearchHit } from "../../../src/contract/index.ts";
import { MarkdownLine } from "../common/markdown.tsx";
import { read } from "../lib/api.ts";
import { PhaseIcon } from "../ui/icons.tsx";
import type { MenuItem } from "../ui/overlay.tsx";

const pathOf = (hit: SearchHit) => {
  const project = `/project/${hit.projectKey}`;
  switch (hit.kind) {
    case "issue":
      return `/issue/${hit.issue?.identifier}`;
    case "comment":
      return `/issue/${hit.issue?.identifier}#${hit.id}`;
    case "document":
      return `/document/${hit.id}`;
    case "discussion":
      return `${project}/discussions/${hit.id}`;
    case "discussion_comment":
      return `${project}/discussions/${hit.discussionId}#${hit.id}`;
    case "project_update":
      return `${project}#${hit.id}`;
    case "project":
      return project;
  }
};
const iconOf = (hit: SearchHit) => {
  if (hit.kind === "issue" && hit.issue) return <PhaseIcon phase={hit.issue.phase} />;
  if (hit.kind === "document") return <FileText className="muted" />;
  if (hit.kind === "project") return <span className="project-key">{hit.projectKey}</span>;
  if (hit.kind === "project_update") return <Newspaper className="muted" />;
  return <MessageSquare className="muted" />;
};

/** 命令面板中的全局搜索：任务、评论、文档、讨论、项目与动态。 */
export async function searchAll(query: string): Promise<MenuItem[]> {
  const hits = await read("search", { query: query.slice(0, 200), limit: 30 });
  return hits.flatMap((hit) => {
    const name = hit.issue ? `${hit.issue.identifier} ${hit.issue.title}` : hit.title;
    // 命中在标题里时不再重复。
    const detail = hit.excerpt && !name.includes(hit.excerpt) ? hit.excerpt : "";
    // 按名称找到的项目，命令面板已在前面列出。
    if (hit.kind === "project" && !detail) return [];
    return {
      key: `${hit.kind} ${hit.id}`,
      label: name,
      icon: iconOf(hit),
      ...(detail && { detail: <MarkdownLine text={detail} /> }),
      run: () => navigate(pathOf(hit)),
    };
  });
}
