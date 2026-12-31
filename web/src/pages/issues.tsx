import { Layers, Lock } from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { Link } from "wouter";
import type { Filter, View } from "../../../src/contract/index.ts";
import { useRead, write } from "../api.ts";
import { Avatar } from "../bits.tsx";
import { Browser, type Query } from "../browser.tsx";
import { DISPLAY, groupByOf } from "../display.tsx";
import { tr } from "../i18n.ts";
import { UNFINISHED } from "../names.ts";
import { Empty, Failed, PageHeader, Tabs } from "../ui.tsx";
import { DeleteViewButton, FavoriteButton } from "../views.tsx";
import { FavoriteProjectView } from "./projects.tsx";

const ALL: Query = {
  filter: { all: [UNFINISHED] },
  display: { ...DISPLAY, groupBy: { field: "phase" } },
};
export const AllIssues = () => (
  <Browser title={<h1>{tr("所有任务", "All issues")}</h1>} defaults={ALL} />
);

const MINE: Query = {
  filter: { all: [] },
  display: { ...DISPLAY, groupBy: { field: "phase" }, ended: "week" },
};
const MY_TABS = [
  { path: "assigned", name: tr("指派给我", "Assigned"), field: "assignee" },
  { path: "created", name: tr("我创建的", "Created"), field: "creator" },
  { path: "following", name: tr("我关注的", "Subscribed"), field: "follower" },
] as const;

export function MyIssues({ tab = "assigned" }: { tab?: string | undefined }) {
  const field = MY_TABS.find((t) => t.path === tab)?.field ?? "assignee";
  const scope = useMemo<Filter>(() => ({ field, op: "in", values: ["me"] }), [field]);
  return (
    <Browser
      title={<h1>{tr("我的任务", "My issues")}</h1>}
      tabs={
        <Tabs
          label={tr("我的任务", "My issues")}
          items={MY_TABS.map(({ path, name }) => ({ href: `/my/${path}`, name }))}
        />
      }
      scope={scope}
      defaults={MINE}
    />
  );
}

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

export function ViewPage({ id }: { id: string }) {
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
        title={<h1>{view.name}</h1>}
        defaults={defaults}
        scope={scope}
        view={view}
        actions={
          <>
            <Favorite view={view} />
            {view.owner && view.owner.id === me?.id && (
              <DeleteViewButton
                name={view.name}
                remove={() => write("view.delete", { view: id })}
              />
            )}
          </>
        }
      />
    </>
  );
}
