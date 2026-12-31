import {
  Box,
  ChevronLeft,
  CircleCheck,
  CircleUser,
  FileText,
  Inbox,
  Languages,
  Layers,
  LayoutTemplate,
  List,
  LogOut,
  PencilLine,
  Plus,
  Search,
  Settings,
  SlidersHorizontal,
  SquarePen,
  Star,
  SunMoon,
  Tag,
  UserPlus,
  Users,
  UsersRound,
} from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { navigate } from "wouter/use-browser-location";
import type { Me } from "../../../src/contract/index.ts";
import { createIssue } from "../issue/create.tsx";
import { signOut, useRead } from "../lib/api.ts";
import { LANGUAGES, type Language, language, setLanguage, tr } from "../lib/i18n.ts";
import { cycleName } from "../lib/names.ts";
import { cyclePath } from "../lib/paths.ts";
import { applyTheme, currentTheme, THEMES, type Theme } from "../lib/theme.ts";
import { createProject } from "../project/create.tsx";
import { createTeam } from "../team/create.tsx";
import { invitePeople } from "../team/invite.tsx";
import { Avatar } from "../ui/bits.tsx";
import { IconButton } from "../ui/controls.tsx";
import { CycleIcon, HealthIcon } from "../ui/icons.tsx";
import { type MenuItem, openMenu } from "../ui/overlay.tsx";

function openThemeMenu() {
  openMenu({
    placeholder: tr("主题", "Theme"),
    items: (Object.keys(THEMES) as Theme[]).map((theme) => ({
      key: theme,
      label: THEMES[theme],
      selected: theme === currentTheme(),
      run: () => applyTheme(theme),
    })),
  });
}

function openLanguageMenu() {
  openMenu({
    placeholder: tr("语言", "Language"),
    items: (Object.keys(LANGUAGES) as Language[]).map((key) => ({
      key,
      label: LANGUAGES[key],
      selected: key === language,
      run: () => setLanguage(key),
    })),
  });
}

export const account = (me: Me | undefined): MenuItem[] => [
  ...(me?.admin
    ? [
        {
          key: "invite",
          icon: <UserPlus />,
          label: tr("邀请成员", "Invite people"),
          run: () => void invitePeople(),
        },
      ]
    : []),
  {
    key: "settings",
    icon: <Settings />,
    label: tr("设置", "Settings"),
    hint: "G S",
    run: () => navigate("/settings"),
  },
  { key: "theme", icon: <SunMoon />, label: tr("主题", "Theme"), run: openThemeMenu },
  { key: "language", icon: <Languages />, label: tr("语言", "Language"), run: openLanguageMenu },
  { key: "logout", icon: <LogOut />, label: tr("退出登录", "Log out"), run: () => void signOut() },
];

export function Sidebar({ openPalette }: { openPalette: () => void }) {
  const { data: me } = useRead("member.me", {});
  const { data: workspace } = useRead("workspace.get", {});
  const { data: projects } = useRead("project.list", {});
  const { data: views = [] } = useRead("view.list", {});
  const { data: projectViews = [] } = useRead("project_view.list", {});
  const { data: teams } = useRead("team.list", { mine: true });
  const { data: overview } = useRead("overview", {});
  const { data: inbox } = useRead("inbox.list", { limit: 1 });
  const { data: drafts } = useRead("draft.list", {});
  const [location] = useLocation();
  const waiting = overview && overview.awaitingAnswer.count + overview.pendingReview.count;
  const favorites = [
    ...views.map((v) => ({ ...v, href: `/view/${v.id}` })),
    ...projectViews.map((v) => ({ ...v, href: `/projects/${v.id}` })),
  ].filter((v) => v.favorite);
  return (
    <nav className="sidebar" aria-label={tr("导航", "Navigation")}>
      <header>
        <button
          type="button"
          className="account"
          onClick={(event) =>
            openMenu({
              anchor: event.currentTarget,
              placeholder: me ? `${me.name} @${me.handle}` : tr("账户", "Account"),
              items: account(me),
            })
          }
        >
          {me && <Avatar member={me} />}
          <span className="truncate">{workspace?.name}</span>
        </button>
        <IconButton label={tr("搜索 ⌘K", "Search ⌘K")} onClick={openPalette}>
          <Search />
        </IconButton>
        <IconButton label={tr("新建任务 C", "New issue C")} onClick={() => void createIssue()}>
          <SquarePen />
        </IconButton>
      </header>
      <NavItem href="/" icon={<CircleCheck />} count={waiting}>
        {tr("等我处理", "Needs attention")}
      </NavItem>
      <NavItem href="/inbox" icon={<Inbox />} count={inbox?.unread}>
        {tr("收件箱", "Inbox")}
      </NavItem>
      <NavItem href="/my/assigned" under="/my" icon={<CircleUser />}>
        {tr("我的任务", "My issues")}
      </NavItem>
      <NavItem href="/drafts" icon={<PencilLine />} count={drafts?.length}>
        {tr("草稿", "Drafts")}
      </NavItem>
      <h2>{tr("工作空间", "Workspace")}</h2>
      <NavItem href="/projects" icon={<Box />}>
        {tr("项目", "Projects")}
      </NavItem>
      <NavItem href="/issues" icon={<List />}>
        {tr("所有任务", "All issues")}
      </NavItem>
      <NavItem href="/documents" icon={<FileText />}>
        {tr("文档", "Documents")}
      </NavItem>
      <NavItem href="/views" under="/views" icon={<Layers />}>
        {tr("视图", "Views")}
      </NavItem>
      {favorites.length > 0 && <h2>{tr("收藏", "Favorites")}</h2>}
      {favorites.map((v) => (
        <NavItem key={v.id} href={v.href} icon={<Star />}>
          {v.name}
        </NavItem>
      ))}
      <h2>
        {tr("我的团队", "Your teams")}
        <IconButton
          label={tr("新建团队", "New team")}
          onClick={() => createTeam((team) => navigate(`/team/${team.key}`))}
        >
          <Plus />
        </IconButton>
      </h2>
      {teams?.map((team) => (
        <Fragment key={team.id}>
          <NavItem
            href={`/team/${team.key}`}
            {...(!(team.currentCycle && location === cyclePath(team.currentCycle)) && {
              under: `/team/${team.key}`,
            })}
            icon={<UsersRound />}
          >
            {team.name}
          </NavItem>
          {team.currentCycle && (
            <NavItem
              nested
              href={cyclePath(team.currentCycle)}
              icon={<CycleIcon cycle={team.currentCycle} />}
            >
              {cycleName(team.currentCycle)}
            </NavItem>
          )}
        </Fragment>
      ))}
      <h2>
        {tr("进行中的项目", "Active projects")}
        <IconButton label={tr("新建项目", "New project")} onClick={() => createProject()}>
          <Plus />
        </IconButton>
      </h2>
      {projects
        ?.filter((p) => p.state === "active")
        .map((p) => (
          <NavItem
            key={p.id}
            href={`/project/${p.key}`}
            under={`/project/${p.key}`}
            icon={p.health ? <HealthIcon health={p.health} /> : <Box />}
          >
            {p.name}
          </NavItem>
        ))}
    </nav>
  );
}

export function SettingsNav() {
  const { data: projects = [] } = useRead("project.list", {});
  return (
    <nav className="sidebar" aria-label={tr("设置", "Settings")}>
      <header>
        <Link href="/" className="nav-item grow">
          <ChevronLeft /> {tr("设置", "Settings")}
        </Link>
      </header>
      <NavItem href="/settings/account" icon={<CircleUser />}>
        {tr("我的账号", "My account")}
      </NavItem>
      <NavItem href="/settings" icon={<SlidersHorizontal />}>
        {tr("工作空间", "Workspace")}
      </NavItem>
      <NavItem href="/settings/labels" icon={<Tag />}>
        {tr("标签", "Labels")}
      </NavItem>
      <NavItem href="/settings/templates" icon={<LayoutTemplate />}>
        {tr("模板", "Templates")}
      </NavItem>
      <NavItem href="/settings/teams" icon={<UsersRound />}>
        {tr("团队", "Teams")}
      </NavItem>
      <NavItem href="/settings/members" under="/settings/members" icon={<Users />}>
        {tr("成员", "Members")}
      </NavItem>
      <h2>{tr("项目", "Projects")}</h2>
      {projects.map((p) => (
        <NavItem key={p.id} href={`/settings/project/${p.key}`} icon={<Box />}>
          {p.name}
        </NavItem>
      ))}
    </nav>
  );
}

function NavItem({
  href,
  icon,
  count,
  under,
  nested = false,
  children,
}: {
  href: string;
  icon: ReactNode;
  count?: number | undefined;
  /** 位于该路径之下的页面也算当前项。 */
  under?: string;
  nested?: boolean;
  children: ReactNode;
}) {
  const [location] = useLocation();
  const current = location === href || (under !== undefined && location.startsWith(`${under}/`));
  return (
    <Link
      href={href}
      className={nested ? "nav-item nested" : "nav-item"}
      aria-current={current ? "page" : undefined}
    >
      {icon}
      <span className="grow truncate">{children}</span>
      {count ? <span className="count">{count}</span> : null}
    </Link>
  );
}
