import { keepPreviousData } from "@tanstack/react-query";
import { Box, ChartGantt, Columns3, List, ListFilter, Plus } from "lucide-react";
import { type ReactNode, useState } from "react";
import { navigate } from "wouter/use-browser-location";
import type { EndedRange, ProjectDisplay, ProjectView, Team } from "../../../src/contract/index.ts";
import { SaveViewButtons, SaveViewForm } from "../common/views.tsx";
import { read, useQuery, useRead, write } from "../lib/api.ts";
import { plural, tr } from "../lib/i18n.ts";
import { ENDED } from "../lib/names.ts";
import {
  Chips,
  Choice,
  DisplayPanel,
  IconButton,
  Segments,
  SortChoice,
  Switch,
} from "../ui/controls.tsx";
import { useKeys } from "../ui/keys.ts";
import { attempt } from "../ui/overlay.tsx";
import { Empty, Loading, PageHeader } from "../ui/page.tsx";
import { ProjectBoard } from "./board.tsx";
import { createProject } from "./create.tsx";
import { PROJECT_FIELDS, type ProjectField } from "./fields.tsx";
import { openFilter, ProjectFilters } from "./filters.tsx";
import {
  compare,
  groupsOf,
  isShown,
  NO_FILTER,
  PROPERTIES,
  type ProjectQuery,
  type Update,
} from "./query.ts";
import { ProjectTable } from "./table.tsx";
import { Timeline } from "./timeline.tsx";

const LAYOUTS = {
  list: [tr("列表", "List"), <List key="list" />],
  board: [tr("看板", "Board"), <Columns3 key="board" />],
  timeline: [tr("时间线", "Timeline"), <ChartGantt key="timeline" />],
} as const;
const SORTS = {
  name: tr("名称", "Name"),
  priority: tr("优先级", "Priority"),
  targetDate: tr("目标日期", "Target date"),
  startDate: tr("开始日期", "Start date"),
  updatedAt: tr("最近修改", "Updated"),
  createdAt: tr("创建时间", "Created"),
  completion: tr("完成率", "Progress"),
} as const satisfies Record<NonNullable<ProjectDisplay["sort"]>["field"], string>;

export function ProjectBrowser({
  title,
  tabs,
  query,
  changed = false,
  setQuery,
  revert,
  view,
  team,
  actions,
}: {
  title: ReactNode;
  tabs?: ReactNode;
  query: ProjectQuery;
  /** 与默认或已保存的不同，可以存成视图。 */
  changed?: boolean;
  setQuery: (query: ProjectQuery) => void;
  /** 放弃未保存的改动，在视图里才有。 */
  revert?: () => void;
  view?: ProjectView;
  /** 只看该团队的项目。 */
  team?: Team;
  actions?: ReactNode;
}) {
  const { filter, display } = query;
  const update: Update = ({ filter: next = filter, ...patch }) =>
    setQuery({ filter: next, display: { ...display, ...patch } });
  const { data: projects, error } = useQuery({
    queryKey: ["project.list", { filter }],
    queryFn: () => read("project.list", { filter }),
    placeholderData: keepPreviousData,
    select: (all) => (team ? all.filter((p) => p.team?.id === team.id) : all),
  });
  const { data: me } = useRead("member.me", {});
  const own = Boolean(view && view.owner.id === me?.id);
  const [naming, setNaming] = useState(() => new URLSearchParams(location.search).has("save"));
  const save = () =>
    view &&
    void attempt(() =>
      write("project_view.update", { view: view.id, version: view.version, filter, display }),
    );
  useKeys({
    "alt+v": () => setNaming(true),
    "alt+s": () => changed && own && save(),
  });
  const board = display.layout === "board";
  const groupBy = display.groupBy ?? (board ? "state" : null);
  const items = (projects ?? [])
    .filter((project) => isShown(project, display))
    .toSorted((a, b) => compare(a, b, display.sort));
  const groups = groupsOf(items, groupBy, board || display.emptyGroups);
  const hidden = (projects?.length ?? 0) - items.length;
  const shown = new Set<string>(display.properties);

  return (
    <>
      <PageHeader
        title={
          naming ? (
            <SaveViewForm
              create={async (fields) => {
                const input = { ...fields, filter, display };
                const { view: saved } = await write("project_view.create", input);
                setNaming(false);
                navigate(`/projects/${saved.id}`);
              }}
              close={() => setNaming(false)}
            />
          ) : (
            title
          )
        }
        tabs={tabs}
        actions={
          naming
            ? null
            : (actions ?? (
                <button type="button" className="quiet" onClick={() => createProject(team)}>
                  <Plus /> {tr("新建项目", "New project")}
                </button>
              ))
        }
        tools={
          <>
            {changed && !naming && (
              <SaveViewButtons
                own={own}
                view={Boolean(view)}
                reset={() => revert?.()}
                save={() => setNaming(true)}
                update={save}
              />
            )}
            <IconButton
              label={tr("筛选", "Filter")}
              onClick={(event) => openFilter(filter, update, event.currentTarget)}
            >
              <ListFilter />
            </IconButton>
            <DisplayPanel>
              <Segments
                options={LAYOUTS}
                value={display.layout}
                onChange={(layout) => update({ layout })}
              />
              <Choice
                label={board ? tr("列", "Columns") : tr("分组", "Grouping")}
                value={groupBy ?? ""}
                options={[
                  ...(board ? [] : [["", tr("不分组", "No grouping")] as [string, string]]),
                  ...Object.entries(PROJECT_FIELDS),
                ]}
                onChange={(key) => update({ groupBy: (key || null) as ProjectField | null })}
              />
              <SortChoice
                names={SORTS}
                sort={display.sort ?? undefined}
                ascending={["name", "targetDate", "startDate"]}
                onChange={(sort) => update({ sort })}
              />
              <hr />
              <Choice
                label={tr("已结束的项目", "Completed projects")}
                value={display.ended}
                options={Object.entries(ENDED)}
                onChange={(ended) => update({ ended: ended as EndedRange })}
              />
              {groupBy && !board && (
                <Switch
                  label={tr("空分组", "Empty groups")}
                  checked={display.emptyGroups}
                  onChange={(emptyGroups) => update({ emptyGroups })}
                />
              )}
              <hr />
              <Chips
                names={PROPERTIES}
                chosen={shown}
                onChange={(properties) => update({ properties })}
              />
            </DisplayPanel>
          </>
        }
      />
      <ProjectFilters filter={filter} update={update} />
      <Loading error={error} done={projects !== undefined} />
      {projects?.length === 0 && (
        <Empty
          icon={<Box />}
          action={
            Object.values(filter).some((values) => values.length)
              ? { name: tr("清除筛选", "Clear filters"), run: () => update({ filter: NO_FILTER }) }
              : {
                  name: tr("新建项目", "New project"),
                  hint: "N P",
                  run: () => createProject(team),
                }
          }
        >
          {tr("没有项目", "No projects")}
        </Empty>
      )}
      {items.length > 0 && display.layout === "list" && (
        <ProjectTable
          groups={groups}
          groupBy={groupBy}
          shown={shown}
          sort={display.sort}
          setSort={(sort) => update({ sort })}
        />
      )}
      {items.length > 0 && display.layout === "timeline" && (
        <Timeline groups={groups} groupBy={groupBy} />
      )}
      {board && groupBy && projects && (
        <ProjectBoard groups={groups} groupBy={groupBy} shown={shown} />
      )}
      {hidden > 0 && (
        <p className="hidden-count">
          {tr(`${hidden} 个项目未显示`, `${plural(hidden, "project")} hidden`)}
          <button type="button" className="quiet" onClick={() => update({ ended: "all" })}>
            {tr("显示", "Show")}
          </button>
        </p>
      )}
    </>
  );
}
