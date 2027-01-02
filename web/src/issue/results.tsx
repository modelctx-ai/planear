import { ChevronRight, SquareCheck } from "lucide-react";
import { type HTMLAttributes, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { navigate } from "wouter/use-browser-location";
import type { Filter, Issue, ViewDisplay } from "../../../src/contract/index.ts";
import { plural, tr } from "../lib/i18n.ts";
import { issuePath } from "../lib/paths.ts";
import { prepareSoon } from "../lib/prepare.ts";
import { keepActive, lastActive } from "../lib/returning.ts";
import { openTab } from "../lib/tabs.ts";
import { isTouch } from "../ui/hold.ts";
import { pointAt, useKeys } from "../ui/keys.ts";
import { type Anchor, type MenuItem, openMenu as showMenu, toast } from "../ui/overlay.tsx";
import { findShown } from "../ui/screen.ts";
import { usePicked } from "../ui/selection.tsx";
import { Board } from "./board.tsx";
import { propertiesOf } from "./display.tsx";
import { type Manual, useDrag } from "./drag.ts";
import { useEstimated } from "./estimate.tsx";
import { useFit } from "./fit.ts";
import { AddToGroup, GroupCount, GroupMark, openGroupMenu, phaseOf, presetOf } from "./group.tsx";
import { useManualOrder } from "./manual.ts";
import { openIssueMenu, useIssueKeys } from "./menu.tsx";
import { Peek, usePeeking } from "./peek.tsx";
import { IssueRow, onContextMenu, type Picking } from "./row.tsx";
import {
  groupingOf,
  nest,
  type Section,
  useAncestors,
  useKeysOf,
  useSections,
} from "./sections.ts";
import { IssueSelection } from "./selection.tsx";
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
  const { groupBy, subGroupBy } = groupingOf(display);
  const all = useSections(items, filter, groupBy, {
    board,
    empty: display.emptyGroups && groupBy !== null,
    project,
  });
  // 看板自己把隐藏的列收在右边。
  const isHidden = ({ key }: Section) => !board && display.hiddenGroups.includes(key ?? "");
  const sections = all.filter((section) => !isHidden(section));
  const concealed = all.filter(isHidden);
  const subSections = useSections(items, filter, subGroupBy);
  const keysOf = useKeysOf();
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const fold = (key: string) => {
    const next = new Set(collapsed);
    if (!next.delete(key)) next.add(key);
    setCollapsed(next);
  };
  const foldAll = () => {
    const keys = sections.map((section) => foldKey(section));
    setCollapsed(new Set(keys.every((key) => collapsed.has(key)) ? [] : keys));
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
  const point = (id: string) => pointAt(id !== activeId, () => setActive(id));
  const active = order.find((issue) => issue.id === activeId);
  const ahead = active && issuePath(active);
  useEffect(() => prepareSoon(ahead ?? null), [ahead]);
  const step = (by: number) => {
    const index = order.findIndex((issue) => issue.id === activeId);
    const next = order[index < 0 ? 0 : Math.max(0, Math.min(order.length - 1, index + by))];
    if (!next) return null;
    setActive(next.id);
    rowOf(next)?.scrollIntoView({ block: "nearest" });
    return next;
  };

  // 按标签分组时同一条会出现多次。
  const { picked, chosen, pick, pickAll, add, clear } = usePicked(order);
  const extend = (by: number) => {
    const next = step(by);
    add(active, next);
  };
  const touch = isTouch();
  /** 对已选中的一条操作时，作用于全部已选。 */
  const pickingOf = (issue: Issue): Picking => ({
    picked: picked.has(issue.id),
    tapping: touch && picked.size > 0,
    onPick: (range) => pick(issue, range),
    onMenu: (anchor) => {
      setActive(issue.id);
      const select: MenuItem = {
        key: "select",
        label: tr("选择", "Select"),
        icon: <SquareCheck />,
        section: -1,
        run: () => pick(issue, false),
      };
      if (picked.has(issue.id)) openIssueMenu(chosen, anchor);
      else openIssueMenu(issue, anchor, touch ? [select] : []);
    },
  });

  const [sort] = display.sort;
  const manual: Manual = sort?.field === "manual" ? sort.direction : null;
  const drag = useDrag(groupBy, subGroupBy, nested ? null : manual, {
    of: (issue) => (picked.has(issue.id) ? chosen : [issue]),
    isIn: (issue, field, key) => keysOf(issue, field).includes(key),
  });
  useManualOrder(manual && !nested ? sections.map((section) => section.items) : null, manual);
  /** 能移时交给任务操作，不能移时说明怎样才能。 */
  const shift = () => {
    if (manual && !nested) return false;
    if (active) toast(tr("先把排序改为手动", "Sort manually to move issues"));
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

  const list = useRef<HTMLDivElement>(null);
  useFit(list, display.layout === "list");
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
    "alt+ArrowUp": shift,
    "alt+ArrowDown": shift,
    "alt+shift+ArrowUp": shift,
    "alt+shift+ArrowDown": shift,
    x: () => active && pick(active, false),
    "mod+a": pickAll,
    Space: (event) => active && peek(event),
    Escape: () => (peeking ? unpeek() : clear()),
    Enter: open,
    "mod+Enter": () => active && openTab(issuePath(active), true),
    t: () => {
      const at = sections.find(({ items }) => items.some((issue) => issue.id === activeId));
      if (at && !board) fold(foldKey(at));
    },
    "alt+t": foldAll,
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

  const openMenu = (section: Section, anchor: Anchor) => {
    if (!groupBy) return;
    const key = foldKey(section);
    const foldable = display.layout === "list";
    openGroupMenu(
      section,
      {
        groupBy,
        project,
        board,
        pickAll: (issues) => add(...issues),
        ...(foldable && { collapsed: collapsed.has(key), fold: () => fold(key), foldAll }),
        hide: () => update({ hiddenGroups: [...display.hiddenGroups, section.key ?? ""] }),
      },
      anchor,
    );
  };
  /** 隐藏的组收在末尾一行，点开选要恢复的。 */
  const restored = concealed.length > 0 && groupBy && (
    <p className="hidden-count">
      <button
        type="button"
        className="quiet"
        onClick={(event) =>
          showMenu({
            anchor: event.currentTarget,
            placeholder: tr("显示隐藏的组", "Show hidden groups"),
            items: concealed.map((section) => ({
              key: section.key ?? "",
              label: section.name,
              icon: <GroupMark section={section} groupBy={groupBy} />,
              end: <GroupCount section={section} />,
              run: () =>
                update({
                  hiddenGroups: display.hiddenGroups.filter((key) => key !== (section.key ?? "")),
                }),
            })),
          })
        }
      >
        {tr(`已隐藏 ${concealed.length} 组`, `${plural(concealed.length, "group")} hidden`)}
      </button>
    </p>
  );

  const floating = (
    <>
      <IssueSelection issues={chosen} clear={clear} />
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
          openMenu={openMenu}
          project={project}
          shown={shown}
          activeId={active?.id}
          onActive={point}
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
          sort={sort}
          setSort={(next) => update({ sort: next ? [next] : [] })}
          activeId={active?.id}
          onActive={point}
          pickingOf={pickingOf}
          openMenu={openMenu}
        />
        {restored}
        {floating}
      </>
    );
  }
  return (
    <div className="list" ref={list}>
      {floating}
      {sections.map((section) => {
        const key = foldKey(section);
        const preset = groupBy && presetOf(section, groupBy);
        return (
          <section key={key} {...(!subGroupBy && drag.group(section.key))}>
            {groupBy && (
              <h2
                className="group"
                data-phase={phaseOf(section, groupBy)}
                {...onContextMenu((anchor) => openMenu(section, anchor))}
              >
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
                            onActive: () => point(issue.id),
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
      {restored}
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

type RowProps = HTMLAttributes<HTMLDivElement>;
const rowOf = (issue: Issue) => findShown(`[data-issue="${issue.identifier}"]`);
