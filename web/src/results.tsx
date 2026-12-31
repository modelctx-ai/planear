import { ChevronRight, Plus } from "lucide-react";
import { Fragment, useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { navigate } from "wouter/use-browser-location";
import type {
  DisplayProperty,
  Filter,
  GroupBy,
  Issue,
  Phase,
  Priority,
  ViewDisplay,
} from "../../src/contract/index.ts";
import {
  createIssue,
  moveTo,
  openAssigneeMenu,
  openIssueLabelMenu,
  openPriorityMenu,
  openStatusMenu,
  updateIssue,
} from "./actions.tsx";
import { read, useRead, write } from "./api.ts";
import { Avatar, Dot, labelColor, PhaseIcon, PriorityIcon, Signals } from "./bits.tsx";
import { propertiesOf } from "./display.tsx";
import { tr } from "./i18n.ts";
import { PROPERTIES } from "./names.ts";
import { IssueRow, issuePath, Property } from "./row.tsx";
import { nest, type Section, useKeysOf, useSections } from "./sections.ts";
import { attempt, IconButton, useKeys } from "./ui.tsx";

function GroupMark({ section, groupBy }: { section: Section; groupBy: GroupBy }) {
  const [first] = section.items;
  const { data: labels } = useRead("label.list", {}, groupBy.field === "label_group");
  if (groupBy.field === "phase") return <PhaseIcon phase={section.key as Phase} />;
  if (groupBy.field === "status") return first ? <PhaseIcon phase={first.phase} /> : null;
  if (groupBy.field === "priority") return <PriorityIcon priority={section.key as Priority} />;
  if (groupBy.field === "assignee") return <Avatar member={first?.assignee ?? null} />;
  const label = labels?.find((l) => l.id === section.key);
  return label ? <Dot color={labelColor(label)} /> : null;
}

export function Results({
  items,
  filter,
  display,
  project,
}: {
  items: Issue[];
  filter: Filter;
  display: ViewDisplay;
  project: string | undefined;
}) {
  const board = display.layout === "board";
  const groupBy: GroupBy | null = display.groupBy ?? (board ? PHASE : null);
  const subGroupBy = groupBy && !board ? display.subGroupBy : null;
  const sections = useSections(items, filter, groupBy, {
    board,
    empty: display.emptyGroups && groupBy !== null,
    project,
  });
  const subSections = useSections(items, filter, subGroupBy);
  const keysOf = useKeysOf();
  const [collapsed, setCollapsed] = useState<ReadonlySet<string | null>>(new Set());
  const shown = useMemo(() => propertiesOf(display), [display]);
  const byId = useMemo(() => new Map(items.map((issue) => [issue.id, issue])), [items]);

  /** 组内再按子分组切开。没有子分组时只有一段。 */
  const parts = (section: Section): Section[] => {
    if (!subGroupBy) return [section];
    return subSections.flatMap((sub) => {
      const own = section.items.filter((issue) => keysOf(issue, subGroupBy).includes(sub.key));
      return own.length ? [{ ...sub, items: own, count: own.length }] : [];
    });
  };
  const linesOf = (part: Section) =>
    display.nested && display.subIssues
      ? nest(part.items, byId)
      : part.items.map((issue) => ({ issue, depth: 0, context: false }));

  const order = sections.flatMap((section) => {
    if (board) return section.items;
    if (collapsed.has(section.key)) return [];
    if (display.layout === "table") return parts(section).flatMap((part) => part.items);
    const lines = parts(section).flatMap(linesOf);
    return lines.flatMap((line) => (line.context ? [] : line.issue));
  });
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
    l: on(openIssueLabelMenu),
    a: on(openAssigneeMenu),
  });

  if (board && groupBy) {
    return (
      <Board
        sections={sections}
        groupBy={groupBy}
        project={project}
        shown={shown}
        activeId={active?.id}
        onActive={setActive}
      />
    );
  }
  if (display.layout === "table") {
    return (
      <TableView
        sections={sections}
        parts={parts}
        groupBy={groupBy}
        subGroupBy={subGroupBy}
        shown={shown}
        activeId={active?.id}
        onActive={setActive}
      />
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
            parts(section).map((part) => (
              <div key={part.key}>
                {subGroupBy && (
                  <h3 className="sub-group">
                    <GroupMark section={part} groupBy={subGroupBy} />
                    {part.name}
                    <span className="count">{part.count}</span>
                  </h3>
                )}
                {linesOf(part).map(({ issue, depth, context }) => (
                  <IssueRow
                    key={issue.id}
                    issue={issue}
                    depth={depth}
                    context={context}
                    shown={shown}
                    active={!context && issue.id === active?.id}
                    {...(!context && { onActive: () => setActive(issue.id) })}
                  />
                ))}
              </div>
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
      label={tr("新建任务", "New issue")}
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
        if (!status)
          throw new Error(
            tr("不能移到其他项目的状态", "Cannot move to a status of another project"),
          );
        return moveTo(issue, status);
      };
    case "priority":
      return (issue: Issue) => updateIssue(issue, { priority: key as Priority });
    case "milestone":
      return (issue: Issue) => updateIssue(issue, { milestone: key });
    case "cycle":
      return (issue: Issue) => updateIssue(issue, { cycle: key });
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
  shown,
  activeId,
  onActive,
}: {
  sections: Section[];
  groupBy: GroupBy;
  project: string | undefined;
  shown: ReadonlySet<string>;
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
                    {shown.has("identifier") && <Property name="identifier" issue={issue} />}
                    <Signals issue={issue} />
                    <span className="grow" />
                    {shown.has("assignee") && <Property name="assignee" issue={issue} />}
                  </div>
                  <Link href={issuePath(issue)} draggable={false} className="card-title">
                    {shown.has("status") && groupBy.field !== "phase" && (
                      <PhaseIcon phase={issue.phase} title={issue.status.name} />
                    )}
                    {issue.title}
                  </Link>
                  <div className="card-bottom">
                    {CARD.filter((name) => shown.has(name)).map((name) => (
                      <Property key={name} name={name} issue={issue} />
                    ))}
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

const CARD: DisplayProperty[] = [
  "priority",
  "subIssues",
  "labels",
  "project",
  "milestone",
  "cycle",
  "dueDate",
  "claimant",
  "creator",
  "created",
];

function TableView({
  sections,
  parts,
  groupBy,
  subGroupBy,
  shown,
  activeId,
  onActive,
}: {
  sections: Section[];
  parts: (section: Section) => Section[];
  groupBy: GroupBy | null;
  subGroupBy: GroupBy | null;
  shown: ReadonlySet<string>;
  activeId: string | undefined;
  onActive: (id: string) => void;
}) {
  const columns = (Object.keys(PROPERTIES) as DisplayProperty[]).filter(
    (name) => name !== "identifier" && shown.has(name),
  );
  const heading = (section: Section, by: GroupBy, className: string) => (
    <tr className="group-row">
      <th colSpan={columns.length + 2} scope="rowgroup">
        <span className={className}>
          <GroupMark section={section} groupBy={by} />
          {section.name}
          <span className="count">{section.count}</span>
        </span>
      </th>
    </tr>
  );
  return (
    <div className="table">
      <table>
        <thead>
          <tr>
            {[
              tr("编号", "ID"),
              tr("标题", "Title"),
              ...columns.map((name) => PROPERTIES[name]),
            ].map((name) => (
              <th key={name} scope="col">
                {name}
              </th>
            ))}
          </tr>
        </thead>
        {sections.map((section) => (
          <tbody key={section.key}>
            {groupBy && heading(section, groupBy, "group")}
            {parts(section).map((part) => (
              <Fragment key={part.key}>
                {subGroupBy && heading(part, subGroupBy, "sub-group")}
                {part.items.map((issue) => (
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
                    {columns.map((name) => (
                      <td key={name}>
                        <Property name={name} issue={issue} named />
                      </td>
                    ))}
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}
