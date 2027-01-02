import { CalendarCheck, Link2, SquareCheck, Star, StarOff, Tag } from "lucide-react";
import { type MouseEvent, type ReactNode, useState } from "react";
import { navigate } from "wouter/use-browser-location";
import type { Project } from "../../../src/contract/index.ts";
import { dateMenu } from "../common/dates.tsx";
import { setFavorite } from "../common/favorites.tsx";
import { read } from "../lib/api.ts";
import { plural, tr } from "../lib/i18n.ts";
import { openTab } from "../lib/tabs.ts";
import { Avatar } from "../ui/bits.tsx";
import { isTouch } from "../ui/hold.ts";
import { PriorityIcon, StateIcon } from "../ui/icons.tsx";
import { keyText, pointAt, useKeys } from "../ui/keys.ts";
import {
  type Anchor,
  attempt,
  copy,
  type Menu,
  type MenuItem,
  openMenu,
  pointOf,
  showMenu,
} from "../ui/overlay.tsx";
import { findShown } from "../ui/screen.ts";
import { Pick, SelectionBar, usePicked } from "../ui/selection.tsx";
import { openInTab } from "../ui/tab-menu.tsx";
import {
  changeProjects,
  common,
  fieldMenu,
  PROJECT_FIELDS,
  projectLabelMenu,
  type Targets,
} from "./fields.tsx";

/** 项目属性的快捷键，与任务的相同。 */
const MENUS: {
  key: string;
  name: string;
  icon: ReactNode | ((project: Project) => ReactNode);
  menu: (projects: Targets) => Menu | Promise<Menu>;
  /** 放在多选的操作条上。 */
  bar?: true;
}[] = [
  {
    key: "s",
    name: PROJECT_FIELDS.state,
    icon: (p) => <StateIcon state={p.state} />,
    menu: (p) => fieldMenu(p, "state"),
    bar: true,
  },
  {
    key: "p",
    name: PROJECT_FIELDS.priority,
    icon: (p) => <PriorityIcon priority={p.priority} />,
    menu: (p) => fieldMenu(p, "priority"),
    bar: true,
  },
  {
    key: "a",
    name: PROJECT_FIELDS.lead,
    icon: (p) => <Avatar member={p.lead} />,
    menu: (p) => fieldMenu(p, "lead"),
    bar: true,
  },
  { key: "l", name: tr("标签", "Labels"), icon: <Tag />, menu: projectLabelMenu, bar: true },
  {
    key: "shift+d",
    name: tr("目标日期", "Target date"),
    icon: <CalendarCheck />,
    menu: (projects) =>
      dateMenu(
        tr("目标日期", "Target date"),
        common(projects, (project) => project.targetDate),
        (targetDate) => void changeProjects(projects, { targetDate }),
      ),
  },
];
const pathOf = (project: Project) => `/project/${project.key}`;

type Property = (typeof MENUS)[number];
const iconOf = ({ icon }: Property, [first]: Project[]) =>
  typeof icon === "function" ? first && icon(first) : icon;

/** first 为排在最前的条目。只能对一个做的，在多选时不出现。 */
export const openProjectMenu = (projects: Project[], anchor: Anchor, first: MenuItem[] = []) =>
  attempt(async () => {
    const [only, ...others] = projects;
    if (!only) return;
    const favorites = await read("favorite.list", {});
    const kept = favorites.some(({ id }) => id === only.id);
    const items: MenuItem[] = [
      ...first,
      ...(others.length ? [] : openInTab(pathOf(only), 0)),
      ...MENUS.map((property) => ({
        key: property.key,
        icon: iconOf(property, projects),
        label: property.name,
        hint: keyText(property.key),
        shortcut: property.key,
        section: 1,
        menu: () => property.menu(projects),
      })),
      {
        key: "copy",
        label: tr("复制链接", "Copy link"),
        icon: <Link2 />,
        section: 2,
        run: () => void copy(projects.map((p) => location.origin + pathOf(p)).join("\n")),
      },
      ...(others.length
        ? []
        : [
            {
              key: "favorite",
              label: kept
                ? tr("取消收藏", "Remove from favorites")
                : tr("收藏", "Add to favorites"),
              icon: kept ? <StarOff /> : <Star />,
              section: 2,
              run: () => void attempt(() => setFavorite({ kind: "project", id: only.id }, !kept)),
            },
          ]),
    ];
    openMenu({
      anchor,
      placeholder: others.length
        ? tr(
            `对 ${projects.length} 个项目操作`,
            `Actions for ${plural(projects.length, "project")}`,
          )
        : only.name,
      plain: true,
      items,
    });
  });

const rowOf = (project: Project) => findShown(`[data-project="${project.key}"]`);

/** 项目列表的当前行、多选与快捷键，与任务列表相同。 */
export function useProjectKeys(order: Project[]) {
  const [id, setId] = useState<string | null>(null);
  const { picked, chosen, pick, pickAll, add, clear } = usePicked(order);
  const active = order.find((project) => project.id === id);
  const step = (by: number) => {
    const at = active ? order.indexOf(active) + by : 0;
    const next = order[Math.max(0, Math.min(order.length - 1, at))];
    if (!next) return;
    setId(next.id);
    rowOf(next)?.scrollIntoView({ block: "nearest" });
    return next;
  };
  const extend = (by: number) => {
    const next = step(by);
    add(active, next);
  };
  const targets = chosen.length ? chosen : active ? [active] : [];
  const at = active ?? chosen[0];
  useKeys({
    j: () => void step(1),
    ArrowDown: () => void step(1),
    k: () => void step(-1),
    ArrowUp: () => void step(-1),
    "shift+j": () => extend(1),
    "shift+ArrowDown": () => extend(1),
    "shift+k": () => extend(-1),
    "shift+ArrowUp": () => extend(-1),
    "mod+a": pickAll,
    Escape: clear,
    ...(active && {
      x: () => pick(active, false),
      Enter: () => navigate(pathOf(active)),
      "mod+Enter": () => openTab(pathOf(active), true),
    }),
    ...(at &&
      Object.fromEntries(
        MENUS.map(({ key, menu }) => [key, () => void showMenu(menu(targets), rowOf(at))]),
      )),
  });

  const touch = isTouch();
  /** 右键打开菜单，对已选中的一个操作时作用于全部已选；⇧ 点击选到这一个。 */
  const rowProps = (project: Project) => ({
    "data-project": project.key,
    className: [
      "pickable",
      project.id === active?.id && "active",
      picked.has(project.id) && "picked",
    ]
      .filter(Boolean)
      .join(" "),
    onPointerMove: () => pointAt(project.id !== active?.id, () => setId(project.id)),
    onContextMenu: (event: MouseEvent) => {
      if (event.shiftKey) return;
      event.preventDefault();
      setId(project.id);
      if (picked.has(project.id)) return void openProjectMenu(chosen, pointOf(event));
      const select: MenuItem = {
        key: "select",
        label: tr("选择", "Select"),
        icon: <SquareCheck />,
        section: 0,
        run: () => pick(project, false),
      };
      void openProjectMenu([project], pointOf(event), touch ? [select] : []);
    },
    onClickCapture: (event: MouseEvent) => {
      if (!event.shiftKey && !(touch && picked.size)) return;
      event.preventDefault();
      event.stopPropagation();
      pick(project, event.shiftKey);
    },
  });
  const box = (project: Project) => (
    <Pick
      name={project.name}
      picked={picked.has(project.id)}
      onPick={(range) => pick(project, range)}
    />
  );
  const bar = chosen.length > 0 && (
    <SelectionBar
      count={tr(`已选 ${chosen.length} 个`, `${plural(chosen.length, "project")} selected`)}
      actions={MENUS.filter((property) => property.bar).map((property) => ({
        key: property.key,
        name: property.name,
        icon: iconOf(property, chosen),
        run: (anchor) => showMenu(property.menu(chosen), anchor),
      }))}
      more={(anchor) => openProjectMenu(chosen, anchor)}
      clear={clear}
    />
  );
  return { rowProps, box, bar };
}
