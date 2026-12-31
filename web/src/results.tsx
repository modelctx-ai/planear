import { ChevronRight, Plus } from "lucide-react";
import { Fragment, type HTMLAttributes, useMemo, useState } from "react";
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
import { createIssue } from "./actions.tsx";
import { useRead } from "./api.ts";
import { Avatar, Dot, labelColor, PhaseIcon, PriorityIcon, Signals } from "./bits.tsx";
import { propertiesOf } from "./display.tsx";
import { type Manual, reorder, useDrag } from "./drag.ts";
import { tr } from "./i18n.ts";
import { openIssueMenu, useIssueKeys } from "./issue-menu.tsx";
import { PROPERTIES } from "./names.ts";
import { Peek } from "./peek.tsx";
import { IssueRow, issuePath, type Picking, Property, pointerOf } from "./row.tsx";
import { nest, type Section, useKeysOf, useSections } from "./sections.ts";
import { Pick, SelectionBar } from "./selection.tsx";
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
    if (!next) return null;
    setActive(next.id);
    rowOf(next)?.scrollIntoView({ block: "nearest" });
    return next;
  };

  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  // 按标签分组时同一条会出现多次。
  const chosen = [...new Map(order.map((issue) => [issue.id, issue])).values()].filter((issue) =>
    picked.has(issue.id),
  );
  const clear = () => setPicked(new Set());
  const [lastPicked, setLastPicked] = useState<string | null>(null);
  /** range 为真时选到上次选的那一条，否则切换。 */
  const pick = (issue: Issue, range: boolean) => {
    const next = new Set(picked);
    const from = range ? order.findIndex((i) => i.id === lastPicked) : -1;
    if (from >= 0) {
      const to = order.findIndex((i) => i.id === issue.id);
      for (const i of order.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(i.id);
    } else if (!next.delete(issue.id)) next.add(issue.id);
    setPicked(next);
    setLastPicked(issue.id);
  };
  const extend = (by: number) => {
    const next = step(by);
    const added = [active, next].flatMap((issue) => issue?.id ?? []);
    setPicked(new Set([...picked, ...added]));
    setLastPicked(next?.id ?? null);
  };
  /** 对已选中的一条操作时，作用于全部已选。 */
  const pickingOf = (issue: Issue): Picking => ({
    picked: picked.has(issue.id),
    onPick: (range) => pick(issue, range),
    onMenu: (anchor) => {
      setActive(issue.id);
      openIssueMenu(picked.has(issue.id) ? chosen : issue, anchor);
    },
  });

  const [sort] = display.sort;
  const manual: Manual = sort?.field === "manual" ? sort.direction : null;
  const drag = useDrag(groupBy, manual);
  /** 手动排序时在本组内上移或下移一位。 */
  const shift = (by: 1 | -1) => () => {
    if (!active || !manual) return;
    const own = sections.find((section) => section.items.some((i) => i.id === active.id))?.items;
    const other = own?.[own.findIndex((i) => i.id === active.id) + by];
    if (other) void attempt(() => reorder(active, other, by === 1, manual));
  };

  const [peeking, setPeeking] = useState(false);
  const open = () => active && navigate(issuePath(active));
  useKeys({
    j: () => void step(1),
    ArrowDown: () => void step(1),
    k: () => void step(-1),
    ArrowUp: () => void step(-1),
    "shift+j": () => extend(1),
    "shift+ArrowDown": () => extend(1),
    "shift+k": () => extend(-1),
    "shift+ArrowUp": () => extend(-1),
    "alt+ArrowUp": shift(-1),
    "alt+ArrowDown": shift(1),
    x: () => active && pick(active, false),
    "mod+a": () => setPicked(new Set(order.map((issue) => issue.id))),
    Space: () => setPeeking(!peeking && active !== undefined),
    Escape: () => (peeking ? setPeeking(false) : clear()),
    Enter: open,
    o: open,
  });
  const targets = chosen.length ? chosen : active ? [active] : [];
  useIssueKeys(targets, () => {
    const at = active ?? chosen[0];
    return at && rowOf(at);
  });

  const floating = (
    <>
      <SelectionBar issues={chosen} clear={clear} />
      {peeking && active && <Peek id={active.id} close={() => setPeeking(false)} />}
    </>
  );
  if (board && groupBy) {
    return (
      <>
        <Board
          sections={sections}
          groupBy={groupBy}
          project={project}
          shown={shown}
          activeId={active?.id}
          onActive={setActive}
          pickingOf={pickingOf}
          drag={drag}
        />
        {floating}
      </>
    );
  }
  if (display.layout === "table") {
    return (
      <>
        <TableView
          sections={sections}
          parts={parts}
          groupBy={groupBy}
          subGroupBy={subGroupBy}
          shown={shown}
          activeId={active?.id}
          onActive={setActive}
          pickingOf={pickingOf}
        />
        {floating}
      </>
    );
  }
  const draggable = !subGroupBy && !display.nested;
  return (
    <div className="list">
      {floating}
      {sections.map((section) => (
        <section key={section.key} {...(draggable && drag.group(section.key))}>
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
                    {...(!context && {
                      onActive: () => setActive(issue.id),
                      picking: pickingOf(issue),
                      ...(draggable && { drag: drag.item(issue, section.key) as RowProps }),
                    })}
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
type RowProps = HTMLAttributes<HTMLDivElement>;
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

function Board({
  sections,
  groupBy,
  project,
  shown,
  activeId,
  onActive,
  pickingOf,
  drag,
}: {
  sections: Section[];
  groupBy: GroupBy;
  project: string | undefined;
  shown: ReadonlySet<string>;
  activeId: string | undefined;
  onActive: (id: string) => void;
  pickingOf: (issue: Issue) => Picking;
  drag: ReturnType<typeof useDrag>;
}) {
  return (
    <div className="board">
      {sections.map((section) => {
        return (
          <section key={section.key} className="column" {...drag.group(section.key)}>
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
                  className={classOf("card", issue, activeId, pickingOf(issue))}
                  data-issue={issue.identifier}
                  onPointerMove={() => onActive(issue.id)}
                  {...pointerOf(issue, pickingOf(issue))}
                  {...drag.item(issue, section.key)}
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

const classOf = (name: string, issue: Issue, activeId: string | undefined, { picked }: Picking) =>
  [name, issue.id === activeId && "active", picked && "picked"].filter(Boolean).join(" ");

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
  pickingOf,
}: {
  sections: Section[];
  parts: (section: Section) => Section[];
  groupBy: GroupBy | null;
  subGroupBy: GroupBy | null;
  shown: ReadonlySet<string>;
  activeId: string | undefined;
  onActive: (id: string) => void;
  pickingOf: (issue: Issue) => Picking;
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
    <div className="table issues">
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
                    className={classOf("pickable", issue, activeId, pickingOf(issue))}
                    onPointerMove={() => onActive(issue.id)}
                    {...pointerOf(issue, pickingOf(issue))}
                  >
                    <td className="identifier">
                      <Pick issue={issue} {...pickingOf(issue)} />
                      {issue.identifier}
                    </td>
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
