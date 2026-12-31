import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChartGantt, Columns3, List, ListFilter, Plus, Save, X } from "lucide-react";
import { type CSSProperties, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { navigate } from "wouter/use-browser-location";
import type {
  EndedRange,
  Priority,
  Project,
  ProjectDisplay,
  ProjectFilter,
  ProjectHealth,
  ProjectProperty,
  ProjectState,
  ProjectView,
  Team,
} from "../../../src/contract/index.ts";
import { createProject } from "../actions.tsx";
import { read, useRead, write } from "../api.ts";
import {
  Avatar,
  Dot,
  dateOf,
  HealthIcon,
  LabelChip,
  labelColor,
  PriorityIcon,
  Ring,
  StateIcon,
  TeamIcon,
  Time,
} from "../bits.tsx";
import {
  Chips,
  Choice,
  DisplayPanel,
  endedSince,
  Segments,
  SortChoice,
  Switch,
} from "../display.tsx";
import {
  fieldItems,
  fieldKey,
  openFieldMenu,
  PROJECT_FIELDS,
  type ProjectField,
  setField,
} from "../fields.tsx";
import { plural, REGION, tr } from "../i18n.ts";
import { ENDED, HEALTH, PRIORITIES, PROJECT_STATES } from "../names.ts";
import { attempt, Empty, Failed, IconButton, type MenuItem, openMenu, PageHeader } from "../ui.tsx";
import { DeleteViewButton, FavoriteButton, openSaveViewMenu } from "../views.tsx";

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
const PROPERTIES = {
  identifier: tr("短码", "Identifier"),
  progress: tr("现状", "Latest update"),
  health: tr("健康度", "Health"),
  priority: tr("优先级", "Priority"),
  lead: tr("负责人", "Lead"),
  team: tr("团队", "Team"),
  labels: tr("标签", "Labels"),
  startDate: tr("开始日期", "Start date"),
  targetDate: tr("目标日期", "Target date"),
  issues: tr("任务", "Issues"),
  state: tr("状态", "Status"),
  updated: tr("最近修改", "Updated"),
} as const satisfies Record<ProjectProperty, string>;
type Property = ProjectProperty;

type Display = Omit<ProjectDisplay, "properties"> & { properties: Property[] };
interface Query {
  filter: ProjectFilter;
  display: Display;
}
const NO_FILTER: ProjectFilter = {
  state: [],
  health: [],
  priority: [],
  lead: [],
  team: [],
  label: [],
};
const DEFAULT: Display = {
  layout: "list",
  groupBy: null,
  sort: null,
  ended: "all",
  emptyGroups: false,
  properties: ["health", "priority", "lead", "targetDate", "issues", "state"],
};
const queryOf = (view: Pick<ProjectView, "filter" | "display">): Query => ({
  filter: view.filter,
  display: { ...view.display, properties: view.display.properties ?? DEFAULT.properties },
});

const STORED = "projects-display";
/** 没有存成视图的条件与显示选项留在本浏览器，下次打开沿用。 */
function stored(): Query {
  try {
    const { filter, ...display } = JSON.parse(localStorage.getItem(STORED) ?? "{}");
    const own = Object.entries(filter ?? {}).map(([field, keys]) => [
      field,
      (keys as string[]).map((key) => key || "none"),
    ]);
    return {
      filter: { ...NO_FILTER, ...Object.fromEntries(own) },
      display: { ...DEFAULT, ...display },
    };
  } catch {
    return { filter: NO_FILTER, display: DEFAULT };
  }
}

type Update = (patch: { filter?: ProjectFilter } & Partial<Display>) => void;

const STATES = ["active", "planned", "paused", "completed", "canceled"];
const ratio = ({ completion: { done, total } }: Project) => (total ? done / total : 0);

function compare(a: Project, b: Project, sort: Display["sort"]): number {
  const byName = a.name.localeCompare(b.name, REGION);
  if (!sort) return STATES.indexOf(a.state) - STATES.indexOf(b.state) || byName;
  const sign = sort.direction === "asc" ? 1 : -1;
  if (sort.field === "name") return byName * sign;
  if (sort.field === "completion") return (ratio(a) - ratio(b)) * sign || byName;
  if (sort.field === "priority") {
    const rank = (p: Project) => -Object.keys(PRIORITIES).indexOf(p.priority);
    return (rank(a) - rank(b)) * sign || byName;
  }
  const [x, y] = [a[sort.field], b[sort.field]];
  // 没有日期的总在最后。
  if (!x || !y) return Number(!x) - Number(!y) || byName;
  return x.localeCompare(y) * sign || byName;
}

const isShown = ({ endedAt }: Project, { ended }: Display) =>
  !endedAt || ended === "all" || (ended !== "none" && endedAt >= endedSince(ended));

interface Group {
  key: string;
  projects: Project[];
}
const FIXED: Partial<Record<ProjectField, string[]>> = {
  state: STATES,
  health: ["on_track", "at_risk", "off_track", ""],
  priority: Object.keys(PRIORITIES),
};
function groupsOf(projects: Project[], field: ProjectField | null, empty: boolean): Group[] {
  if (!field) return [{ key: "", projects }];
  const byKey = Map.groupBy(projects, (project) => fieldKey(project, field));
  const keys = FIXED[field] ?? [...byKey.keys()].toSorted((a, b) => Number(!a) - Number(!b));
  return keys.flatMap((key) => {
    const own = byKey.get(key) ?? [];
    return own.length || empty ? [{ key, projects: own }] : [];
  });
}

export function ProjectsPage() {
  const [query, setQuery] = useState(stored);
  return (
    <ProjectBrowser
      title={<h1>{tr("项目", "Projects")}</h1>}
      query={query}
      changed={JSON.stringify(query) !== JSON.stringify({ filter: NO_FILTER, display: DEFAULT })}
      setQuery={(next) => {
        localStorage.setItem(STORED, JSON.stringify({ ...next.display, filter: next.filter }));
        setQuery(next);
      }}
    />
  );
}

export function TeamProjects({
  team,
  ...header
}: {
  team: Team;
  title: ReactNode;
  tabs: ReactNode;
}) {
  const [query, setQuery] = useState<Query>({ filter: NO_FILTER, display: DEFAULT });
  return <ProjectBrowser {...header} query={query} setQuery={setQuery} team={team} />;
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
              remove={() => write("project_view.delete", { view: view.id })}
            />
          )}
        </>
      }
    />
  );
}

export const FavoriteProjectView = ({ view }: { view: ProjectView }) => (
  <FavoriteButton
    favorite={view.favorite}
    save={(favorite) => write("project_view.favorite", { view: view.id, favorite })}
  />
);

const openSaveMenu = ({ filter, display }: Query, view: ProjectView | undefined, anchor: Element) =>
  openSaveViewMenu({
    anchor,
    view,
    create: async (fields) => {
      const { view: saved } = await write("project_view.create", { ...fields, filter, display });
      navigate(`/projects/${saved.id}`);
    },
    update: () =>
      view
        ? write("project_view.update", { view: view.id, version: view.version, filter, display })
        : Promise.resolve(),
  });

function ProjectBrowser({
  title,
  tabs,
  query,
  changed = false,
  setQuery,
  view,
  team,
  actions,
}: {
  title: ReactNode;
  tabs?: ReactNode;
  query: Query;
  /** 与默认或已保存的不同，可以存成视图。 */
  changed?: boolean;
  setQuery: (query: Query) => void;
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
        title={title}
        tabs={tabs}
        actions={
          actions ?? (
            <button type="button" className="quiet" onClick={() => createProject(team)}>
              <Plus /> {tr("新建项目", "New project")}
            </button>
          )
        }
        tools={
          <>
            {changed && (
              <IconButton
                label={tr("保存视图", "Save view")}
                onClick={(event) => openSaveMenu(query, view, event.currentTarget)}
              >
                <Save />
              </IconButton>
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
      <Failed error={error} />
      {projects?.length === 0 && <Empty>{tr("没有项目", "No projects")}</Empty>}
      {items.length > 0 && display.layout === "list" && (
        <ProjectTable groups={groups} groupBy={groupBy} shown={shown} />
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

const FILTERS = { ...PROJECT_FIELDS, label: tr("标签", "Labels") } as const;
type FilterField = keyof typeof FILTERS;

const openFilter = (filter: ProjectFilter, update: Update, anchor: Element) =>
  openMenu({
    anchor,
    placeholder: tr("筛选", "Filter"),
    items: (Object.keys(FILTERS) as FilterField[]).map((field) => ({
      key: field,
      label: FILTERS[field],
      run: () => void openFilterValues(field, filter, update, anchor),
    })),
  });

async function filterItems(field: FilterField): Promise<Omit<MenuItem, "run">[]> {
  if (field !== "label") {
    const items = await fieldItems(
      field,
      () => false,
      () => {},
    );
    return items.map((item) => ({ ...item, key: item.key || "none" }));
  }
  const labels = await read("label.list", {});
  return [
    { key: "none", label: tr("无标签", "No labels") },
    ...labels.map((label) => ({
      key: label.id,
      label: label.group ? `${label.group.name} / ${label.name}` : label.name,
      icon: <Dot color={labelColor(label)} />,
    })),
  ];
}

/** 选一个值后菜单立即重开，可继续勾选。取值只读一次，否则读取期间按下的 Esc 会失效。 */
const openFilterValues = (
  field: FilterField,
  filter: ProjectFilter,
  update: Update,
  anchor: Element,
) =>
  attempt(async () => {
    const items = await filterItems(field);
    const show = (current: ProjectFilter) => {
      const chosen: string[] = current[field];
      openMenu({
        anchor,
        placeholder: FILTERS[field],
        items: items.map((item) => ({
          ...item,
          selected: chosen.includes(item.key),
          run: () => {
            const keys = chosen.includes(item.key)
              ? chosen.filter((key) => key !== item.key)
              : [...chosen, item.key];
            const next = { ...current, [field]: keys };
            update({ filter: next });
            show(next);
          },
        })),
      });
    };
    show(filter);
  });

function ProjectFilters({ filter, update }: { filter: ProjectFilter; update: Update }) {
  const { data: members = [] } = useRead("member.list", {});
  const { data: teams = [] } = useRead("team.list", {});
  const { data: labels = [] } = useRead("label.list", {});
  const chosen = (Object.keys(FILTERS) as FilterField[]).filter((field) => filter[field].length);
  if (!chosen.length) return null;
  const nameOf = (field: FilterField, key: string) => {
    const own = { lead: members, team: teams, label: labels }[field as "lead"];
    if (key === "me") return tr("我", "Me");
    if (!own) return valueName(field as Fixed, key);
    return key === "none" ? tr("无", "None") : (own.find((item) => item.id === key)?.name ?? key);
  };
  return (
    <div className="filters">
      <ul aria-label={tr("筛选条件", "Filters")}>
        {chosen.map((field) => (
          <li key={field}>
            <div className="condition">
              <span className="part">{FILTERS[field]}</span>
              <button
                type="button"
                className="part"
                onClick={(event) =>
                  void openFilterValues(field, filter, update, event.currentTarget)
                }
              >
                {filter[field].map((key) => nameOf(field, key)).join(tr("、", ", "))}
              </button>
              <IconButton
                label={tr("移除条件", "Remove condition")}
                onClick={() => update({ filter: { ...filter, [field]: [] } })}
              >
                <X />
              </IconButton>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

type Fixed = "state" | "health" | "priority";
function valueName(field: Fixed, key: string) {
  if (field === "state") return PROJECT_STATES[key as ProjectState];
  if (field === "priority") return PRIORITIES[key as Priority];
  return HEALTH[key as ProjectHealth] ?? tr("未填写", "Not set");
}

function GroupTitle({ group, field }: { group: Group; field: ProjectField }) {
  const { data: teams } = useRead("team.list", {}, field === "team");
  const [first] = group.projects;
  // 空组没有项目可取，固定取值的属性由 key 得出，空团队从目录中查。
  const lead = first?.lead ?? null;
  const team = first?.team ?? teams?.find((t) => t.id === group.key) ?? null;
  const value = { [field]: group.key || null, lead, team } as unknown as Pick<
    Project,
    ProjectField
  >;
  const name =
    field === "lead"
      ? (lead?.name ?? tr("无负责人", "No lead"))
      : field === "team"
        ? (team?.name ?? tr("无团队", "No team"))
        : valueName(field, group.key);
  return (
    <>
      <FieldIcon project={value} field={field} />
      {name}
      <span className="count">{group.projects.length}</span>
    </>
  );
}

function FieldIcon({
  project,
  field,
}: {
  project: Pick<Project, ProjectField>;
  field: ProjectField;
}) {
  if (field === "state") return <StateIcon state={project.state} />;
  if (field === "health") return <HealthIcon health={project.health} />;
  if (field === "priority") return <PriorityIcon priority={project.priority} />;
  if (field === "team") return <TeamIcon team={project.team} />;
  return <Avatar member={project.lead} />;
}

/** 点击即改的属性。 */
const FieldButton = ({ project, field }: { project: Project; field: ProjectField }) => (
  <button
    type="button"
    className="bare"
    onClick={(event) => void openFieldMenu(project, field, event.currentTarget)}
  >
    <FieldIcon project={project} field={field} />
  </button>
);

function Cell({ project, name }: { project: Project; name: Property }) {
  switch (name) {
    case "identifier":
      return <span className="identifier">{project.key}</span>;
    case "progress":
      return <span className="muted">{project.progress}</span>;
    case "health":
    case "priority":
    case "lead":
    case "team":
      return <FieldButton project={project} field={name} />;
    case "labels":
      return (
        <span className="cell">
          {project.labels.map((label) => (
            <LabelChip key={label.id} label={label} />
          ))}
        </span>
      );
    case "state":
      return (
        <span className="cell">
          <FieldButton project={project} field="state" />
          <span className="ratio">{Math.floor(ratio(project) * 100)}%</span>
        </span>
      );
    case "issues":
      return <span className="ratio">{project.completion.total}</span>;
    case "startDate":
    case "targetDate": {
      const date = project[name];
      return date && <Time at={date} date />;
    }
    case "updated":
      return <Time at={project.updatedAt} />;
  }
}

function ProjectTable({
  groups,
  groupBy,
  shown,
}: {
  groups: Group[];
  groupBy: ProjectField | null;
  shown: ReadonlySet<string>;
}) {
  const columns = (Object.keys(PROPERTIES) as Property[]).filter((name) => shown.has(name));
  return (
    <div className="table projects">
      <table>
        <thead>
          <tr>
            {[tr("名称", "Name"), ...columns.map((name) => PROPERTIES[name])].map((name) => (
              <th key={name} scope="col">
                {name}
              </th>
            ))}
          </tr>
        </thead>
        {groups.map((group) => (
          <tbody key={group.key}>
            {groupBy && (
              <tr className="group-row">
                <th colSpan={columns.length + 1} scope="rowgroup">
                  <span className="group">
                    <GroupTitle group={group} field={groupBy} />
                  </span>
                </th>
              </tr>
            )}
            {group.projects.map((project) => (
              <tr key={project.id} data-project={project.key}>
                <td>
                  <Link href={`/project/${project.key}`} className="truncate cell-title">
                    {project.name}
                  </Link>
                </td>
                {columns.map((name) => (
                  <td key={name}>
                    <Cell project={project} name={name} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}

function ProjectBoard({
  groups,
  groupBy,
  shown,
}: {
  groups: Group[];
  groupBy: ProjectField;
  shown: ReadonlySet<string>;
}) {
  const [dragging, setDragging] = useState<Project | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const details = (["identifier", "labels", "issues", "targetDate"] as const).filter((n) =>
    shown.has(n),
  );
  return (
    <div className="board">
      {groups.map((group) => (
        // biome-ignore lint/a11y/noStaticElementInteractions: 键盘用户在卡片上改同一属性
        <section
          key={group.key}
          className={dragging && over === group.key ? "column over" : "column"}
          onDragOver={(event) => {
            if (!dragging || fieldKey(dragging, groupBy) === group.key) return;
            event.preventDefault();
            setOver(group.key);
          }}
          onDrop={(event) => {
            event.preventDefault();
            if (dragging) void setField(dragging, groupBy, group.key);
            setDragging(null);
          }}
        >
          <h2 className="group">
            <GroupTitle group={group} field={groupBy} />
          </h2>
          <div className="cards">
            {group.projects.map((project) => (
              <article
                key={project.id}
                className="card"
                data-project={project.key}
                draggable
                onDragStart={(event) => {
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData("text/plain", project.key);
                  setDragging(project);
                  setOver(null);
                }}
                onDragEnd={() => setDragging(null)}
              >
                <Link href={`/project/${project.key}`} draggable={false} className="card-title">
                  {project.name}
                </Link>
                {shown.has("progress") && project.progress && (
                  <p className="muted">{project.progress}</p>
                )}
                <div className="card-bottom">
                  {(Object.keys(PROJECT_FIELDS) as ProjectField[])
                    .filter((field) => shown.has(field) || field === groupBy)
                    .map((field) => (
                      <FieldButton key={field} project={project} field={field} />
                    ))}
                  <span className="grow" />
                  {details.map((name) =>
                    name === "issues" ? (
                      <span key={name} className="chip sub-issues">
                        <Ring {...project.completion} />
                        {project.completion.done}/{project.completion.total}
                      </span>
                    ) : (
                      <Cell key={name} project={project} name={name} />
                    ),
                  )}
                </div>
              </article>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

const DAY = 86_400_000;
const DAY_WIDTH = 5;
/** 与 .timeline-name 的宽度一致。 */
const NAME_WIDTH = 220;

/** 从开始日期（没有则为创建日期）到目标日期。没有目标日期的画到结束或今天，仍在进行的右侧不封口。 */
function Timeline({ groups, groupBy }: { groups: Group[]; groupBy: ProjectField | null }) {
  const at = (date: string) => Date.parse(`${date.slice(0, 10)}T00:00:00`);
  const today = at(dateOf(new Date()));
  const spanOf = (project: Project) => {
    const from = at(project.startDate ?? project.createdAt);
    const end = project.targetDate ?? project.endedAt;
    const to = end ? at(end) : today;
    return { from, to: Math.max(from, to) };
  };
  const spans = groups.flatMap((group) => group.projects.map(spanOf));
  const first = new Date(Math.min(today, ...spans.map((s) => s.from)));
  const last = new Date(Math.max(today, ...spans.map((s) => s.to)));
  const months: Date[] = [];
  const cursor = new Date(first.getFullYear(), first.getMonth(), 1);
  // 至少画满半年，日期都很近时也看得出先后。
  while (cursor <= last || months.length < 6) {
    months.push(new Date(cursor));
    cursor.setMonth(cursor.getMonth() + 1);
  }
  const start = months[0]?.getTime() ?? today;
  const x = (time: number) => Math.round((time - start) / DAY) * DAY_WIDTH;
  const width = x(cursor.getTime());
  const box = useRef<HTMLDivElement>(null);
  // 打开时停在今天附近；所有项目都早已到期时停在最后一个的末尾，不留一屏空白。
  const anchor = Math.min(x(today), x(Math.max(...spans.map((s) => s.to))));
  useLayoutEffect(() => {
    if (box.current) box.current.scrollLeft = anchor + NAME_WIDTH - box.current.clientWidth * 0.6;
  }, [anchor]);
  return (
    <div className="timeline" ref={box}>
      <div className="timeline-body" style={{ "--track": `${width}px` } as CSSProperties}>
        <div className="timeline-row head">
          <span className="timeline-name" />
          <div className="track">
            {months.map((month) => (
              <span key={month.getTime()} style={{ left: x(month.getTime()) }}>
                {month.toLocaleDateString(
                  REGION,
                  month.getMonth() === 0 ? { year: "numeric" } : { month: tr("long", "short") },
                )}
              </span>
            ))}
            <i className="today" style={{ left: x(today) }} />
          </div>
        </div>
        {groups.map((group) => (
          <section key={group.key}>
            {groupBy && (
              <h2 className="group">
                <GroupTitle group={group} field={groupBy} />
              </h2>
            )}
            {group.projects.map((project) => {
              const { from, to } = spanOf(project);
              return (
                <div key={project.id} className="timeline-row" data-project={project.key}>
                  <Link href={`/project/${project.key}`} className="timeline-name">
                    <StateIcon state={project.state} />
                    <span className="truncate">{project.name}</span>
                  </Link>
                  <div className="track">
                    <i className="today" style={{ left: x(today) }} />
                    <Link
                      href={`/project/${project.key}`}
                      className={project.targetDate || project.endedAt ? "span" : "span open"}
                      style={{ left: x(from), width: Math.max(DAY_WIDTH * 2, x(to) - x(from)) }}
                      title={tr(
                        `${dateOf(new Date(from))} 至 ${project.targetDate ?? (project.endedAt ? dateOf(new Date(project.endedAt)) : "未定")}`,
                        `${dateOf(new Date(from))} to ${project.targetDate ?? (project.endedAt ? dateOf(new Date(project.endedAt)) : "TBD")}`,
                      )}
                    >
                      <span style={{ width: `${ratio(project) * 100}%` }} />
                    </Link>
                  </div>
                </div>
              );
            })}
          </section>
        ))}
      </div>
    </div>
  );
}
