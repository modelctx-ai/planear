import {
  Archive,
  Box,
  CircleCheck,
  CircleUser,
  FileText,
  Inbox,
  Layers,
  LayoutTemplate,
  List,
  Maximize2,
  PencilLine,
  SquarePen,
  Users,
  UsersRound,
  Waypoints,
} from "lucide-react";
import type { ReactNode } from "react";
import { navigate } from "wouter/use-browser-location";
import { createGraph } from "../graph/define.tsx";
import { createIssue } from "../issue/create.tsx";
import { openTemplateMenu } from "../issue/template.tsx";
import { tr } from "../lib/i18n.ts";
import { createDocument } from "../pages/documents.tsx";
import { createProject } from "../project/create.tsx";

export interface Command {
  name: string;
  icon: ReactNode;
  keys?: string[];
  run: (project: string | undefined) => unknown;
}
const go = (href: string) => () => navigate(href);

/** 新建与前往，命令菜单、快捷键和快捷键面板共用。 */
export const CREATE: Command[] = [
  {
    name: tr("新建任务", "New issue"),
    icon: <SquarePen />,
    keys: ["c"],
    run: (project) => createIssue({ project }),
  },
  {
    name: tr("全屏新建任务", "New issue in full screen"),
    icon: <Maximize2 />,
    keys: ["v"],
    run: (project) => createIssue({ project }, true),
  },
  {
    name: tr("从模板新建任务", "New issue from template"),
    icon: <LayoutTemplate />,
    keys: ["alt+c"],
    run: (project) => openTemplateMenu(project),
  },
  {
    name: tr("新建项目", "New project"),
    icon: <Box />,
    keys: ["n p"],
    run: () => createProject(),
  },
  {
    name: tr("新建文档", "New document"),
    icon: <FileText />,
    keys: ["n d"],
    run: (project) => createDocument(project),
  },
  {
    name: tr("新建图谱", "New graph"),
    icon: <Waypoints />,
    keys: ["n g"],
    run: () => createGraph(),
  },
];
/** 在团队页内，任务的三个页签指该团队。 */
const goIssues = (tab: string) => () => {
  const team = /^\/team\/[^/]+/.exec(location.pathname)?.[0];
  navigate(`${team ?? "/issues"}${tab}`);
};
export const PLACES: Command[] = [
  { name: tr("等我处理", "Needs attention"), icon: <CircleCheck />, keys: ["g h"], run: go("/") },
  { name: tr("收件箱", "Inbox"), icon: <Inbox />, keys: ["g i"], run: go("/inbox") },
  {
    name: tr("我的任务", "My issues"),
    icon: <CircleUser />,
    keys: ["g m"],
    run: go("/my/assigned"),
  },
  {
    name: tr("活跃的任务", "Active issues"),
    icon: <List />,
    keys: ["g a"],
    run: goIssues("/active"),
  },
  {
    name: tr("待整理的任务", "Backlog"),
    icon: <List />,
    keys: ["g b"],
    run: goIssues("/backlog"),
  },
  { name: tr("所有任务", "All issues"), icon: <List />, keys: ["g e"], run: goIssues("") },
  { name: tr("项目", "Projects"), icon: <Box />, keys: ["g p"], run: go("/projects") },
  { name: tr("视图", "Views"), icon: <Layers />, keys: ["g v"], run: go("/views") },
  { name: tr("文档", "Documents"), icon: <FileText />, keys: ["g d"], run: go("/documents") },
  { name: tr("图谱", "Graphs"), icon: <Waypoints />, keys: ["g g"], run: go("/graphs") },
  { name: tr("归档", "Archive"), icon: <Archive />, keys: ["g x"], run: go("/archive") },
  { name: tr("草稿", "Drafts"), icon: <PencilLine />, run: go("/drafts") },
  { name: tr("成员", "Members"), icon: <Users />, run: go("/members") },
  { name: tr("团队", "Teams"), icon: <UsersRound />, run: go("/teams") },
];

export const commandKeys = (project: string | undefined) =>
  Object.fromEntries(
    [...CREATE, ...PLACES].flatMap(({ keys = [], run }) =>
      keys.map((key) => [key, () => void run(project)] as const),
    ),
  );
