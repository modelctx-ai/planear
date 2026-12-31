import { useQuery } from "@tanstack/react-query";
import {
  Archive,
  Box,
  CircleCheck,
  CircleUser,
  FileText,
  Inbox,
  Keyboard,
  Layers,
  LayoutTemplate,
  List,
  Menu as MenuIcon,
  PencilLine,
  Plus,
  SquarePen,
  Users,
  UsersRound,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Route, Switch, useLocation } from "wouter";
import { navigate } from "wouter/use-browser-location";
import { createIssue } from "../issue/create.tsx";
import { openTemplateMenu } from "../issue/template.tsx";
import { read, SIGNED_IN, Unauthenticated, useLiveRefresh, useRead } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { useStored } from "../lib/stored.ts";
import { ArchivePage } from "../pages/archive.tsx";
import { Discussions } from "../pages/discussions.tsx";
import { DocumentPage, Documents } from "../pages/documents.tsx";
import { Drafts } from "../pages/drafts.tsx";
import { Home } from "../pages/home.tsx";
import { InboxPage } from "../pages/inbox.tsx";
import { IssuePage } from "../pages/issue.tsx";
import { AllIssues, MyIssues } from "../pages/issues.tsx";
import { Join, Login, Reset } from "../pages/login.tsx";
import { MemberProfile, Members } from "../pages/member.tsx";
import { ActivityPage, ProjectIssues, ProjectOverview } from "../pages/project.tsx";
import { ProjectsPage } from "../pages/projects.tsx";
import { LabelSettings } from "../pages/settings/labels.tsx";
import { AccountSettings, MemberPage, MemberSettings } from "../pages/settings/members.tsx";
import { ProjectSettings } from "../pages/settings/project.tsx";
import { RecurringSettings } from "../pages/settings/recurring.tsx";
import { TeamSettings } from "../pages/settings/teams.tsx";
import { TemplateSettings } from "../pages/settings/templates.tsx";
import { WorkspaceSettings } from "../pages/settings/workspace.tsx";
import { CyclePage, TeamPage, Teams } from "../pages/team.tsx";
import { ProjectViewPage, ViewPage, ViewsPage } from "../pages/views.tsx";
import { createProject } from "../project/create.tsx";
import { IconButton } from "../ui/controls.tsx";
import { ALT, useKeys } from "../ui/keys.ts";
import { hasOverlay, Overlays, openMenu } from "../ui/overlay.tsx";
import { Empty } from "../ui/page.tsx";
import { OPEN_KEYS } from "./open.tsx";
import { searchAll } from "./search.tsx";
import { openShortcuts } from "./shortcuts.tsx";
import { account, Rail, SettingsNav, Sidebar } from "./sidebar.tsx";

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
  const [location] = useLocation();
  if (error) return <Empty>{error.message}</Empty>;
  if (signedIn === undefined) return null;
  return (
    <>
      {location === "/join" ? (
        <Join signedIn={signedIn} />
      ) : location === "/reset" ? (
        <Reset />
      ) : signedIn ? (
        <Workspace />
      ) : (
        <Login />
      )}
      <Overlays />
    </>
  );
}

function Workspace() {
  useLiveRefresh();
  const [location] = useLocation();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [location]);
  const [hidden, setHidden] = useStored<true>("sidebar");
  // 收件箱的列表占侧栏的位置。窄屏的导航盖在页面上，不收起。
  const folded = (hidden === true || location === "/inbox") && !open;

  const { data: me } = useRead("member.me", {});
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
          icon: <SquarePen />,
          label: tr("新建任务", "New issue"),
          hint: "C",
          run: () => void createIssue({ project }),
        },
        {
          key: "template",
          icon: <LayoutTemplate />,
          label: tr("从模板新建任务", "New issue from template"),
          hint: `${ALT}C`,
          run: () => void openTemplateMenu(project),
        },
        {
          key: "home",
          icon: <CircleCheck />,
          label: tr("等我处理", "Needs attention"),
          hint: "G H",
          run: () => navigate("/"),
        },
        {
          key: "inbox",
          icon: <Inbox />,
          label: tr("收件箱", "Inbox"),
          hint: "G I",
          run: () => navigate("/inbox"),
        },
        {
          key: "my",
          icon: <CircleUser />,
          label: tr("我的任务", "My issues"),
          hint: "G M",
          run: () => navigate("/my/assigned"),
        },
        {
          key: "drafts",
          icon: <PencilLine />,
          label: tr("草稿", "Drafts"),
          run: () => navigate("/drafts"),
        },
        {
          key: "projects",
          icon: <Box />,
          label: tr("项目", "Projects"),
          hint: "G P",
          run: () => navigate("/projects"),
        },
        {
          key: "documents",
          icon: <FileText />,
          label: tr("文档", "Documents"),
          hint: "G D",
          run: () => navigate("/documents"),
        },
        {
          key: "views",
          icon: <Layers />,
          label: tr("视图", "Views"),
          run: () => navigate("/views"),
        },
        {
          key: "members",
          icon: <Users />,
          label: tr("成员", "Members"),
          run: () => navigate("/members"),
        },
        {
          key: "teams",
          icon: <UsersRound />,
          label: tr("团队", "Teams"),
          run: () => navigate("/teams"),
        },
        {
          key: "issues",
          icon: <List />,
          label: tr("所有任务", "All issues"),
          hint: "G E",
          run: () => navigate("/issues"),
        },
        {
          key: "archive",
          icon: <Archive />,
          label: tr("归档", "Archive"),
          hint: "G X",
          run: () => navigate("/archive"),
        },
        ...(teams ?? []).map((t) => ({
          key: t.id,
          icon: <UsersRound />,
          label: `${t.key} ${t.name}`,
          run: () => navigate(`/team/${t.key}`),
        })),
        ...(projects ?? []).map((p) => ({
          key: p.id,
          icon: <Box />,
          label: `${p.key} ${p.name}`,
          run: () => navigate(`/project/${p.key}`),
        })),
        ...(views ?? []).map((v) => ({
          key: v.id,
          icon: <Layers />,
          label: v.name,
          run: () => navigate(`/view/${v.id}`),
        })),
        ...(projectViews ?? []).map((v) => ({
          key: v.id,
          icon: <Layers />,
          label: v.name,
          run: () => navigate(`/projects/${v.id}`),
        })),
        {
          key: "shortcuts",
          icon: <Keyboard />,
          label: tr("快捷键", "Keyboard shortcuts"),
          hint: "?",
          run: openShortcuts,
        },
        {
          key: "new-project",
          icon: <Plus />,
          label: tr("新建项目", "New project"),
          run: () => createProject(),
        },
        ...account(me),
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
    "[": () => setHidden(hidden ? null : true),
    "g a": () => navigate("/issues/active"),
    "g b": () => navigate("/issues/backlog"),
    "g e": () => navigate("/issues"),
    "g m": () => navigate("/my/assigned"),
    "g p": () => navigate("/projects"),
    "g d": () => navigate("/documents"),
    "g s": () => navigate("/settings"),
    "g x": () => navigate("/archive"),
    ...OPEN_KEYS,
  });

  return (
    <div className={open ? "shell nav-open" : "shell"}>
      <div className={folded ? "nav folded" : "nav"}>
        <Rail search={openPalette} />
        {!folded &&
          (location.startsWith("/settings") ? (
            <SettingsNav />
          ) : (
            <Sidebar fold={() => setHidden(true)} />
          ))}
      </div>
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
          <Route path="/issues/:tab?">{({ tab }) => <AllIssues key={tab} tab={tab} />}</Route>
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
          <Route path="/teams">
            <Teams />
          </Route>
          <Route path="/members">
            <Members />
          </Route>
          <Route path="/member/:handle/:tab?">
            {({ handle, tab }) => (
              <MemberProfile key={`${handle} ${tab}`} handle={handle} tab={tab} />
            )}
          </Route>
          <Route path="/documents">
            <Documents />
          </Route>
          <Route path="/document/:id">{({ id }) => <DocumentPage key={id} id={id} />}</Route>
          <Route path="/settings">
            <WorkspaceSettings />
          </Route>
          <Route path="/settings/account">
            <AccountSettings />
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
          <Route path="/settings/recurring">
            <RecurringSettings />
          </Route>
          <Route path="/settings/project/:key">
            {({ key }) => <ProjectSettings key={key} project={key} />}
          </Route>
          <Route path="/archive/:tab?">{({ tab }) => <ArchivePage key={tab} tab={tab} />}</Route>
          <Route path="/view/:id">{({ id }) => <ViewPage key={id} id={id} />}</Route>
          <Route path="/issue/:id">{({ id }) => <IssuePage key={id} id={id} />}</Route>
          <Route path="/project/:key">
            {({ key }) => <ProjectOverview key={key} project={key} />}
          </Route>
          <Route path="/project/:key/issues">
            {({ key }) => <ProjectIssues key={key} project={key} />}
          </Route>
          <Route path="/project/:key/view/:id">
            {({ key, id }) => <ViewPage key={id} id={id} project={key} />}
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
