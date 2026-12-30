import { ChartGantt, Columns3, List, ListFilter, Plus, X } from "lucide-react";
import { type CSSProperties, useLayoutEffect, useRef, useState } from "react";
import { Link } from "wouter";
import type { EndedRange, Project, Sort } from "../../../src/contract/index.ts";
import { createProject } from "../actions.tsx";
import { useRead } from "../api.ts";
import { Avatar, dateOf, HealthIcon, PriorityIcon, Ring, StateIcon, Time } from "../bits.tsx";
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
import { ENDED, HEALTH, PRIORITIES, PROJECT_STATES } from "../names.ts";
import { attempt, Empty, Failed, IconButton, openMenu, PageHeader } from "../ui.tsx";

const LAYOUTS = {
  list: ["列表", <List key="list" />],
  board: ["看板", <Columns3 key="board" />],
  timeline: ["时间线", <ChartGantt key="timeline" />],
} as const;
const SORTS = {
  name: "名称",
  priority: "优先级",
  targetDate: "目标日期",
  startDate: "开始日期",
  updatedAt: "最近修改",
  createdAt: "创建时间",
  completion: "完成率",
} as const;
type SortField = keyof typeof SORTS;
const PROPERTIES = {
  identifier: "短码",
  progress: "现状",
  health: "健康度",
  priority: "优先级",
  lead: "负责人",
  startDate: "开始日期",
  targetDate: "目标日期",
  issues: "任务",
  state: "状态",
  updated: "最近修改",
} as const;
type Property = keyof typeof PROPERTIES;

interface Display {
  layout: keyof typeof LAYOUTS;
  groupBy: ProjectField | null;
  sort: { field: SortField; direction: Sort["direction"] } | null;
  ended: EndedRange;
  emptyGroups: boolean;
  properties: Property[];
  filter: Partial<Record<ProjectField, string[]>>;
}
const DEFAULT: Display = {
  layout: "list",
  groupBy: null,
  sort: null,
  ended: "all",
  emptyGroups: false,
  properties: ["health", "priority", "lead", "targetDate", "issues", "state"],
  filter: {},
};

const STORED = "projects-display";
/** 显示选项存在本浏览器，下次打开沿用。 */
function useDisplay() {
  const [display, setDisplay] = useState<Display>(() => {
    try {
      return { ...DEFAULT, ...JSON.parse(localStorage.getItem(STORED) ?? "{}") };
    } catch {
      return DEFAULT;
    }
  });
  const update = (patch: Partial<Display>) => {
    const next = { ...display, ...patch };
    localStorage.setItem(STORED, JSON.stringify(next));
    setDisplay(next);
  };
  return [display, update] as const;
}

const STATES = ["active", "planned", "paused", "completed", "canceled"];
const ratio = ({ completion: { done, total } }: Project) => (total ? done / total : 0);

function compare(a: Project, b: Project, sort: Display["sort"]): number {
  const byName = a.name.localeCompare(b.name, "zh-CN");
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

const isShown = (project: Project, { ended, filter }: Display) => {
  const matches = (Object.entries(filter) as [ProjectField, string[]][]).every(
    ([field, keys]) => !keys.length || keys.includes(fieldKey(project, field)),
  );
  if (!matches) return false;
  if (!project.endedAt || ended === "all") return true;
  return ended !== "none" && project.endedAt >= endedSince(ended);
};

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
  const { data: projects, error } = useRead("project.list", {});
  const [display, update] = useDisplay();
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
        title={<h1>项目</h1>}
        actions={
          <button type="button" className="quiet" onClick={createProject}>
            <Plus /> 新建项目
          </button>
        }
        tools={
          <>
            <IconButton
              label="筛选"
              onClick={(event) => openFilter(display, update, event.currentTarget)}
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
                label={board ? "列" : "分组"}
                value={groupBy ?? ""}
                options={[
                  ...(board ? [] : [["", "不分组"] as [string, string]]),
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
                label="已结束的项目"
                value={display.ended}
                options={Object.entries(ENDED)}
                onChange={(ended) => update({ ended: ended as EndedRange })}
              />
              {groupBy && !board && (
                <Switch
                  label="空分组"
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
      <ProjectFilters display={display} update={update} />
      <Failed error={error} />
      {projects?.length === 0 && <Empty>还没有项目</Empty>}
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
          {hidden} 个项目未显示
          <button
            type="button"
            className="quiet"
            onClick={() => update({ ended: "all", filter: {} })}
          >
            显示
          </button>
        </p>
      )}
    </>
  );
}

type Update = (patch: Partial<Display>) => void;

function openFilter(display: Display, update: Update, anchor: Element) {
  openMenu({
    anchor,
    placeholder: "筛选",
    items: (Object.keys(PROJECT_FIELDS) as ProjectField[]).map((field) => ({
      key: field,
      label: PROJECT_FIELDS[field],
      run: () => void openFilterValues(field, display.filter, update, anchor),
    })),
  });
}

/** 选一个值后菜单留着，可继续勾选。 */
const openFilterValues = (
  field: ProjectField,
  filter: Display["filter"],
  update: Update,
  anchor: Element,
) =>
  attempt(async () => {
    const chosen = filter[field] ?? [];
    const items = await fieldItems(
      field,
      (key) => chosen.includes(key),
      (key) => {
        const keys = chosen.includes(key) ? chosen.filter((k) => k !== key) : [...chosen, key];
        const next = { ...filter, [field]: keys };
        update({ filter: next });
        void openFilterValues(field, next, update, anchor);
      },
    );
    openMenu({ anchor, placeholder: PROJECT_FIELDS[field], items });
  });

function ProjectFilters({ display, update }: { display: Display; update: Update }) {
  const { data: members = [] } = useRead("member.list", {});
  const chosen = (Object.entries(display.filter) as [ProjectField, string[]][]).filter(
    ([, keys]) => keys.length,
  );
  if (!chosen.length) return null;
  return (
    <ul className="filters" aria-label="筛选条件">
      {chosen.map(([field, keys]) => (
        <li key={field}>
          <span className="part">{PROJECT_FIELDS[field]}</span>
          <button
            type="button"
            className="part"
            onClick={(event) =>
              void openFilterValues(field, display.filter, update, event.currentTarget)
            }
          >
            {keys.map((key) => valueName(field, key, members)).join("、")}
          </button>
          <IconButton
            label="移除条件"
            onClick={() => update({ filter: { ...display.filter, [field]: [] } })}
          >
            <X />
          </IconButton>
        </li>
      ))}
    </ul>
  );
}

function valueName(field: ProjectField, key: string, members: { id: string; name: string }[]) {
  if (field === "lead") return members.find((m) => m.id === key)?.name ?? "无负责人";
  if (!key) return "未填写";
  return { state: PROJECT_STATES, health: HEALTH, priority: PRIORITIES }[field][key as never];
}

function GroupTitle({ group, field }: { group: Group; field: ProjectField }) {
  const [first] = group.projects;
  return (
    <>
      <FieldIcon
        project={{ ...first, [field]: group.key || null } as Project}
        field={field}
        lead={first?.lead ?? null}
      />
      {valueName(field, group.key, first?.lead ? [first.lead] : [])}
      <span className="count">{group.projects.length}</span>
    </>
  );
}

function FieldIcon({
  project,
  field,
  lead = project.lead,
}: {
  project: Pick<Project, ProjectField>;
  field: ProjectField;
  lead?: Project["lead"];
}) {
  if (field === "state") return <StateIcon state={project.state} />;
  if (field === "health") return <HealthIcon health={project.health} />;
  if (field === "priority") return <PriorityIcon priority={project.priority} />;
  return <Avatar member={lead} />;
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
      return <FieldButton project={project} field={name} />;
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
            {["名称", ...columns.map((name) => PROPERTIES[name])].map((name) => (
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
  const details = (["identifier", "issues", "targetDate"] as const).filter((n) => shown.has(n));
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
                {month.getMonth() === 0 ? `${month.getFullYear()}年` : `${month.getMonth() + 1}月`}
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
                      title={`${dateOf(new Date(from))} 至 ${project.targetDate ?? (project.endedAt ? dateOf(new Date(project.endedAt)) : "未定")}`}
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
