import { SearchX } from "lucide-react";
import { useEffect } from "react";
import { Route, Switch } from "wouter";
import { navigate } from "wouter/use-browser-location";
import { tr } from "../lib/i18n.ts";
import { innerPath } from "../lib/links.ts";
import { issueAt } from "../lib/paths.ts";
import { ArchivePage } from "../pages/archive.tsx";
import { Discussions } from "../pages/discussions.tsx";
import { DocumentPage, Documents } from "../pages/documents.tsx";
import { Drafts } from "../pages/drafts.tsx";
import { GraphPage, Graphs, NodePage } from "../pages/graphs.tsx";
import { Home } from "../pages/home.tsx";
import { InboxPage } from "../pages/inbox.tsx";
import { IssuePage } from "../pages/issue.tsx";
import { AllIssues, MyIssues, TheseIssues } from "../pages/issues.tsx";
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
import { Empty } from "../ui/page.tsx";
import { NewIssue } from "./new-issue.tsx";

/** 任务以前的地址，写在正文和 Agent 的记录里的仍能打开。 */
function MovedIssue() {
  useEffect(() => {
    const path = innerPath(location.href);
    if (path) navigate(path, { replace: true });
  }, []);
  return null;
}

/** 地址与页面的对应。 */
export const Routes = () => (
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
        // 一条的是详情，几条的是只含它们的列表，其余是按阶段分的页签。
        tab && issueAt(`/issues/${tab}`) ? (
          <IssuePage key={tab} id={tab} />
        ) : tab?.includes(",") ? (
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
    <Route path="/projects/:view">{({ view }) => <ProjectViewPage key={view} id={view} />}</Route>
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
      {({ handle, tab }) => <MemberProfile key={`${handle} ${tab}`} handle={handle} tab={tab} />}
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
    <Route path="/issue/:id">
      <MovedIssue />
    </Route>
    <Route path="/project/:key">{({ key }) => <ProjectOverview key={key} project={key} />}</Route>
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
      <Empty icon={<SearchX />}>{tr("没有这个页面", "Page not found")}</Empty>
    </Route>
  </Switch>
);
