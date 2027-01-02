import {
  Archive,
  Box,
  CircleCheck,
  CircleUser,
  FileText,
  Inbox,
  Layers,
  List,
  MessageSquare,
  PencilLine,
  RefreshCw,
  Search,
  Settings,
  Users,
  UsersRound,
  Waypoints,
} from "lucide-react";
import type { ReactNode } from "react";
import type { Issue } from "../../../src/contract/index.ts";
import { ApiError, listedIssue, useIssues, useRead } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { issueAt } from "../lib/paths.ts";
import type { Tab } from "../lib/tabs.ts";
import { Avatar } from "../ui/bits.tsx";
import { PhaseIcon } from "../ui/icons.tsx";
import { ObjectIcon } from "../ui/object-icon.tsx";

export interface TabName {
  name: string;
  icon: ReactNode;
}

const pageOf = (path: string) => path.replace(/[?#].*/, "");

/** 各标签页打开的任务，合成一次查询，状态随之更新。其中有不存在的编号时整个查询被拒绝，改为各读各的。 */
export function useTabIssues(tabs: readonly Tab[]) {
  const values = [...new Set(tabs.flatMap(({ path }) => issueAt(pageOf(path)) ?? []))].sort();
  const { items, error } = useIssues({ field: "issue", op: "in", values }, [], values.length > 0);
  const issueOf = (path: string) => {
    const id = issueAt(pageOf(path));
    if (!id) return;
    return items.find(({ identifier }) => identifier === id) ?? listedIssue(id);
  };
  return { issueOf, apart: error instanceof ApiError };
}

/** 固定的页面，按地址的第一段。 */
const PLACES: Record<string, TabName> = {
  "": { name: tr("等我处理", "Needs attention"), icon: <CircleCheck /> },
  inbox: { name: tr("收件箱", "Inbox"), icon: <Inbox /> },
  my: { name: tr("我的任务", "My issues"), icon: <CircleUser /> },
  issues: { name: tr("所有任务", "All issues"), icon: <List /> },
  search: { name: tr("搜索", "Search"), icon: <Search /> },
  drafts: { name: tr("草稿", "Drafts"), icon: <PencilLine /> },
  projects: { name: tr("项目", "Projects"), icon: <Box /> },
  views: { name: tr("视图", "Views"), icon: <Layers /> },
  documents: { name: tr("文档", "Documents"), icon: <FileText /> },
  graphs: { name: tr("图谱", "Graphs"), icon: <Waypoints /> },
  members: { name: tr("成员", "Members"), icon: <Users /> },
  teams: { name: tr("团队", "Teams"), icon: <UsersRound /> },
  archive: { name: tr("归档", "Archive"), icon: <Archive /> },
  settings: { name: tr("设置", "Settings"), icon: <Settings /> },
};

/** 标签页的图标与名称。还没读到时先显示编号或类型。 */
export function useTabName(path: string, listed: Issue | undefined, apart: boolean): TabName {
  const page = pageOf(path);
  const [, kind = "", key = "", sub = "", id = ""] = page.split("/").map(decodeURIComponent);
  const viewId = kind === "view" ? key : sub === "view" ? id : "";
  const { data: projects } = useRead("project.list", {}, kind === "project");
  const { data: teams } = useRead("team.list", {}, kind === "team");
  const { data: views } = useRead("view.list", {}, viewId !== "");
  const inProjectView = kind === "projects" && key !== "";
  const { data: projectViews } = useRead("project_view.list", {}, inProjectView);
  const { data: members } = useRead("member.list", {}, kind === "member");
  const { data: document } = useRead("document.get", { document: key }, kind === "document");
  const { data: graph } = useRead("graph.get", { graph: key }, kind === "graph");
  const { data: node } = useRead("graph.node", { node: key }, kind === "node");
  const discussing = sub === "discussions" && id !== "";
  const { data: talk } = useRead("discussion.get", { discussion: id, limit: 1 }, discussing);

  const issueId = issueAt(page);
  const { data: own } = useRead("issue.get", { issue: issueId ?? "" }, apart && issueId !== null);
  const issue = own ?? listed;
  if (issueId)
    return {
      name: issue ? `${issue.identifier} ${issue.title}` : issueId,
      icon: issue ? <PhaseIcon phase={issue.phase} /> : <List />,
    };
  if (viewId) {
    const view = views?.find((v) => v.id === viewId);
    return {
      name: view?.name ?? tr("视图", "View"),
      icon: <ObjectIcon kind="view" of={view} />,
    };
  }
  if (inProjectView) {
    const view = projectViews?.find((v) => v.id === key);
    return {
      name: view?.name ?? tr("视图", "View"),
      icon: <ObjectIcon kind="view" of={view} />,
    };
  }
  if (discussing)
    return {
      name: talk?.discussion.title ?? tr("讨论", "Discussion"),
      icon: <MessageSquare />,
    };
  switch (kind) {
    case "project": {
      const project = projects?.find((p) => p.key === key);
      return {
        name: project?.name ?? key,
        icon: <ObjectIcon kind="project" of={project} />,
      };
    }
    case "team": {
      const team = teams?.find((t) => t.key === key);
      const name = team?.name ?? key;
      return sub === "cycle"
        ? { name: `${name} ${tr(`周期 ${id}`, `Cycle ${id}`)}`, icon: <RefreshCw /> }
        : { name, icon: <ObjectIcon kind="team" of={team} /> };
    }
    case "member": {
      const member = members?.find((m) => m.handle === key);
      return {
        name: member?.name ?? key,
        icon: member ? <Avatar member={member} /> : <Users />,
      };
    }
    case "document":
      return { name: document?.title ?? tr("文档", "Document"), icon: <FileText /> };
    case "graph":
      return { name: graph?.name ?? tr("图谱", "Graph"), icon: <Waypoints /> };
    case "node":
      return { name: node?.name ?? tr("节点", "Node"), icon: <Waypoints /> };
  }
  return PLACES[kind] ?? { name: page, icon: <FileText /> };
}
