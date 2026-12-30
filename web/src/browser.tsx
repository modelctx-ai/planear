import {
  ArrowDownUp,
  ChevronRight,
  Columns3,
  Group as GroupIcon,
  List,
  Plus,
  Save,
  Table2,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "wouter";
import { navigate } from "wouter/use-browser-location";
import type {
  Filter,
  GroupBy,
  Issue,
  Phase,
  Priority,
  Sort,
  View,
  ViewDisplay,
} from "../../src/contract/index.ts";
import {
  createIssue,
  moveTo,
  openAssigneeMenu,
  openLabelMenu,
  openPriorityMenu,
  openStatusMenu,
  updateIssue,
} from "./actions.tsx";
import { read, useIssues, useRead, write } from "./api.ts";
import {
  Avatar,
  Dot,
  LabelChip,
  labelColor,
  PhaseIcon,
  PriorityIcon,
  Signals,
  Time,
} from "./bits.tsx";
import { conditionsOf, FilterBar, FilterButton, filterOf, openFilterMenu } from "./filter.tsx";
import { GROUPS, PHASES, PRIORITIES, SORTS } from "./names.ts";
import { Due, IssueRow, issuePath } from "./row.tsx";
import {
  attempt,
  Dialog,
  Empty,
  Failed,
  IconButton,
  type MenuItem,
  openDialog,
  openMenu,
  textOf,
  useKeys,
} from "./ui.tsx";

type Layout = ViewDisplay["layout"];
const LAYOUTS: Record<Layout, [string, ReactNode]> = {
  list: ["列表", <List key="list" />],
  board: ["看板", <Columns3 key="board" />],
  table: ["表格", <Table2 key="table" />],
};

export interface Query {
  filter: Filter;
  display: Pick<ViewDisplay, "layout" | "groupBy" | "sort">;
}

/** 临时修改放在地址中，前进后退和分享都保留。与默认相同时不写。 */
function useQueryState(
  defaults: Query,
): [Query, (patch: { filter?: Filter } & Partial<Query["display"]>) => void, boolean] {
  const [params, setParams] = useSearchParams();
  const raw = params.get("q");
  const query = useMemo<Query>(() => {
    try {
      if (raw) return JSON.parse(raw);
    } catch {
      // 地址被改坏时用默认条件。
    }
    return defaults;
  }, [raw, defaults]);
  const update = ({
    filter = query.filter,
    ...display
  }: { filter?: Filter } & Partial<Query["display"]>) => {
    const next: Query = { filter, display: { ...query.display, ...display } };
    const same = JSON.stringify(next) === JSON.stringify(defaults);
    setParams(same ? {} : { q: JSON.stringify(next) }, { replace: true });
  };
  return [query, update, raw !== null];
}

export function Browser({
  title,
  scope,
  defaults,
  view,
  project,
  actions,
}: {
  title: ReactNode;
  /** 页面自身的范围，不在条件栏中显示。 */
  scope?: Filter | undefined;
  defaults: Query;
  view?: View;
  project?: string;
  actions?: ReactNode;
}) {
  const [{ filter, display }, update, changed] = useQueryState(defaults);
  const conditions = conditionsOf(filter);
  const edit = (next: Filter[]) => update({ filter: filterOf(next) });
  const full = scope ? filterOf([scope, filter]) : filter;
  const { items, total, error } = useIssues(full, display.sort);
  const { data: groupLabels } = useRead("label_group.list", {});

  const layouts = (Object.keys(LAYOUTS) as Layout[]).map((layout) => (
    <IconButton
      key={layout}
      label={LAYOUTS[layout][0]}
      pressed={display.layout === layout}
      onClick={() => update({ layout })}
    >
      {LAYOUTS[layout][1]}
    </IconButton>
  ));

  const groupItems: MenuItem[] = [
    {
      key: "none",
      label: "不分组",
      selected: !display.groupBy,
      run: () => update({ groupBy: null }),
    },
    ...(["phase", "status", "project", "assignee", "priority"] as const).map((field) => ({
      key: field,
      label: GROUPS[field],
      selected: display.groupBy?.field === field,
      run: () => update({ groupBy: { field } }),
    })),
    ...(groupLabels ?? []).map((g) => ({
      key: g.id,
      label: g.name,
      selected: display.groupBy?.labelGroup === g.id,
      run: () => update({ groupBy: { field: "label_group", labelGroup: g.id } }),
    })),
  ];
  const [sort] = display.sort;
  const sortItems: MenuItem[] = (Object.keys(SORTS) as Sort["field"][]).map((field) => ({
    key: field,
    label: SORTS[field],
    selected: sort?.field === field,
    ...(sort?.field === field && { hint: sort.direction === "asc" ? "升序" : "降序" }),
    run: () => {
      const direction =
        sort?.field === field
          ? sort.direction === "asc"
            ? "desc"
            : "asc"
          : field === "due" || field === "identifier"
            ? "asc"
            : "desc";
      update({ sort: [{ field, direction }] });
    },
  }));

  const filterButton = useRef<HTMLDivElement>(null);
  useKeys({ f: () => openFilterMenu(conditions, edit, filterButton.current) });

  return (
    <>
      <header className="page-header">
        {title}
        {actions}
        {!project && <span className="count">{total}</span>}
        <span className="grow" />
        <div className="toolbar" ref={filterButton}>
          <FilterButton conditions={conditions} edit={edit} />
          <IconButton
            label="分组"
            onClick={(e) =>
              openMenu({ anchor: e.currentTarget, placeholder: "分组", items: groupItems })
            }
          >
            <GroupIcon />
          </IconButton>
          <IconButton
            label="排序"
            onClick={(e) =>
              openMenu({ anchor: e.currentTarget, placeholder: "排序", items: sortItems })
            }
          >
            <ArrowDownUp />
          </IconButton>
          {changed && (
            <IconButton
              label="保存视图"
              onClick={(e) =>
                openSaveMenu({ filter, display }, e.currentTarget, view, scope && project)
              }
            >
              <Save />
            </IconButton>
          )}
          <span className="segmented">{layouts}</span>
        </div>
      </header>
      <FilterBar conditions={conditions} edit={edit} />
      <Failed error={error} />
      {!error && total === 0 && display.layout !== "board" && <Empty>没有任务</Empty>}
      {!error && (total !== undefined || items.length > 0) && (
        <Results items={items} filter={full} display={display} project={project} />
      )}
    </>
  );
}

function openSaveMenu(
  { filter, display }: Query,
  anchor: Element,
  view: View | undefined,
  project: string | undefined,
) {
  const body = { filter, display: { ...display, columns: view?.display.columns ?? [] } };
  const items: MenuItem[] = [
    {
      key: "new",
      label: view ? "另存为新视图" : "保存为视图",
      run: () =>
        openDialog(
          <Dialog
            title="保存视图"
            submit="保存"
            onSubmit={async (form) => {
              const projects = view?.projects ?? (project ? [project] : []);
              const { view: saved } = await write("view.create", {
                ...body,
                projects,
                name: textOf(form, "name"),
                visibility: form.has("shared") ? "shared" : "private",
              });
              navigate(`/view/${saved.id}`);
            }}
          >
            <input name="name" required data-focus aria-label="名称" placeholder="名称" />
            <label className="check">
              <input type="checkbox" name="shared" /> 共享
            </label>
          </Dialog>,
        ),
    },
  ];
  if (!view?.owner) return openMenu({ anchor, placeholder: "保存视图", items });
  void attempt(async () => {
    const me = await read("member.me", {});
    if (view.owner?.id === me.id) {
      items.unshift({
        key: "update",
        label: `更新“${view.name}”`,
        run: () =>
          void attempt(async () => {
            await write("view.update", { view: view.id, version: view.version, ...body });
            navigate(`/view/${view.id}`, { replace: true });
          }),
      });
    }
    openMenu({ anchor, placeholder: "保存视图", items });
  });
}

/* 分组 */

interface Section {
  key: string | null;
  name: string;
  count: number;
  items: Issue[];
}

function keysOf(issue: Issue, { field, labelGroup }: GroupBy): (string | null)[] {
  switch (field) {
    case "project":
      return [issue.projectId];
    case "phase":
      return [issue.phase];
    case "status":
      return [issue.status.id];
    case "assignee":
      return [issue.assignee?.id ?? null];
    case "priority":
      return [issue.priority];
    case "label_group": {
      const ids = issue.labels.filter((l) => l.group?.id === labelGroup).map((l) => l.id);
      return ids.length ? ids : [null];
    }
  }
}

const EMPTY_NAMES: Partial<Record<GroupBy["field"], string>> = {
  assignee: "无经办人",
  label_group: "无标签",
};
const LIST_PHASES: Phase[] = ["in_review", "in_progress", "todo", "backlog", "done", "canceled"];

/** 组的次序与数量由服务端给出，成员在本地归入。 */
function useSections(items: Issue[], filter: Filter, groupBy: GroupBy | null, all: boolean) {
  const { data } = useRead(
    "issue.groups",
    { filter, groupBy: groupBy ?? { field: "phase" } },
    groupBy !== null,
  );
  return useMemo<Section[]>(() => {
    if (!groupBy) return [{ key: null, name: "", count: items.length, items }];
    const nameOf = (key: string | null, name: string) => {
      if (key === null) return EMPTY_NAMES[groupBy.field] ?? "无";
      if (groupBy.field === "phase") return PHASES[key as Phase];
      if (groupBy.field === "priority") return PRIORITIES[key as Priority];
      return name;
    };
    let groups = (data?.groups ?? []).map((g) => ({ ...g, name: nameOf(g.key, g.name) }));
    // 看板保留空列，任务才能拖进去。
    const fixed = all && { phase: PHASES, priority: PRIORITIES }[groupBy.field as "phase"];
    if (fixed) {
      groups = Object.entries(fixed)
        .map(([key, name]) => ({
          key: key as string | null,
          name,
          count: groups.find((g) => g.key === key)?.count ?? 0,
        }))
        .filter((g) => g.key !== "canceled" || g.count > 0);
    } else if (groupBy.field === "phase") {
      const order = (key: string | null) => LIST_PHASES.indexOf(key as Phase);
      groups = groups.toSorted((a, b) => order(a.key) - order(b.key));
    }
    return groups.map((group) => ({
      ...group,
      items: items.filter((issue) => keysOf(issue, groupBy).includes(group.key)),
    }));
  }, [items, data, groupBy, all]);
}

function GroupMark({ section, groupBy }: { section: Section; groupBy: GroupBy }) {
  const [first] = section.items;
  const { data: labels } = useRead("label.list", {}, groupBy.field === "label_group");
  if (groupBy.field === "phase") return <PhaseIcon phase={section.key as Phase} />;
  if (groupBy.field === "status" && first) return <PhaseIcon phase={first.phase} />;
  if (groupBy.field === "priority") return <PriorityIcon priority={section.key as Priority} />;
  if (groupBy.field === "assignee") return <Avatar member={first?.assignee ?? null} />;
  const label = labels?.find((l) => l.id === section.key);
  return label ? <Dot color={labelColor(label)} /> : null;
}

function Results({
  items,
  filter,
  display,
  project,
}: {
  items: Issue[];
  filter: Filter;
  display: Query["display"];
  project: string | undefined;
}) {
  const board = display.layout === "board";
  const groupBy: GroupBy | null = display.groupBy ?? (board ? PHASE : null);
  const sections = useSections(items, filter, groupBy, board);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string | null>>(new Set());

  const order = sections.flatMap((s) => (!board && collapsed.has(s.key) ? [] : s.items));
  const [activeId, setActive] = useState<string | null>(null);
  const active = order.find((issue) => issue.id === activeId);
  const step = (by: number) => {
    const index = order.findIndex((issue) => issue.id === activeId);
    const next = order[index < 0 ? 0 : Math.max(0, Math.min(order.length - 1, index + by))];
    if (!next) return;
    setActive(next.id);
    rowOf(next)?.scrollIntoView({ block: "nearest" });
  };
  const on = (run: (issue: Issue, anchor: Element | null) => unknown) => () => {
    if (active) run(active, rowOf(active));
  };
  useKeys({
    j: () => step(1),
    ArrowDown: () => step(1),
    k: () => step(-1),
    ArrowUp: () => step(-1),
    Enter: on((issue) => navigate(issuePath(issue))),
    o: on((issue) => navigate(issuePath(issue))),
    s: on(openStatusMenu),
    p: on(openPriorityMenu),
    l: on(openLabelMenu),
    a: on(openAssigneeMenu),
  });

  if (board && groupBy) {
    return (
      <Board
        sections={sections}
        groupBy={groupBy}
        project={project}
        activeId={active?.id}
        onActive={setActive}
      />
    );
  }
  if (display.layout === "table") {
    return (
      <TableView sections={sections} groupBy={groupBy} activeId={active?.id} onActive={setActive} />
    );
  }
  return (
    <div className="list">
      {sections.map((section) => (
        <section key={section.key}>
          {groupBy && (
            <h2 className="group">
              <button
                type="button"
                className="bare"
                aria-expanded={!collapsed.has(section.key)}
                onClick={() => {
                  const next = new Set(collapsed);
                  if (!next.delete(section.key)) next.add(section.key);
                  setCollapsed(next);
                }}
              >
                <ChevronRight className="chevron" />
                <GroupMark section={section} groupBy={groupBy} />
                {section.name}
                <span className="count">{section.count}</span>
              </button>
              <AddToGroup section={section} groupBy={groupBy} project={project} />
            </h2>
          )}
          {!collapsed.has(section.key) &&
            section.items.map((issue) => (
              <IssueRow
                key={issue.id}
                issue={issue}
                active={issue.id === active?.id}
                onActive={() => setActive(issue.id)}
              />
            ))}
        </section>
      ))}
    </div>
  );
}
const PHASE: GroupBy = { field: "phase" };
const rowOf = (issue: Issue) => document.querySelector(`[data-issue="${issue.identifier}"]`);

function AddToGroup({
  section,
  groupBy,
  project,
}: {
  section: Section;
  groupBy: GroupBy;
  project: string | undefined;
}) {
  const open = section.key === "todo" || section.key === "backlog";
  if (!(groupBy.field === "phase" && open) && groupBy.field !== "project") return null;
  return (
    <IconButton
      label="新建任务"
      onClick={() =>
        void createIssue({
          project: groupBy.field === "project" ? (section.key ?? undefined) : project,
        })
      }
    >
      <Plus />
    </IconButton>
  );
}

/** 拖到另一列时执行的操作。没有对应操作的分组不能拖动。 */
function dropOf(groupBy: GroupBy, key: string | null) {
  switch (groupBy.field) {
    case "phase":
      return (issue: Issue) => moveTo(issue, { phase: key as Phase });
    case "status":
      return async (issue: Issue) => {
        const { statuses } = await read("project.get", { project: issue.projectId });
        const status = statuses.find((s) => s.id === key);
        if (!status) throw new Error("不能移到其他项目的状态");
        return moveTo(issue, status);
      };
    case "priority":
      return (issue: Issue) => updateIssue(issue, { priority: key as Priority });
    case "assignee":
      return (issue: Issue) => write("issue.assign", { issue: issue.id, assignee: key });
    default:
      return null;
  }
}

function Board({
  sections,
  groupBy,
  project,
  activeId,
  onActive,
}: {
  sections: Section[];
  groupBy: GroupBy;
  project: string | undefined;
  activeId: string | undefined;
  onActive: (id: string) => void;
}) {
  const [dragging, setDragging] = useState<{ issue: Issue; from: string | null } | null>(null);
  const [over, setOver] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (!dragging) setOver(undefined);
  }, [dragging]);
  return (
    <div className="board">
      {sections.map((section) => {
        const drop = dropOf(groupBy, section.key);
        const accepts = dragging && drop && dragging.from !== section.key;
        return (
          // biome-ignore lint/a11y/noStaticElementInteractions: 键盘用户以 S、A、P 完成同样的修改
          <section
            key={section.key}
            className={accepts && over === section.key ? "column over" : "column"}
            onDragOver={(event) => {
              if (!accepts) return;
              event.preventDefault();
              setOver(section.key);
            }}
            onDrop={(event) => {
              event.preventDefault();
              const issue = dragging?.issue;
              setDragging(null);
              // 不提前移动卡片：成功后随数据刷新，被拒绝则留在原位并提示原因。
              if (accepts && issue) void attempt(async () => drop(issue));
            }}
          >
            <h2 className="group">
              <GroupMark section={section} groupBy={groupBy} />
              {section.name}
              <span className="count">{section.count}</span>
              <span className="grow" />
              <AddToGroup section={section} groupBy={groupBy} project={project} />
            </h2>
            <div className="cards">
              {section.items.map((issue) => (
                <article
                  key={issue.id}
                  className={issue.id === activeId ? "card active" : "card"}
                  data-issue={issue.identifier}
                  draggable={drop !== null}
                  onDragStart={(event) => {
                    event.dataTransfer.effectAllowed = "move";
                    event.dataTransfer.setData("text/plain", issue.identifier);
                    setDragging({ issue, from: section.key });
                  }}
                  onDragEnd={() => setDragging(null)}
                  onPointerMove={() => onActive(issue.id)}
                >
                  <div className="card-top">
                    <span className="identifier">{issue.identifier}</span>
                    <Signals issue={issue} />
                    <span className="grow" />
                    <button
                      type="button"
                      className="bare"
                      onClick={(e) => void openAssigneeMenu(issue, e.currentTarget)}
                    >
                      <Avatar member={issue.assignee} />
                    </button>
                  </div>
                  <Link href={issuePath(issue)} draggable={false} className="card-title">
                    {issue.title}
                  </Link>
                  <div className="card-bottom">
                    <button
                      type="button"
                      className="bare"
                      onClick={(e) => openPriorityMenu(issue, e.currentTarget)}
                    >
                      <PriorityIcon priority={issue.priority} />
                    </button>
                    {issue.labels.map((label) => (
                      <LabelChip key={label.id} label={label} />
                    ))}
                    <Due issue={issue} />
                  </div>
                </article>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function TableView({
  sections,
  groupBy,
  activeId,
  onActive,
}: {
  sections: Section[];
  groupBy: GroupBy | null;
  activeId: string | undefined;
  onActive: (id: string) => void;
}) {
  return (
    <div className="table">
      <table>
        <thead>
          <tr>
            {["编号", "标题", "状态", "优先级", "经办人", "标签", "截止", "活动"].map((name) => (
              <th key={name} scope="col">
                {name}
              </th>
            ))}
          </tr>
        </thead>
        {sections.map((section) => (
          <tbody key={section.key}>
            {groupBy && (
              <tr className="group-row">
                <th colSpan={8} scope="rowgroup">
                  <span className="group">
                    <GroupMark section={section} groupBy={groupBy} />
                    {section.name}
                    <span className="count">{section.count}</span>
                  </span>
                </th>
              </tr>
            )}
            {section.items.map((issue) => (
              <tr
                key={issue.id}
                data-issue={issue.identifier}
                className={issue.id === activeId ? "active" : undefined}
                onPointerMove={() => onActive(issue.id)}
              >
                <td className="identifier">{issue.identifier}</td>
                <td>
                  <span className="cell">
                    <Link href={issuePath(issue)} className="truncate">
                      {issue.title}
                    </Link>
                    <Signals issue={issue} />
                  </span>
                </td>
                <td>
                  <button
                    type="button"
                    className="bare"
                    onClick={(e) => void openStatusMenu(issue, e.currentTarget)}
                  >
                    <PhaseIcon phase={issue.phase} /> {issue.status.name}
                  </button>
                </td>
                <td>
                  <button
                    type="button"
                    className="bare"
                    onClick={(e) => openPriorityMenu(issue, e.currentTarget)}
                  >
                    <PriorityIcon priority={issue.priority} />
                    {issue.priority !== "none" && PRIORITIES[issue.priority]}
                  </button>
                </td>
                <td>
                  <button
                    type="button"
                    className="bare"
                    onClick={(e) => void openAssigneeMenu(issue, e.currentTarget)}
                  >
                    <Avatar member={issue.assignee} /> {issue.assignee?.name}
                  </button>
                </td>
                <td>
                  <span className="cell">
                    {issue.labels.map((label) => (
                      <LabelChip key={label.id} label={label} />
                    ))}
                  </span>
                </td>
                <td>
                  <Due issue={issue} />
                </td>
                <td className="updated">
                  <Time at={issue.updatedAt} />
                </td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}
