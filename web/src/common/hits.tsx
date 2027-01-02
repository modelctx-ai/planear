import {
  Box,
  CircleHelp,
  FileText,
  MessageSquare,
  Newspaper,
  PackageCheck,
  Waypoints,
} from "lucide-react";
import { navigate } from "wouter/use-browser-location";
import type { SearchHit } from "../../../src/contract/index.ts";
import { read } from "../lib/api.ts";
import { issuesNumbered } from "../lib/find-issues.ts";
import { tr } from "../lib/i18n.ts";
import { PhaseIcon } from "../ui/icons.tsx";
import type { MenuItem } from "../ui/overlay.tsx";
import { MarkdownLine } from "./markdown.tsx";

export const pathOf = (hit: SearchHit) => {
  const project = `/project/${hit.projectKey}`;
  switch (hit.kind) {
    case "issue":
    case "question":
    case "delivery":
      return `/issues/${hit.issue?.identifier}`;
    case "comment":
      return `/issues/${hit.issue?.identifier}#${hit.id}`;
    case "document":
      return `/document/${hit.id}`;
    case "graph_node":
      return `/node/${hit.id}`;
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
export const iconOf = (hit: SearchHit) => {
  if (hit.kind === "issue" && hit.issue) return <PhaseIcon phase={hit.issue.phase} />;
  if (hit.kind === "question") return <CircleHelp className="muted" />;
  if (hit.kind === "delivery") return <PackageCheck className="muted" />;
  if (hit.kind === "document") return <FileText className="muted" />;
  if (hit.kind === "graph_node") return <Waypoints className="muted" />;
  if (hit.kind === "project") return <Box className="muted" />;
  if (hit.kind === "project_update") return <Newspaper className="muted" />;
  return <MessageSquare className="muted" />;
};

/** 摘录是压成一行的 Markdown 原文，去掉其中的记号，只留文字。 */
const plain = (text: string) =>
  text
    .replace(/```\w*/g, " ")
    .replace(/(^|\s)\|?(\s*:?-{3,}:?\s*\|)+/g, " ")
    .replace(/(^|\s)(#{1,6}|>|\||[-*+] \[[ x]\])(?=\s|$)/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)\s]*\)/g, "$1")
    .replace(/\*\*|`/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** 标题里已有的不再重复显示命中的句子。 */
export const nameOf = (hit: SearchHit) =>
  hit.issue ? `${hit.issue.identifier} ${hit.issue.title}` : hit.title;
export const excerptOf = (hit: SearchHit) => {
  const excerpt = plain(hit.excerpt);
  if (hit.answer?.text) return `${excerpt} → ${hit.answer.text}`;
  return excerpt && !nameOf(hit).includes(excerpt) ? excerpt : "";
};

export const HIT_GROUPS = {
  issues: { name: tr("任务", "Issues"), kinds: ["issue"] },
  conclusions: {
    name: tr("提问与交付", "Questions and deliveries"),
    kinds: ["question", "delivery"],
  },
  projects: { name: tr("项目", "Projects"), kinds: ["project", "project_update"] },
  documents: { name: tr("文档", "Documents"), kinds: ["document"] },
  graphs: { name: tr("图谱", "Graphs"), kinds: ["graph_node"] },
  comments: {
    name: tr("讨论与评论", "Discussions and comments"),
    kinds: ["discussion", "discussion_comment", "comment"],
  },
} as const satisfies Record<string, { name: string; kinds: SearchHit["kind"][] }>;

/** 命令菜单中的全局搜索，每类最多 5 条。 */
export async function searchAll(query: string): Promise<MenuItem[]> {
  const [hits, numbered] = await Promise.all([
    read("search", { query: query.slice(0, 200), limit: 100 }),
    issuesNumbered(query),
  ]);
  const known = new Set(numbered.map(({ id }) => id));
  const first = numbered.slice(0, 5).map((issue) => ({
    key: `issue ${issue.id}`,
    label: `${issue.identifier} ${issue.title}`,
    icon: <PhaseIcon phase={issue.phase} />,
    section: HIT_GROUPS.issues.name,
    href: `/issues/${issue.identifier}`,
    run: () => navigate(`/issues/${issue.identifier}`),
  }));
  const others = Object.values(HIT_GROUPS).flatMap(({ name, kinds }) =>
    hits
      .filter((hit) => (kinds as readonly string[]).includes(hit.kind))
      .filter((hit) => hit.kind !== "issue" || !known.has(hit.id))
      // 按名称找到的项目，命令菜单已在前面列出。
      .filter((hit) => hit.kind !== "project" || excerptOf(hit))
      .slice(0, 5)
      .map((hit) => ({
        key: `${hit.kind} ${hit.id}`,
        label: nameOf(hit),
        icon: iconOf(hit),
        section: name,
        ...(excerptOf(hit) && { detail: <MarkdownLine text={excerptOf(hit)} /> }),
        href: pathOf(hit),
        run: () => navigate(pathOf(hit)),
      })),
  );
  return [...first, ...others];
}
