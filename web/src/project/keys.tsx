import { CalendarCheck, Link2, Star, StarOff, Tag } from "lucide-react";
import { type ReactNode, useState } from "react";
import { navigate } from "wouter/use-browser-location";
import type { Project } from "../../../src/contract/index.ts";
import { dateMenu } from "../common/dates.tsx";
import { setFavorite } from "../common/favorites.tsx";
import { read } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { Avatar } from "../ui/bits.tsx";
import { PriorityIcon, StateIcon } from "../ui/icons.tsx";
import { keyText, useKeys } from "../ui/keys.ts";
import {
  type Anchor,
  attempt,
  copy,
  type Menu,
  type MenuItem,
  openMenu,
  showMenu,
} from "../ui/overlay.tsx";
import { fieldMenu, PROJECT_FIELDS, projectLabelMenu, updateProject } from "./fields.tsx";

/** 项目属性的快捷键，与任务的相同。 */
const MENUS: {
  key: string;
  name: string;
  icon: (project: Project) => ReactNode;
  menu: (project: Project) => Menu | Promise<Menu>;
}[] = [
  {
    key: "s",
    name: PROJECT_FIELDS.state,
    icon: (p) => <StateIcon state={p.state} />,
    menu: (p) => fieldMenu(p, "state"),
  },
  {
    key: "p",
    name: PROJECT_FIELDS.priority,
    icon: (p) => <PriorityIcon priority={p.priority} />,
    menu: (p) => fieldMenu(p, "priority"),
  },
  {
    key: "a",
    name: PROJECT_FIELDS.lead,
    icon: (p) => <Avatar member={p.lead} />,
    menu: (p) => fieldMenu(p, "lead"),
  },
  { key: "l", name: tr("标签", "Labels"), icon: () => <Tag />, menu: projectLabelMenu },
  {
    key: "shift+d",
    name: tr("目标日期", "Target date"),
    icon: () => <CalendarCheck />,
    menu: (project) =>
      dateMenu(
        tr("目标日期", "Target date"),
        project.targetDate,
        (targetDate) => void updateProject(project, { targetDate }),
      ),
  },
];
const pathOf = (project: Project) => `/project/${project.key}`;

export const openProjectMenu = (project: Project, anchor: Anchor) =>
  attempt(async () => {
    const favorites = await read("favorite.list", {});
    const kept = favorites.some(({ id }) => id === project.id);
    const items: MenuItem[] = [
      ...MENUS.map(({ key, name, icon, menu }) => ({
        key,
        icon: icon(project),
        label: name,
        hint: keyText(key),
        shortcut: key,
        section: 1,
        menu: () => menu(project),
      })),
      {
        key: "copy",
        label: tr("复制链接", "Copy link"),
        icon: <Link2 />,
        section: 2,
        run: () => void copy(`${location.origin}${pathOf(project)}`),
      },
      {
        key: "favorite",
        label: kept ? tr("取消收藏", "Remove from favorites") : tr("收藏", "Add to favorites"),
        icon: kept ? <StarOff /> : <Star />,
        section: 2,
        run: () => void attempt(() => setFavorite({ kind: "project", id: project.id }, !kept)),
      },
    ];
    openMenu({ anchor, placeholder: project.name, plain: true, items });
  });

const rowOf = (project: Project) => document.querySelector(`[data-project="${project.key}"]`);

/** 项目列表的当前行与快捷键。 */
export function useProjectKeys(order: Project[]) {
  const [id, setId] = useState<string | null>(null);
  const active = order.find((project) => project.id === id);
  const step = (by: number) => {
    const at = active ? order.indexOf(active) + by : 0;
    const next = order[Math.max(0, Math.min(order.length - 1, at))];
    if (!next) return;
    setId(next.id);
    rowOf(next)?.scrollIntoView({ block: "nearest" });
  };
  useKeys({
    j: () => step(1),
    ArrowDown: () => step(1),
    k: () => step(-1),
    ArrowUp: () => step(-1),
    ...(active && {
      Enter: () => navigate(pathOf(active)),
      ...Object.fromEntries(
        MENUS.map(({ key, menu }) => [key, () => void showMenu(menu(active), rowOf(active))]),
      ),
    }),
  });
  return { active: active?.id, activate: setId };
}
