import { useQuery } from "@tanstack/react-query";
import {
  Box,
  ChevronLeft,
  CircleCheck,
  CircleUser,
  FileText,
  Inbox,
  Layers,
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
import { createIssue, createProject, searchIssues } from "./actions.tsx";
import { read, SIGNED_IN, signOut, Unauthenticated, useLiveRefresh, useRead } from "./api.ts";
import { Avatar, CycleIcon, TeamIcon } from "./bits.tsx";
import { createTeam, cyclePath } from "./cycles.tsx";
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
import { LabelSettings, ProjectSettings, WorkspaceSettings } from "./pages/settings.tsx";
import { CyclePage, TeamPage } from "./pages/team.tsx";
import { applyTheme, currentTheme, THEMES, type Theme } from "./theme.ts";
import {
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
    placeholder: "主题",
    items: (Object.keys(THEMES) as Theme[]).map((theme) => ({
      key: theme,
      label: THEMES[theme],
      selected: theme === currentTheme(),
      run: () => applyTheme(theme),
    })),
  });
}

const account = (): MenuItem[] => [
  { key: "settings", label: "设置", hint: "G S", run: () => navigate("/settings") },
  { key: "theme", label: "主题", run: openThemeMenu },
  { key: "logout", label: "退出登录", run: () => void signOut() },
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
      placeholder: "搜索任务或输入命令",
      items: [
        { key: "create", label: "新建任务", hint: "C", run: () => void createIssue({ project }) },
        { key: "home", label: "等我处理", hint: "G H", run: () => navigate("/") },
        { key: "inbox", label: "收件箱", hint: "G I", run: () => navigate("/inbox") },
        { key: "my", label: "我的任务", hint: "G M", run: () => navigate("/my/assigned") },
        { key: "drafts", label: "草稿", run: () => navigate("/drafts") },
        { key: "projects", label: "项目", hint: "G P", run: () => navigate("/projects") },
        { key: "documents", label: "文档", hint: "G D", run: () => navigate("/documents") },
        { key: "views", label: "视图", run: () => navigate("/views") },
        { key: "issues", label: "所有任务", hint: "G A", run: () => navigate("/issues") },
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
        { key: "new-project", label: "新建项目", run: () => createProject() },
        ...account(),
      ],
      search: searchIssues((issue) => navigate(`/issue/${issue.identifier}`)),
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
        aria-label="收起导航"
        onClick={() => setOpen(false)}
      />
      <main>
        <div className="nav-toggle">
          <IconButton label="导航" onClick={() => setOpen(true)}>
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
            <Empty>没有这个页面</Empty>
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
    <nav className="sidebar" aria-label="导航">
      <header>
        <button
          type="button"
          className="account"
          onClick={(event) =>
            openMenu({
              anchor: event.currentTarget,
              placeholder: me ? `${me.name} @${me.handle}` : "账户",
              items: account(),
            })
          }
        >
          {me && <Avatar member={me} />}
          <span className="truncate">{workspace?.name}</span>
        </button>
        <IconButton label="搜索 ⌘K" onClick={openPalette}>
          <Search />
        </IconButton>
        <IconButton label="新建任务 C" onClick={() => void createIssue()}>
          <SquarePen />
        </IconButton>
      </header>
      <NavItem href="/" icon={<CircleCheck />} count={waiting}>
        等我处理
      </NavItem>
      <NavItem href="/inbox" icon={<Inbox />} count={inbox?.unread}>
        收件箱
      </NavItem>
      <NavItem href="/my/assigned" under="/my" icon={<CircleUser />}>
        我的任务
      </NavItem>
      <NavItem href="/drafts" icon={<PencilLine />} count={drafts?.length}>
        草稿
      </NavItem>
      <h2>工作空间</h2>
      <NavItem href="/projects" icon={<Box />}>
        项目
      </NavItem>
      <NavItem href="/issues" icon={<List />}>
        所有任务
      </NavItem>
      <NavItem href="/documents" icon={<FileText />}>
        文档
      </NavItem>
      <NavItem href="/views" under="/views" icon={<Layers />}>
        视图
      </NavItem>
      {favorites.length > 0 && <h2>收藏</h2>}
      {favorites.map((v) => (
        <NavItem key={v.id} href={v.href} icon={<Star />}>
          {v.name}
        </NavItem>
      ))}
      <h2>
        我的团队
        <IconButton
          label="新建团队"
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
        进行中的项目
        <IconButton label="新建项目" onClick={() => createProject()}>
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
    <nav className="sidebar" aria-label="设置">
      <header>
        <Link href="/" className="nav-item grow">
          <ChevronLeft /> 设置
        </Link>
      </header>
      <NavItem href="/settings" icon={<SlidersHorizontal />}>
        工作空间
      </NavItem>
      <NavItem href="/settings/labels" icon={<Tag />}>
        标签
      </NavItem>
      <NavItem href="/settings/teams" icon={<UsersRound />}>
        团队
      </NavItem>
      <NavItem href="/settings/members" under="/settings/members" icon={<Users />}>
        成员
      </NavItem>
      <h2>项目</h2>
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
