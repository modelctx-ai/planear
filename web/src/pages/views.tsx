import { Ellipsis, Layers, Lock, Plus, SearchX } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { Link } from "wouter";
import { navigate } from "wouter/use-browser-location";
import type { Filter, ProjectView, View } from "../../../src/contract/index.ts";
import { FavoriteButton } from "../common/favorites.tsx";
import { updateView, viewMenu } from "../common/views.tsx";
import { Browser, type Query } from "../issue/browser.tsx";
import { DISPLAY, groupByOf } from "../issue/display.tsx";
import { read, useRead } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { useVisited } from "../lib/recent.ts";
import { ProjectBrowser } from "../project/browser.tsx";
import { ProjectChip } from "../project/chip.tsx";
import { ProjectTabs, ProjectTitle } from "../project/header.tsx";
import { queryOf } from "../project/query.ts";
import { TeamTabs, TeamTitle } from "../team/header.tsx";
import { Avatar } from "../ui/bits.tsx";
import { IconButton, Inline } from "../ui/controls.tsx";
import { type Look, LookButton, ObjectIcon } from "../ui/object-icon.tsx";
import { attempt, type MenuItem, showMenu } from "../ui/overlay.tsx";
import { Empty, Loading, PageHeader, Tabs } from "../ui/page.tsx";

export function ViewsPage({ tab }: { tab?: string | undefined }) {
  const { data: views = [], error, isPending } = useRead("view.list", {});
  const { data: projectViews } = useRead("project_view.list", {});
  const create = () => navigate(tab === "projects" ? "/projects?save" : "/issues?save");
  return (
    <>
      <PageHeader
        title={<h1>{tr("视图", "Views")}</h1>}
        actions={
          <button type="button" className="quiet" onClick={create}>
            <Plus /> {tr("新建视图", "New view")}
          </button>
        }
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
        ? projectViews?.map((view) => (
            <ViewRow key={view.id} href={`/projects/${view.id}`} view={view}>
              <FavoriteButton row kind="project_view" id={view.id} />
            </ViewRow>
          ))
        : views.map((view) => (
            <ViewRow key={view.id} href={`/view/${view.id}`} view={view}>
              {view.projects.map((id) => (
                <ProjectChip key={id} id={id} />
              ))}
              <FavoriteButton row kind="view" id={view.id} />
            </ViewRow>
          ))}
      {tab === "projects" && projectViews?.length === 0 && (
        <Empty icon={<Layers />} action={{ name: tr("新建视图", "New view"), run: create }}>
          {tr("没有视图", "No views")}
        </Empty>
      )}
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

type Title = Parameters<typeof updateView>[1];

/** 图标、名称与星标。只有创建者能改图标和名称。 */
function ViewTitle({
  kind,
  view,
  latest,
}: {
  kind: "view" | "project_view";
  view: Title;
  /** 连着改图标和颜色时，版本已经变了。 */
  latest: () => Promise<Title>;
}) {
  const { data: me } = useRead("member.me", {});
  const own = view.owner?.id === me?.id;
  const save = async (change: Look & { name?: string }) => updateView(kind, await latest(), change);
  return (
    <>
      {own ? (
        <LookButton kind="view" of={view} save={(look) => attempt(() => save(look))} />
      ) : (
        <ObjectIcon kind="view" of={view} />
      )}
      <h1>
        {own ? (
          <Inline
            label={tr("名称", "Name")}
            value={view.name}
            required
            save={(name) => save({ name })}
          />
        ) : (
          view.name
        )}
      </h1>
      <FavoriteButton kind={kind} id={view.id} />
    </>
  );
}

/** project 为空时是工作空间的视图，否则显示在该项目的页签中。 */
export function ViewPage({
  id,
  project,
  team: teamKey,
}: {
  id: string;
  /** 在哪个项目或团队的页签里打开。 */
  project?: string;
  team?: string;
}) {
  const { data: teams } = useRead("team.list", {});
  const team = teams?.find(({ key }) => key === teamKey);
  const base = project ? `/project/${project}` : teamKey ? `/team/${teamKey}` : "";
  const { data: view, error } = useRead("view.get", { view: id });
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
      href: `${base}/view/${id}`,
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
          ) : team ? (
            <TeamTitle team={team} />
          ) : (
            <ViewTitle kind="view" view={view} latest={() => read("view.get", { view: id })} />
          )
        }
        {...(team && { tabs: <TeamTabs team={team} /> })}
        {...(project && { project, tabs: <ProjectTabs project={project} /> })}
        defaults={defaults}
        scope={scope}
        view={view}
        more={async (anchor) => {
          const pathOf = (key: string) => `${base}/view/${key}`;
          const back = project ? `${base}/issues` : base || "/views";
          const { items } = await viewMenu("view", view, { pathOf, back }, anchor);
          // 复制链接在列表自己的菜单里，带上没保存的条件。
          return (items as MenuItem[]).filter(({ key }) => key !== "link");
        }}
      />
    </>
  );
}
export function ProjectViewPage({ id }: { id: string }) {
  const { data: views, error } = useRead("project_view.list", {});
  const view = views?.find((v) => v.id === id);
  if (!view)
    return views ? (
      <Empty icon={<SearchX />}>{tr("没有这个视图", "View not found")}</Empty>
    ) : (
      <Loading error={error} page />
    );
  return <SavedView key={view.version} view={view} />;
}

function SavedView({ view }: { view: ProjectView }) {
  const saved = queryOf(view);
  const [query, setQuery] = useState(saved);
  return (
    <ProjectBrowser
      title={
        <ViewTitle
          kind="project_view"
          view={view}
          latest={async () =>
            (await read("project_view.list", {})).find((v) => v.id === view.id) ?? view
          }
        />
      }
      query={query}
      changed={JSON.stringify(query) !== JSON.stringify(saved)}
      setQuery={setQuery}
      revert={() => setQuery(saved)}
      view={view}
      actions={
        <IconButton
          label={tr("更多操作", "More actions")}
          onClick={({ currentTarget: anchor }) =>
            void showMenu(
              viewMenu(
                "project_view",
                view,
                { pathOf: (id) => `/projects/${id}`, back: "/views/projects" },
                anchor,
              ),
              anchor,
            )
          }
        >
          <Ellipsis />
        </IconButton>
      }
    />
  );
}
