import { useQuery } from "@tanstack/react-query";
import { Menu as MenuIcon } from "lucide-react";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { Route, Switch, useLocation } from "wouter";
import { navigate } from "wouter/use-browser-location";
import { read, SIGNED_IN, Unauthenticated, useLiveRefresh, useOffline } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { useScrollMemory } from "../lib/returning.ts";
import { useStored } from "../lib/stored.ts";
import { ArchivePage } from "../pages/archive.tsx";
import { Authorize, Device } from "../pages/authorize.tsx";
import { Discussions } from "../pages/discussions.tsx";
import { DocumentPage, Documents } from "../pages/documents.tsx";
import { Drafts } from "../pages/drafts.tsx";
import { GraphPage, Graphs, NodePage } from "../pages/graphs.tsx";
import { Home } from "../pages/home.tsx";
import { InboxPage } from "../pages/inbox.tsx";
import { IssuePage } from "../pages/issue.tsx";
import { AllIssues, MyIssues, TheseIssues } from "../pages/issues.tsx";
import { Join, Login, Reset } from "../pages/login.tsx";
import { MemberProfile, Members } from "../pages/member.tsx";
import { ActivityPage, ProjectIssues, ProjectOverview } from "../pages/project.tsx";
import { ProjectsPage } from "../pages/projects.tsx";
import { SearchPage } from "../pages/search.tsx";
import { ProjectGuidance, WorkspaceGuidance } from "../pages/settings/guidance.tsx";
import { LabelSettings } from "../pages/settings/labels.tsx";
import { AccountSettings, MemberPage, MemberSettings } from "../pages/settings/members.tsx";
import { ProjectSettings } from "../pages/settings/project.tsx";
import { RecurringSettings } from "../pages/settings/recurring.tsx";
import { TeamSettings } from "../pages/settings/teams.tsx";
import { TemplateSettings } from "../pages/settings/templates.tsx";
import { WorkspaceSettings } from "../pages/settings/workspace.tsx";
import { CyclePage, TeamPage, Teams } from "../pages/team.tsx";
import { ProjectViewPage, ViewPage, ViewsPage } from "../pages/views.tsx";
import { IconButton } from "../ui/controls.tsx";
import { listenForHolds } from "../ui/hold.ts";
import { useKeys } from "../ui/keys.ts";
import { hasOverlay } from "../ui/overlay.tsx";
import { Overlays } from "../ui/overlays.tsx";
import { Empty } from "../ui/page.tsx";
import { useResize } from "../ui/resize.tsx";
import { usePhone } from "../ui/screen.ts";
import { undoLast } from "../ui/undo.ts";
import { BottomNav } from "./bottom-nav.tsx";
import { commandKeys } from "./commands.tsx";
import { NewIssue } from "./new-issue.tsx";
import { OPEN_KEYS } from "./open.tsx";
import { openPalette } from "./palette.tsx";
import { toggleShortcuts } from "./shortcuts.tsx";
import { Rail, SettingsNav, Sidebar } from "./sidebar.tsx";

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
      ) : signedIn && location === "/authorize" ? (
        <Authorize />
      ) : signedIn && location === "/device" ? (
        <Device />
      ) : signedIn ? (
        <Workspace />
      ) : (
        <Login />
      )}
      <Overlays />
    </>
  );
}

/** 断线时提示，恢复后自动消失。 */
const Offline = () =>
  useOffline() && (
    <p className="offline" role="status">
      {tr("连接已断开，正在重试", "Connection lost. Retrying")}
    </p>
  );

function Workspace() {
  useLiveRefresh();
  useEffect(listenForHolds, []);
  const [location] = useLocation();
  const pane = useRef<HTMLElement>(null);
  const phone = usePhone();
  useScrollMemory(pane, location);
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [location]);
  const [hidden, setHidden] = useStored<true>("sidebar");
  // 收件箱的列表占侧栏的位置。窄屏的导航盖在页面上，不收起。
  const folded = (hidden === true || location === "/inbox") && !open;
  const [peeking, setPeeking] = useState(false);
  const { width, resizer } = useResize("sidebar width", { from: 200, to: 320, usual: 244 });

  const project = /^\/project\/([^/]+)/.exec(location)?.[1];

  useEffect(() => {
    const listen = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "k" || !(event.metaKey || event.ctrlKey)) return;
      event.preventDefault();
      if (!hasOverlay()) openPalette(project);
    };
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  });

  useKeys({
    ...commandKeys(project),
    "mod+z": undoLast,
    "?": toggleShortcuts,
    "mod+/": toggleShortcuts,
    "/": () => navigate("/search"),
    "[": () => setHidden(hidden ? null : true),
    "g s": () => navigate("/settings"),
    ...OPEN_KEYS,
  });

  return (
    <div className={open ? "shell nav-open" : "shell"}>
      <div
        className={["nav", folded && "folded", folded && peeking && "peeking"]
          .filter(Boolean)
          .join(" ")}
        style={{ "--sidebar": `${width}px` } as CSSProperties}
        onPointerLeave={() => setPeeking(false)}
      >
        <Rail />
        {folded && <span className="edge" onPointerEnter={() => setPeeking(true)} />}
        {(!folded || peeking) &&
          (location.startsWith("/settings") ? (
            <SettingsNav />
          ) : (
            <Sidebar folded={folded} fold={() => setHidden(folded ? null : true)} />
          ))}
        {!folded && resizer}
      </div>
      <button
        type="button"
        className="scrim"
        aria-label={tr("收起导航", "Collapse navigation")}
        onClick={() => setOpen(false)}
      />
      {phone && <BottomNav more={() => setOpen(true)} />}
      <main ref={pane}>
        <Offline />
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
          <Route path="/new">
            <NewIssue />
          </Route>
          <Route path="/issues/:tab?">
            {({ tab }) =>
              tab && /\d/.test(tab) ? (
                <TheseIssues key={tab} ids={tab} />
              ) : (
                <AllIssues key={tab} tab={tab} />
              )
            }
          </Route>
          <Route path="/my/:tab?">{({ tab }) => <MyIssues key={tab} tab={tab} />}</Route>
          <Route path="/search/:tab?">{({ tab }) => <SearchPage tab={tab} />}</Route>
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
          <Route path="/team/:key/view/:id">
            {({ key, id }) => <ViewPage key={id} id={id} team={key} />}
          </Route>
          <Route path="/team/:key/:tab?">
            {({ key, tab }) => <TeamPage key={`${key} ${tab}`} team={key} tab={tab} />}
          </Route>
          <Route path="/teams">
            <Teams />
          </Route>
          <Route path="/members/:kind?">{({ kind }) => <Members kind={kind} />}</Route>
          <Route path="/member/:handle/:tab?">
            {({ handle, tab }) => (
              <MemberProfile key={`${handle} ${tab}`} handle={handle} tab={tab} />
            )}
          </Route>
          <Route path="/documents">
            <Documents />
          </Route>
          <Route path="/document/:id">{({ id }) => <DocumentPage key={id} id={id} />}</Route>
          <Route path="/graphs">
            <Graphs />
          </Route>
          <Route path="/graph/:id/:tab?">
            {({ id, tab }) => <GraphPage key={id} id={id} tab={tab} />}
          </Route>
          <Route path="/node/:id">{({ id }) => <NodePage key={id} id={id} />}</Route>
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
          <Route path="/settings/guidance">
            <WorkspaceGuidance />
          </Route>
          <Route path="/settings/project/:key/guidance">
            {({ key }) => <ProjectGuidance key={key} project={key} />}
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
