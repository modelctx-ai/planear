import { Box, FileText, Keyboard, Layers, List, Search, Waypoints } from "lucide-react";
import type { ReactNode } from "react";
import { navigate } from "wouter/use-browser-location";
import type { Me } from "../../../src/contract/index.ts";
import { searchAll } from "../common/hits.tsx";
import { currentCommands } from "../issue/menu.tsx";
import { read, readCached } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { type Recent, recents } from "../lib/recent.ts";
import { PhaseIcon } from "../ui/icons.tsx";
import { keyText } from "../ui/keys.ts";
import { ObjectIcon } from "../ui/object-icon.tsx";
import { attempt, type Menu, type MenuItem, openMenu } from "../ui/overlay.tsx";
import { type Command, CREATE, PLACES } from "./commands.tsx";
import { toggleShortcuts } from "./shortcuts.tsx";
import { account, administration } from "./sidebar.tsx";

const RECENT_ICONS: Record<Recent["kind"], ReactNode> = {
  issue: <List />,
  project: <Box />,
  document: <FileText />,
  view: <Layers />,
  graph: <Waypoints />,
  graph_node: <Waypoints />,
};
export const recentItems = (section?: string): MenuItem[] =>
  recents()
    .slice(0, 5)
    .map(({ id, kind, name, href, phase }) => ({
      key: `recent ${id}`,
      label: name,
      icon: phase ? <PhaseIcon phase={phase} /> : RECENT_ICONS[kind],
      ...(section && { section }),
      href,
      run: () => navigate(href),
    }));

/** 项目、视图和团队按名称在本地找，输入前不列出。 */
async function objects(): Promise<MenuItem[]> {
  const [projects, views, projectViews, teams] = await Promise.all([
    read("project.list", {}),
    read("view.list", {}),
    read("project_view.list", {}),
    read("team.list", {}),
  ]);
  const item = (section: string, icon: ReactNode, id: string, label: string, href: string) => ({
    key: id,
    label,
    icon,
    section,
    href,
    run: () => navigate(href),
  });
  return [
    ...projects.map((p) =>
      item(
        tr("项目", "Projects"),
        <ObjectIcon kind="project" of={p} />,
        p.id,
        `${p.key} ${p.name}`,
        `/project/${p.key}`,
      ),
    ),
    ...views.map((v) =>
      item(tr("视图", "Views"), <ObjectIcon kind="view" of={v} />, v.id, v.name, `/view/${v.id}`),
    ),
    ...projectViews.map((v) =>
      item(
        tr("视图", "Views"),
        <ObjectIcon kind="view" of={v} />,
        v.id,
        v.name,
        `/projects/${v.id}`,
      ),
    ),
    ...teams.map((t) =>
      item(
        tr("团队", "Teams"),
        <ObjectIcon kind="team" of={t} />,
        t.id,
        `${t.key} ${t.name}`,
        `/team/${t.key}`,
      ),
    ),
  ];
}

export function openPalette(project: string | undefined) {
  const target = currentCommands();
  let own: MenuItem[] = [];
  let named: MenuItem[] = [];
  let others: MenuItem[] = [];
  const itemsOf = (commands: Command[], section: string): MenuItem[] =>
    commands.map(({ name, icon, keys, run }) => ({
      key: name,
      label: name,
      icon,
      section,
      hint: keys?.[0] && keyText(keys[0]),
      run: () => void run(project),
    }));
  const loading = attempt(async () => {
    const [commands, found, me] = await Promise.all([
      target?.load() ?? [],
      objects(),
      readCached("member.me", {}),
    ]);
    own = commands;
    named = found;
    others = accountItems(me);
  });
  const menu = (first: () => MenuItem[]): Menu => ({
    placeholder: tr("输入命令或搜索", "Type a command or search"),
    loading,
    items: () => [
      ...first(),
      ...recentItems(tr("最近", "Recent")),
      ...itemsOf(CREATE, tr("新建", "Create")),
      ...itemsOf(PLACES, tr("前往", "Go to")),
      ...others,
    ],
    typed: (text) => {
      const words = text.toLowerCase().split(/\s+/);
      const seen = new Map<string, number>();
      return named.filter(({ label, section }) => {
        if (!words.every((word) => label.toLowerCase().includes(word))) return false;
        const count = (seen.get(String(section)) ?? 0) + 1;
        seen.set(String(section), count);
        return count <= 5;
      });
    },
    search: async (text) => [
      ...(await searchAll(text)),
      {
        key: "search",
        label: tr(`搜索“${text}”`, `Search for “${text}”`),
        icon: <Search />,
        section: 0,
        run: () => navigate(`/search?q=${encodeURIComponent(text)}`),
      },
    ],
  });
  const clear = menu(() => []);
  openMenu(target ? { ...menu(() => own), target: { name: target.name, clear } } : clear);
}

const accountItems = (me: Me): MenuItem[] => {
  const section = tr("其他", "Other");
  return [
    {
      key: "shortcuts",
      icon: <Keyboard />,
      label: tr("快捷键", "Keyboard shortcuts"),
      hint: "?",
      section,
      run: toggleShortcuts,
    },
    ...[...administration(me), ...account()].map((item) => ({ ...item, section })),
  ];
};
