import { Layers, Lock, Star, Trash2 } from "lucide-react";
import { useMemo } from "react";
import { Link } from "wouter";
import { navigate } from "wouter/use-browser-location";
import type { Filter, View } from "../../../src/contract/index.ts";
import { useRead, write } from "../api.ts";
import { Avatar } from "../bits.tsx";
import { Browser, type Query } from "../browser.tsx";
import { DISPLAY, groupByOf } from "../display.tsx";
import { UNFINISHED } from "../names.ts";
import { attempt, Failed, IconButton, openMenu, PageHeader, Tabs } from "../ui.tsx";

const ALL: Query = {
  filter: { all: [UNFINISHED] },
  display: { ...DISPLAY, groupBy: { field: "phase" } },
};
export const AllIssues = () => <Browser title={<h1>所有任务</h1>} defaults={ALL} />;

const MINE: Query = {
  filter: { all: [] },
  display: { ...DISPLAY, groupBy: { field: "phase" }, ended: "week" },
};
const MY_TABS = [
  { path: "assigned", name: "指派给我", field: "assignee" },
  { path: "created", name: "我创建的", field: "creator" },
  { path: "following", name: "我关注的", field: "follower" },
] as const;

export function MyIssues({ tab = "assigned" }: { tab?: string | undefined }) {
  const field = MY_TABS.find((t) => t.path === tab)?.field ?? "assignee";
  const scope = useMemo<Filter>(() => ({ field, op: "in", values: ["me"] }), [field]);
  return (
    <Browser
      title={<h1>我的任务</h1>}
      tabs={
        <Tabs
          label="我的任务"
          items={MY_TABS.map(({ path, name }) => ({ href: `/my/${path}`, name }))}
        />
      }
      scope={scope}
      defaults={MINE}
    />
  );
}

export function ViewsPage() {
  const { data: views = [], error } = useRead("view.list", {});
  const { data: projects = [] } = useRead("project.list", {});
  return (
    <>
      <PageHeader title={<h1>视图</h1>} />
      <Failed error={error} />
      {views.map((view) => (
        <div key={view.id} className="row">
          <Layers className="muted" />
          <Link href={`/view/${view.id}`} className="row-title truncate">
            {view.name}
          </Link>
          <span className="grow" />
          {view.projects.map((id) => (
            <span key={id} className="project-key">
              {projects.find((p) => p.id === id)?.key}
            </span>
          ))}
          {view.owner && view.visibility === "private" && <Lock className="muted" />}
          {view.owner && <Avatar member={view.owner} />}
          <FavoriteButton view={view} />
        </div>
      ))}
    </>
  );
}

const FavoriteButton = ({ view }: { view: View }) => (
  <IconButton
    label={view.favorite ? "取消收藏" : "收藏"}
    pressed={view.favorite}
    onClick={() =>
      void attempt(() => write("view.favorite", { view: view.id, favorite: !view.favorite }))
    }
  >
    <Star />
  </IconButton>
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
            <FavoriteButton view={view} />
            {view.owner && view.owner.id === me?.id && (
              <IconButton
                label="删除视图"
                onClick={(event) =>
                  openMenu({
                    anchor: event.currentTarget,
                    placeholder: "删除视图",
                    items: [
                      {
                        key: "delete",
                        label: `删除“${view.name}”`,
                        run: () =>
                          void attempt(async () => {
                            navigate("/issues");
                            await write("view.delete", { view: id });
                          }),
                      },
                    ],
                  })
                }
              >
                <Trash2 />
              </IconButton>
            )}
          </>
        }
      />
    </>
  );
}
