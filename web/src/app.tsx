import { useQuery } from "@tanstack/react-query";
import {
  CircleCheck,
  Inbox,
  Layers,
  Menu as MenuIcon,
  Plus,
  Search,
  SquarePen,
  Star,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { Link, Route, Switch, useLocation } from "wouter";
import { navigate } from "wouter/use-browser-location";
import type { View } from "../../src/contract/index.ts";
import { createIssue, createProject, searchIssues } from "./actions.tsx";
import { read, SIGNED_IN, signOut, Unauthenticated, useLiveRefresh, useRead } from "./api.ts";
import { Avatar } from "./bits.tsx";
import { Discussions } from "./pages/discussions.tsx";
import { Home } from "./pages/home.tsx";
import { InboxPage } from "./pages/inbox.tsx";
import { IssuePage } from "./pages/issue.tsx";
import { AllIssues, ViewPage } from "./pages/issues.tsx";
import { Login } from "./pages/login.tsx";
import { ActivityPage, ProjectIssues, ProjectOverview } from "./pages/project.tsx";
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
  const project = /^\/project\/([^/]+)/.exec(location)?.[1];

  const openPalette = () =>
    openMenu({
      placeholder: "搜索任务或输入命令",
      items: [
        { key: "create", label: "新建任务", hint: "C", run: () => void createIssue({ project }) },
        { key: "home", label: "等我处理", hint: "G H", run: () => navigate("/") },
        { key: "inbox", label: "收件箱", hint: "G I", run: () => navigate("/inbox") },
        { key: "issues", label: "所有任务", hint: "G A", run: () => navigate("/issues") },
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
        { key: "new-project", label: "新建项目", run: createProject },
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
  });

  return (
    <div className={open ? "shell nav-open" : "shell"}>
      <Sidebar openPalette={openPalette} />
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
          <Route path="/view/:id">{({ id }) => <ViewPage key={id} id={id} />}</Route>
          <Route path="/issue/:id">{({ id }) => <IssuePage key={id} id={id} />}</Route>
          <Route path="/project/:key">
            {({ key }) => <ProjectOverview key={key} project={key} />}
          </Route>
          <Route path="/project/:key/issues">
            {({ key }) => <ProjectIssues key={key} project={key} />}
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
  const { data: overview } = useRead("overview", {});
  const { data: inbox } = useRead("inbox.list", { limit: 1 });
  const waiting = overview && overview.awaitingAnswer.count + overview.pendingReview.count;
  const favorites = views.filter((v) => v.favorite);
  const others = views.filter((v) => !v.favorite);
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
      <NavItem href="/issues" icon={<Layers />}>
        所有任务
      </NavItem>
      {favorites.length > 0 && <h2>收藏</h2>}
      {favorites.map((v) => (
        <ViewItem key={v.id} view={v} />
      ))}
      <h2>
        项目
        <IconButton label="新建项目" onClick={createProject}>
          <Plus />
        </IconButton>
      </h2>
      {projects?.map((p) => (
        <NavItem
          key={p.id}
          href={`/project/${p.key}`}
          nested
          icon={<span className="project-key">{p.key.slice(0, 3)}</span>}
        >
          {p.name}
        </NavItem>
      ))}
      {others.length > 0 && <h2>视图</h2>}
      {others.map((v) => (
        <ViewItem key={v.id} view={v} />
      ))}
    </nav>
  );
}

const ViewItem = ({ view }: { view: View }) => (
  <NavItem href={`/view/${view.id}`} icon={view.favorite ? <Star /> : <Layers />}>
    {view.name}
  </NavItem>
);

function NavItem({
  href,
  icon,
  count,
  nested = false,
  children,
}: {
  href: string;
  icon: ReactNode;
  count?: number | undefined;
  nested?: boolean;
  children: ReactNode;
}) {
  const [location] = useLocation();
  const current = location === href || (nested && location.startsWith(`${href}/`));
  return (
    <Link href={href} className="nav-item" aria-current={current ? "page" : undefined}>
      {icon}
      <span className="grow truncate">{children}</span>
      {count ? <span className="count">{count}</span> : null}
    </Link>
  );
}
