import { Lock } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { Link } from "wouter";
import type { Filter, ProjectView, View } from "../../../src/contract/index.ts";
import { FavoriteButton } from "../common/favorites.tsx";
import { DeleteViewButton } from "../common/views.tsx";
import { Browser, type Query } from "../issue/browser.tsx";
import { DISPLAY, groupByOf } from "../issue/display.tsx";
import { read, useRead, write } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { useVisited } from "../lib/recent.ts";
import { ProjectBrowser } from "../project/browser.tsx";
import { ProjectTabs, ProjectTitle } from "../project/header.tsx";
import { queryOf } from "../project/query.ts";
import { Avatar } from "../ui/bits.tsx";
import { type Look, LookButton, ObjectIcon } from "../ui/object-icon.tsx";
import { attempt } from "../ui/overlay.tsx";
import { Empty, Loading, PageHeader, Tabs } from "../ui/page.tsx";

export function ViewsPage({ tab }: { tab?: string | undefined }) {
  const { data: views = [], error, isPending } = useRead("view.list", {});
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
      <Loading error={error} done={!isPending} />
      {tab === "projects"
        ? projectViews.map((view) => (
            <ViewRow key={view.id} href={`/projects/${view.id}`} view={view}>
              <FavoriteButton row kind="project_view" id={view.id} />
            </ViewRow>
          ))
        : views.map((view) => (
            <ViewRow key={view.id} href={`/view/${view.id}`} view={view}>
              {view.projects.map((id) => (
                <span key={id} className="project-key">
                  {projects.find((p) => p.id === id)?.key}
                </span>
              ))}
              <FavoriteButton row kind="view" id={view.id} />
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
  view: Pick<View, "name" | "icon" | "color" | "owner" | "visibility">;
  children: ReactNode;
}) => (
  <div className="row">
    <ObjectIcon kind="view" of={view} />
    <Link href={href} className="row-title truncate">
      {view.name}
    </Link>
    <span className="grow" />
    {view.owner && view.visibility === "private" && <Lock className="muted" />}
    {view.owner && <Avatar member={view.owner} />}
    {children}
  </div>
);

/** 图标、名称与星标。只有创建者能改图标。 */
function ViewTitle({
  kind,
  view,
  save,
}: {
  kind: "view" | "project_view";
  view: Pick<View, "id" | "name" | "icon" | "color" | "owner">;
  save: (look: Look) => Promise<unknown>;
}) {
  const { data: me } = useRead("member.me", {});
  return (
    <>
      {view.owner && view.owner.id === me?.id ? (
        <LookButton kind="view" of={view} save={(look) => attempt(() => save(look))} />
      ) : (
        <ObjectIcon kind="view" of={view} />
      )}
      <h1>{view.name}</h1>
      <FavoriteButton kind={kind} id={view.id} />
    </>
  );
}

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
  if (!view) return <Loading error={error} page />;
  const broken = view.problems.filter((p) => p.kind === "invalid");
  return (
    <>
      {broken.map((p) => (
        <p key={p.message} className="empty error">
          {p.message}
        </p>
      ))}
      <Browser
        title={
          project ? (
            <ProjectTitle project={project} />
          ) : (
            <ViewTitle
              kind="view"
              view={view}
              save={async (look) => {
                const { version } = await read("view.get", { view: id });
                await write("view.update", { view: id, version, ...look });
              }}
            />
          )
        }
        {...(project && { project, tabs: <ProjectTabs project={project} /> })}
        defaults={defaults}
        scope={scope}
        view={view}
        actions={
          view.owner &&
          view.owner.id === me?.id && (
            <DeleteViewButton
              name={view.name}
              back={project ? `/project/${project}/issues` : "/views"}
              remove={() => write("view.delete", { view: id })}
            />
          )
        }
      />
    </>
  );
}
export function ProjectViewPage({ id }: { id: string }) {
  const { data: views, error } = useRead("project_view.list", {});
  const view = views?.find((v) => v.id === id);
  if (!view)
    return views ? (
      <Empty>{tr("没有这个视图", "View not found")}</Empty>
    ) : (
      <Loading error={error} page />
    );
  return <SavedView key={view.version} view={view} />;
}

function SavedView({ view }: { view: ProjectView }) {
  const { data: me } = useRead("member.me", {});
  const saved = queryOf(view);
  const [query, setQuery] = useState(saved);
  return (
    <ProjectBrowser
      title={
        <ViewTitle
          kind="project_view"
          view={view}
          save={async (look) => {
            const views = await read("project_view.list", {});
            const version = views.find((v) => v.id === view.id)?.version ?? view.version;
            await write("project_view.update", { view: view.id, version, ...look });
          }}
        />
      }
      query={query}
      changed={JSON.stringify(query) !== JSON.stringify(saved)}
      setQuery={setQuery}
      view={view}
      actions={
        view.owner.id === me?.id && (
          <DeleteViewButton
            name={view.name}
            back="/views/projects"
            remove={() => write("project_view.delete", { view: view.id })}
          />
        )
      }
    />
  );
}
