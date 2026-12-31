import { ChevronRight } from "lucide-react";
import { type HTMLAttributes, type ReactNode, useEffect, useMemo, useState } from "react";
import { navigate } from "wouter/use-browser-location";
import type { Filter, GroupBy, Issue, ViewDisplay } from "../../../src/contract/index.ts";
import { issuePath } from "../lib/paths.ts";
import { keepActive, lastActive } from "../lib/returning.ts";
import { useKeys } from "../ui/keys.ts";
import { attempt } from "../ui/overlay.tsx";
import { Board } from "./board.tsx";
import { propertiesOf } from "./display.tsx";
import { type Manual, reorder, useDrag } from "./drag.ts";
import { useEstimated } from "./estimate.tsx";
import { AddToGroup, GroupCount, GroupMark, phaseOf, presetOf } from "./group.tsx";
import { openIssueMenu, useIssueKeys } from "./menu.tsx";
import { Peek, usePeeking } from "./peek.tsx";
import { IssueRow, type Picking } from "./row.tsx";
import { nest, type Section, useAncestors, useKeysOf, useSections } from "./sections.ts";
import { SelectionBar } from "./selection.tsx";
import { useSequence } from "./sequence.ts";
import { TableView } from "./table.tsx";

export function Results({
  items,
  filter,
  display,
  update,
  project,
}: {
  items: Issue[];
  filter: Filter;
  display: ViewDisplay;
  update: (patch: Partial<ViewDisplay>) => void;
  project: string | undefined;
}) {
  const board = display.layout === "board";
  const groupBy: GroupBy | null = display.groupBy ?? (board ? PHASE : null);
  const subGroupBy = groupBy ? display.subGroupBy : null;
  const sections = useSections(items, filter, groupBy, {
    board,
    empty: display.emptyGroups && groupBy !== null,
    project,
  });
  const subSections = useSections(items, filter, subGroupBy);
  const keysOf = useKeysOf();
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const fold = (key: string) => {
    const next = new Set(collapsed);
    if (!next.delete(key)) next.add(key);
    setCollapsed(next);
  };
  const { any: estimated, has: estimates } = useEstimated();
  const shown = useMemo(() => {
    const names = new Set(propertiesOf(display));
    // 都在同一项目内时不必逐条写出。
    if (project) names.delete("project");
    if (!estimated) names.delete("estimate");
    return names;
  }, [display, project, estimated]);
  const nested = display.nested && display.subIssues && display.layout === "list";
  const ancestors = useAncestors(items, nested || board);
  const byId = useMemo(
    () => new Map([...ancestors, ...items].map((issue) => [issue.id, issue])),
    [items, ancestors],
  );

  /** 组内再按子分组切开。没有子分组时只有一段。 */
  const parts = (section: Section): Section[] => {
    if (!subGroupBy) return [section];
    return subSections.flatMap((sub) => {
      const own = section.items.filter((issue) => keysOf(issue, subGroupBy).includes(sub.key));
      if (!own.length) return [];
      const points = own.reduce(
        (sum, { projectId, estimate }) => sum + (estimates(projectId) ? (estimate ?? 0) : 0),
        0,
      );
      return [{ ...sub, items: own, count: own.length, points }];
    });
  };
  const linesOf = (part: Section) =>
    nested
      ? nest(part.items, byId)
      : part.items.map((issue) => ({ issue, rails: [], context: false }));

  const order = sections.flatMap((section) => {
    if (board) return section.items;
    if (collapsed.has(foldKey(section))) return [];
    const open = parts(section).filter((part) => !collapsed.has(foldKey(section, part)));
    if (display.layout === "table") return parts(section).flatMap((part) => part.items);
    const lines = open.flatMap(linesOf);
    return lines.flatMap((line) => (line.context ? [] : line.issue));
  });
  useSequence(order);
  const [activeId, setActive] = useState<string | null>(lastActive);
  useEffect(() => keepActive(activeId), [activeId]);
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
  const drag = useDrag(groupBy, subGroupBy, nested ? null : manual, {
    of: (issue) => (picked.has(issue.id) ? chosen : [issue]),
    isIn: (issue, field, key) => keysOf(issue, field).includes(key),
  });
  /** 手动排序时在本组内上移或下移一位。 */
  const shift = (by: 1 | -1) => () => {
    if (!active || !manual) return;
    const own = sections.find((section) => section.items.some((i) => i.id === active.id))?.items;
    const other = own?.[own.findIndex((i) => i.id === active.id) + by];
    if (other) void attempt(() => reorder(active, other.id, by === 1, manual));
  };

  const columnAt = () => sections.findIndex((section) => active && section.items.includes(active));
  /** 看板中选到相邻的非空列，尽量保持在同一高度。 */
  const aside = (by: 1 | -1) => {
    const at = columnAt();
    const from = sections[at];
    if (!from || !active) return void step(1);
    const rest = by === 1 ? sections.slice(at + 1) : sections.slice(0, at).toReversed();
    const to = rest.find((section) => section.items.length > 0);
    const next = to?.items[Math.min(from.items.indexOf(active), to.items.length - 1)];
    if (!next) return;
    setActive(next.id);
    rowOf(next)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  };
  const moveAside = (by: 1 | -1) => {
    const at = columnAt();
    const [from, to] = [sections[at], sections[at + by]];
    if (active && from && to) drag.moveTo(active, from.key, to.key);
  };

  const [peeking, peek, unpeek] = usePeeking();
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
    Space: (event) => active && peek(event),
    Escape: () => (peeking ? unpeek() : clear()),
    Enter: open,
    t: () => {
      const at = sections.find(({ items }) => items.some((issue) => issue.id === activeId));
      if (at && !board) fold(foldKey(at));
    },
    "alt+t": () => {
      const keys = sections.map((section) => foldKey(section));
      setCollapsed(new Set(keys.every((key) => collapsed.has(key)) ? [] : keys));
    },
    ...(board && {
      ArrowLeft: () => aside(-1),
      ArrowRight: () => aside(1),
      "mod+ArrowLeft": () => moveAside(-1),
      "mod+ArrowRight": () => moveAside(1),
    }),
  });
  const targets = chosen.length ? chosen : active ? [active] : [];
  useIssueKeys(targets, () => {
    const at = active ?? chosen[0];
    return at && rowOf(at);
  });

  const floating = (
    <>
      <SelectionBar issues={chosen} clear={clear} />
      {peeking && active && <Peek id={active.id} close={unpeek} />}
    </>
  );
  if (board && groupBy) {
    return (
      <>
        <Board
          sections={sections}
          lanes={subGroupBy ? subSections : null}
          laneItems={(section, lane) =>
            subGroupBy
              ? section.items.filter((issue) => keysOf(issue, subGroupBy).includes(lane.key))
              : section.items
          }
          groupBy={groupBy}
          subGroupBy={subGroupBy}
          display={display}
          update={update}
          parentOf={(issue) => (issue.parentId ? byId.get(issue.parentId) : undefined)}
          collapsed={collapsed}
          fold={fold}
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
  return (
    <div className="list">
      {floating}
      {sections.map((section) => {
        const key = foldKey(section);
        const preset = groupBy && presetOf(section, groupBy);
        return (
          <section key={key} {...(!subGroupBy && drag.group(section.key))}>
            {groupBy && (
              <h2 className="group" data-phase={phaseOf(section, groupBy)}>
                <Fold open={!collapsed.has(key)} toggle={() => fold(key)}>
                  <GroupMark section={section} groupBy={groupBy} />
                  {section.name}
                  <GroupCount section={section} />
                </Fold>
                <AddToGroup presets={[preset]} project={project} />
              </h2>
            )}
            {!collapsed.has(key) &&
              parts(section).map((part) => {
                const partKey = foldKey(section, part);
                const lane = subGroupBy ? part.key : null;
                return (
                  <div key={partKey} {...(subGroupBy && drag.group(section.key, lane))}>
                    {subGroupBy && (
                      <h3 className="sub-group">
                        <Fold open={!collapsed.has(partKey)} toggle={() => fold(partKey)}>
                          <GroupMark section={part} groupBy={subGroupBy} />
                          {part.name}
                          <GroupCount section={part} />
                        </Fold>
                        <AddToGroup
                          presets={[preset, presetOf(part, subGroupBy)]}
                          project={project}
                        />
                      </h3>
                    )}
                    {!collapsed.has(partKey) &&
                      linesOf(part).map(({ issue, rails, context }) => (
                        <IssueRow
                          key={issue.id}
                          issue={issue}
                          rails={rails}
                          context={context}
                          shown={shown}
                          active={!context && issue.id === active?.id}
                          {...(!context && {
                            onActive: () => setActive(issue.id),
                            picking: pickingOf(issue),
                            drag: drag.item(issue, section.key, lane) as RowProps,
                          })}
                        />
                      ))}
                  </div>
                );
              })}
          </section>
        );
      })}
    </div>
  );
}

/** 收起状态的键，子组连同所在的组。 */
const foldKey = (section: Section, part?: Section) =>
  part && part !== section ? `${section.key}/${part.key}` : `${section.key}`;

const Fold = ({
  open,
  toggle,
  children,
}: {
  open: boolean;
  toggle: () => void;
  children: ReactNode;
}) => (
  <button type="button" className="bare" aria-expanded={open} onClick={toggle}>
    <ChevronRight className="chevron" />
    {children}
  </button>
);

const PHASE: GroupBy = { field: "phase" };
type RowProps = HTMLAttributes<HTMLDivElement>;
const rowOf = (issue: Issue) => document.querySelector(`[data-issue="${issue.identifier}"]`);
