import { Layers, Lock } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { Link } from "wouter";
import type { Filter, ProjectView, View } from "../../../src/contract/index.ts";
import { DeleteViewButton, FavoriteButton } from "../common/views.tsx";
import { Browser, type Query } from "../issue/browser.tsx";
import { DISPLAY, groupByOf } from "../issue/display.tsx";
import { useRead, write } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { useVisited } from "../lib/recent.ts";
import { ProjectBrowser } from "../project/browser.tsx";
import { ProjectTabs, ProjectTitle } from "../project/header.tsx";
import { queryOf } from "../project/query.ts";
import { Avatar } from "../ui/bits.tsx";
import { Empty, Failed, PageHeader, Tabs } from "../ui/page.tsx";

export function ViewsPage({ tab }: { tab?: string | undefined }) {
  const { data: views = [], error } = useRead("view.list", {});
  const { data: projectViews = [] } = useRead("project_view.list", {});
  const { data: projects = [] } = useRead("project.list", {});
  return (
    <>
      <PageHeader
        title={<h1>{tr("视图", "Views")}</h1>}
        tabs={
          <Tabs
            label={tr("视图", "Views")}
            items={[
              { href: "/views", name: tr("任务", "Issues"), exact: true },
              { href: "/views/projects", name: tr("项目", "Projects") },
            ]}
          />
        }
      />
      <Failed error={error} />
      {tab === "projects"
        ? projectViews.map((view) => (
            <ViewRow key={view.id} href={`/projects/${view.id}`} view={view}>
              <FavoriteProjectView view={view} />
            </ViewRow>
          ))
        : views.map((view) => (
            <ViewRow key={view.id} href={`/view/${view.id}`} view={view}>
              {view.projects.map((id) => (
                <span key={id} className="project-key">
                  {projects.find((p) => p.id === id)?.key}
                </span>
              ))}
              <Favorite view={view} />
            </ViewRow>
          ))}
      {tab === "projects" && !projectViews.length && <Empty>{tr("没有视图", "No views")}</Empty>}
    </>
  );
}

const ViewRow = ({
  href,
  view,
  children,
}: {
  href: string;
  view: Pick<View, "name" | "owner" | "visibility">;
  children: ReactNode;
}) => (
  <div className="row">
    <Layers className="muted" />
    <Link href={href} className="row-title truncate">
      {view.name}
    </Link>
    <span className="grow" />
    {view.owner && view.visibility === "private" && <Lock className="muted" />}
    {view.owner && <Avatar member={view.owner} />}
    {children}
  </div>
);

const Favorite = ({ view }: { view: View }) => (
  <FavoriteButton
    favorite={view.favorite}
    save={(favorite) => write("view.favorite", { view: view.id, favorite })}
  />
);

/** project 为空时是工作空间的视图，否则显示在该项目的页签中。 */
export function ViewPage({ id, project }: { id: string; project?: string }) {
  const { data: view, error } = useRead("view.get", { view: id });
  const { data: me } = useRead("member.me", {});
  const key = JSON.stringify(view && [view.filter, view.display, view.projects]);
  // 内容相同时保持引用，避免重新查询
  const { defaults, scope } = useMemo(() => {
    const display = view?.display ?? DISPLAY;
    const query: Query = {
      filter: view?.filter ?? { all: [] },
      display: {
        ...display,
        groupBy: groupByOf(display.groupBy),
        subGroupBy: groupByOf(display.subGroupBy),
      },
    };
    const range: Filter | undefined = view?.projects.length
      ? { field: "project", op: "in", values: view.projects }
      : undefined;
    return { defaults: query, scope: range };
  }, [key]);
  useVisited(
    view && {
      kind: "view",
      id,
      name: view.name,
      href: project ? `/project/${project}/view/${id}` : `/view/${id}`,
    },
  );
  if (!view) return <Failed error={error} />;
  const broken = view.problems.filter((p) => p.kind === "invalid");
  return (
    <>
      {broken.map((p) => (
        <p key={p.message} className="empty error">
          {p.message}
        </p>
      ))}
      <Browser
        title={project ? <ProjectTitle project={project} /> : <h1>{view.name}</h1>}
        {...(project && { project, tabs: <ProjectTabs project={project} /> })}
        defaults={defaults}
        scope={scope}
        view={view}
        actions={
          <>
            <Favorite view={view} />
            {view.owner && view.owner.id === me?.id && (
              <DeleteViewButton
                name={view.name}
                back={project ? `/project/${project}/issues` : "/views"}
                remove={() => write("view.delete", { view: id })}
              />
            )}
          </>
        }
      />
    </>
  );
}
export function ProjectViewPage({ id }: { id: string }) {
  const { data: views, error } = useRead("project_view.list", {});
  const view = views?.find((v) => v.id === id);
  if (!view)
    return views ? <Empty>{tr("没有这个视图", "View not found")}</Empty> : <Failed error={error} />;
  return <SavedView key={view.version} view={view} />;
}

function SavedView({ view }: { view: ProjectView }) {
  const { data: me } = useRead("member.me", {});
  const saved = queryOf(view);
  const [query, setQuery] = useState(saved);
  return (
    <ProjectBrowser
      title={<h1>{view.name}</h1>}
      query={query}
      changed={JSON.stringify(query) !== JSON.stringify(saved)}
      setQuery={setQuery}
      view={view}
      actions={
        <>
          <FavoriteProjectView view={view} />
          {view.owner.id === me?.id && (
            <DeleteViewButton
              name={view.name}
              back="/views/projects"
              remove={() => write("project_view.delete", { view: view.id })}
            />
          )}
        </>
      }
    />
  );
}

const FavoriteProjectView = ({ view }: { view: ProjectView }) => (
  <FavoriteButton
    favorite={view.favorite}
    save={(favorite) => write("project_view.favorite", { view: view.id, favorite })}
  />
);
