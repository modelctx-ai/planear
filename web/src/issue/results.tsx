import { ChevronRight } from "lucide-react";
import { type HTMLAttributes, useMemo, useState } from "react";
import { navigate } from "wouter/use-browser-location";
import type { Filter, GroupBy, Issue, ViewDisplay } from "../../../src/contract/index.ts";
import { issuePath } from "../lib/paths.ts";
import { useKeys } from "../ui/keys.ts";
import { attempt } from "../ui/overlay.tsx";
import { Board } from "./board.tsx";
import { propertiesOf } from "./display.tsx";
import { type Manual, reorder, useDrag } from "./drag.ts";
import { AddToGroup, GroupMark } from "./group.tsx";
import { openIssueMenu, useIssueKeys } from "./menu.tsx";
import { Peek } from "./peek.tsx";
import { IssueRow, type Picking } from "./row.tsx";
import { nest, type Section, useKeysOf, useSections } from "./sections.ts";
import { SelectionBar } from "./selection.tsx";
import { TableView } from "./table.tsx";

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
