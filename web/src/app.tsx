import { useQuery } from "@tanstack/react-query";
import {
  Box,
  ChevronLeft,
  CircleCheck,
  CircleUser,
  FileText,
  Inbox,
  Layers,
  LayoutTemplate,
  List,
  Menu as MenuIcon,
  PencilLine,
  Plus,
  Search,
  SlidersHorizontal,
  SquarePen,
  Star,
  Tag,
  Users,
  UsersRound,
} from "lucide-react";
import { Fragment, type ReactNode, useEffect, useState } from "react";
import { Link, Route, Switch, useLocation } from "wouter";
import { navigate } from "wouter/use-browser-location";
import { createIssue, createProject } from "./actions.tsx";
import { read, SIGNED_IN, signOut, Unauthenticated, useLiveRefresh, useRead } from "./api.ts";
import { Avatar, CycleIcon, TeamIcon } from "./bits.tsx";
import { createTeam, cyclePath } from "./cycles.tsx";
import { LANGUAGES, type Language, language, setLanguage, tr } from "./i18n.ts";
import { cycleName } from "./names.ts";
import { Discussions } from "./pages/discussions.tsx";
import { DocumentPage, Documents } from "./pages/documents.tsx";
import { Drafts } from "./pages/drafts.tsx";
import { Home } from "./pages/home.tsx";
import { InboxPage } from "./pages/inbox.tsx";
import { IssuePage } from "./pages/issue.tsx";
import { AllIssues, MyIssues, ViewPage, ViewsPage } from "./pages/issues.tsx";
import { Login } from "./pages/login.tsx";
import { MemberActivity, MemberPage, MemberSettings, TeamSettings } from "./pages/people.tsx";
import { ActivityPage, ProjectIssues, ProjectOverview } from "./pages/project.tsx";
import { ProjectsPage, ProjectViewPage } from "./pages/projects.tsx";
import {
  LabelSettings,
  ProjectSettings,
  TemplateSettings,
  WorkspaceSettings,
} from "./pages/settings.tsx";
import { CyclePage, TeamPage } from "./pages/team.tsx";
import { searchAll } from "./search.tsx";
import { openShortcuts } from "./shortcuts.tsx";
import { openTemplateMenu } from "./templates.tsx";
import { applyTheme, currentTheme, THEMES, type Theme } from "./theme.ts";
import {
  ALT,
  Empty,
  hasOverlay,
  IconButton,
  type MenuItem,
  Overlays,
  openMenu,
  useKeys,
} from "./ui.tsx";

export function App() {
  const { data: signedIn, error } = useQuery({
    queryKey: SIGNED_IN,
    queryFn: () =>
      read("member.me", {}).then(
        () => true,
        (reason) => {
          if (reason instanceof Unauthenticated) return false;
          throw reason;
        },
      ),
    staleTime: Number.POSITIVE_INFINITY,
  });
  if (error) return <Empty>{error.message}</Empty>;
  if (signedIn === undefined) return null;
  return (
    <>
      {signedIn ? <Workspace /> : <Login />}
      <Overlays />
    </>
  );
}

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

const account = (): MenuItem[] => [
  { key: "settings", label: tr("设置", "Settings"), hint: "G S", run: () => navigate("/settings") },
  { key: "theme", label: tr("主题", "Theme"), run: openThemeMenu },
  { key: "language", label: tr("语言", "Language"), run: openLanguageMenu },
  { key: "logout", label: tr("退出登录", "Log out"), run: () => void signOut() },
];

function Workspace() {
  useLiveRefresh();
  const [location] = useLocation();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [location]);

  const { data: projects } = useRead("project.list", {});
  const { data: views } = useRead("view.list", {});
  const { data: projectViews } = useRead("project_view.list", {});
  const { data: teams } = useRead("team.list", {});
  const project = /^\/project\/([^/]+)/.exec(location)?.[1];

  const openPalette = () =>
    openMenu({
      placeholder: tr("搜索或输入命令", "Search or type a command"),
      items: [
        {
          key: "create",
          label: tr("新建任务", "New issue"),
          hint: "C",
          run: () => void createIssue({ project }),
        },
        {
          key: "template",
          label: tr("从模板新建任务", "New issue from template"),
          hint: `${ALT}C`,
          run: () => void openTemplateMenu(project),
        },
        {
          key: "home",
          label: tr("等我处理", "Needs attention"),
          hint: "G H",
          run: () => navigate("/"),
        },
        { key: "inbox", label: tr("收件箱", "Inbox"), hint: "G I", run: () => navigate("/inbox") },
        {
          key: "my",
          label: tr("我的任务", "My issues"),
          hint: "G M",
          run: () => navigate("/my/assigned"),
        },
        { key: "drafts", label: tr("草稿", "Drafts"), run: () => navigate("/drafts") },
        {
          key: "projects",
          label: tr("项目", "Projects"),
          hint: "G P",
          run: () => navigate("/projects"),
        },
        {
          key: "documents",
          label: tr("文档", "Documents"),
          hint: "G D",
          run: () => navigate("/documents"),
        },
        { key: "views", label: tr("视图", "Views"), run: () => navigate("/views") },
        {
          key: "issues",
          label: tr("所有任务", "All issues"),
          hint: "G A",
          run: () => navigate("/issues"),
        },
        ...(teams ?? []).map((t) => ({
          key: t.id,
          label: `${t.key} ${t.name}`,
          run: () => navigate(`/team/${t.key}`),
        })),
        ...(projects ?? []).map((p) => ({
          key: p.id,
          label: `${p.key} ${p.name}`,
          run: () => navigate(`/project/${p.key}`),
        })),
        ...(views ?? []).map((v) => ({
          key: v.id,
          label: v.name,
          run: () => navigate(`/view/${v.id}`),
        })),
        ...(projectViews ?? []).map((v) => ({
          key: v.id,
          label: v.name,
          run: () => navigate(`/projects/${v.id}`),
        })),
        {
          key: "shortcuts",
          label: tr("快捷键", "Keyboard shortcuts"),
          hint: "?",
          run: openShortcuts,
        },
        { key: "new-project", label: tr("新建项目", "New project"), run: () => createProject() },
        ...account(),
      ],
      search: searchAll,
    });

  useEffect(() => {
    const listen = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "k" || !(event.metaKey || event.ctrlKey)) return;
      event.preventDefault();
      if (!hasOverlay()) openPalette();
    };
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  });

  useKeys({
    c: () => void createIssue({ project }),
    "alt+c": () => void openTemplateMenu(project),
    "?": openShortcuts,
    "/": openPalette,
    "g h": () => navigate("/"),
    "g i": () => navigate("/inbox"),
    "g a": () => navigate("/issues"),
    "g m": () => navigate("/my/assigned"),
    "g p": () => navigate("/projects"),
    "g d": () => navigate("/documents"),
    "g s": () => navigate("/settings"),
  });

  return (
    <div className={open ? "shell nav-open" : "shell"}>
      {location.startsWith("/settings") ? <SettingsNav /> : <Sidebar openPalette={openPalette} />}
      <button
        type="button"
        className="scrim"
        aria-label={tr("收起导航", "Collapse navigation")}
        onClick={() => setOpen(false)}
      />
      <main>
        <div className="nav-toggle">
          <IconButton label={tr("导航", "Navigation")} onClick={() => setOpen(true)}>
            <MenuIcon />
          </IconButton>
        </div>
        <Switch>
          <Route path="/">
            <Home />
          </Route>
          <Route path="/inbox">
            <InboxPage />
          </Route>
          <Route path="/issues">
            <AllIssues />
          </Route>
          <Route path="/my/:tab?">{({ tab }) => <MyIssues key={tab} tab={tab} />}</Route>
          <Route path="/drafts">
            <Drafts />
          </Route>
          <Route path="/projects">
            <ProjectsPage />
          </Route>
          <Route path="/projects/:view">
            {({ view }) => <ProjectViewPage key={view} id={view} />}
          </Route>
          <Route path="/views/:tab?">{({ tab }) => <ViewsPage tab={tab} />}</Route>
          <Route path="/team/:key/cycle/:number">
            {({ key, number }) => <CyclePage key={`${key} ${number}`} team={key} number={number} />}
          </Route>
          <Route path="/team/:key/:tab?">
            {({ key, tab }) => <TeamPage key={`${key} ${tab}`} team={key} tab={tab} />}
          </Route>
          <Route path="/member/:handle">
            {({ handle }) => <MemberActivity key={handle} handle={handle} />}
          </Route>
          <Route path="/documents">
            <Documents />
          </Route>
          <Route path="/document/:id">{({ id }) => <DocumentPage key={id} id={id} />}</Route>
          <Route path="/settings">
            <WorkspaceSettings />
          </Route>
          <Route path="/settings/members">
            <MemberSettings />
          </Route>
          <Route path="/settings/members/:handle">
            {({ handle }) => <MemberPage key={handle} handle={handle} />}
          </Route>
          <Route path="/settings/teams">
            <TeamSettings />
          </Route>
          <Route path="/settings/labels">
            <LabelSettings />
          </Route>
          <Route path="/settings/templates">
            <TemplateSettings />
          </Route>
          <Route path="/settings/project/:key">
            {({ key }) => <ProjectSettings key={key} project={key} />}
          </Route>
          <Route path="/view/:id">{({ id }) => <ViewPage key={id} id={id} />}</Route>
          <Route path="/issue/:id">{({ id }) => <IssuePage key={id} id={id} />}</Route>
          <Route path="/project/:key">
            {({ key }) => <ProjectOverview key={key} project={key} />}
          </Route>
          <Route path="/project/:key/issues">
            {({ key }) => <ProjectIssues key={key} project={key} />}
          </Route>
          <Route path="/project/:key/documents">
            {({ key }) => <Documents key={key} project={key} />}
          </Route>
          <Route path="/project/:key/activity">
            {({ key }) => <ActivityPage key={key} project={key} />}
          </Route>
          <Route path="/project/:key/discussions/:id?">
            {({ key, id }) => <Discussions key={key} project={key} selected={id} />}
          </Route>
          <Route>
            <Empty>{tr("没有这个页面", "Page not found")}</Empty>
          </Route>
        </Switch>
      </main>
    </div>
  );
}

function Sidebar({ openPalette }: { openPalette: () => void }) {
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
              items: account(),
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
            icon={<TeamIcon team={team} />}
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
            icon={<span className="project-key">{p.key.slice(0, 3)}</span>}
          >
            {p.name}
          </NavItem>
        ))}
    </nav>
  );
}

function SettingsNav() {
  const { data: projects = [] } = useRead("project.list", {});
  return (
    <nav className="sidebar" aria-label={tr("设置", "Settings")}>
      <header>
        <Link href="/" className="nav-item grow">
          <ChevronLeft /> {tr("设置", "Settings")}
        </Link>
      </header>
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
        <NavItem
          key={p.id}
          href={`/settings/project/${p.key}`}
          icon={<span className="project-key">{p.key.slice(0, 3)}</span>}
        >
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
