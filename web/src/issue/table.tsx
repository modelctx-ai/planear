import { Fragment, type ReactNode, useRef, useState } from "react";
import { Link } from "wouter";
import type { DisplayProperty, GroupBy, Issue, Sort } from "../../../src/contract/index.ts";
import { tr } from "../lib/i18n.ts";
import { PROPERTIES } from "../lib/names.ts";
import { issuePath } from "../lib/paths.ts";
import { useStored } from "../lib/stored.ts";
import { SortHeading, sortState } from "../ui/heading.tsx";
import type { Anchor } from "../ui/overlay.tsx";
import { Resizer } from "../ui/resize.tsx";
import { Pick } from "../ui/selection.tsx";
import { GroupCount, GroupMark, phaseOf } from "./group.tsx";
import { classOf, onContextMenu, type Picking, Property, pointerOf } from "./row.tsx";
import type { Section } from "./sections.ts";
import { Signals } from "./signals.tsx";

type Column = "title" | DisplayProperty;
/** 没有调过时的宽度。标题占其余的位置，至少这么宽。 */
const WIDTHS: Record<Column, number> = {
  title: 280,
  identifier: 104,
  status: 116,
  priority: 92,
  assignee: 128,
  project: 150,
  labels: 180,
  estimate: 76,
  subIssues: 84,
  milestone: 132,
  cycle: 112,
  dueDate: 100,
  creator: 128,
  claimant: 140,
  created: 92,
  updated: 92,
};
const SORTED: Partial<Record<Column, Sort["field"]>> = {
  identifier: "identifier",
  priority: "priority",
  estimate: "estimate",
  dueDate: "due",
  created: "created",
  updated: "updated",
};
const FALLING: Sort["field"][] = ["priority", "estimate", "created", "updated"];

/** 列宽只影响这一层，拖动时各行不重画。 */
function Sized({
  columns,
  sort,
  setSort,
  children,
}: {
  columns: DisplayProperty[];
  sort: Sort | undefined;
  setSort: (sort: Sort | null) => void;
  children: ReactNode;
}) {
  const [stored, store] = useStored<Partial<Record<Column, number>>>("issue columns");
  const [moving, setMoving] = useState<Partial<Record<Column, number>>>({});
  const row = useRef<HTMLTableRowElement>(null);
  const known = { ...stored, ...moving };
  const all: Column[] = ["identifier", "title", ...columns];
  const total = all.reduce((sum, name) => sum + (known[name] ?? WIDTHS[name]), 0);
  /** 调过标题后，多出的位置留在最右。 */
  const filled = known.title === undefined;
  const save = (name: Column) => (width: number | null) => {
    const { [name]: _, ...rest } = stored ?? {};
    const next = width === null ? rest : { ...rest, [name]: width };
    store(Object.keys(next).length ? next : null);
  };
  return (
    <table style={{ minWidth: total }}>
      <colgroup>
        {all.map((name) => (
          <col
            key={name}
            style={name === "title" && filled ? undefined : { width: known[name] ?? WIDTHS[name] }}
          />
        ))}
        {!filled && <col />}
      </colgroup>
      <thead>
        <tr ref={row}>
          {all.map((name, index) => (
            <th
              key={name}
              scope="col"
              data-column={index > 1 ? name : undefined}
              aria-sort={sortState(sort, SORTED[name])}
            >
              <SortHeading
                name={
                  name === "title"
                    ? tr("标题", "Title")
                    : name === "identifier"
                      ? tr("编号", "ID")
                      : PROPERTIES[name]
                }
                field={SORTED[name]}
                sort={sort}
                falling={FALLING}
                onChange={setSort}
              />
              {/* 编号固定在左侧，标题接在它后面。 */}
              {index > 0 && (
                <Resizer
                  width={() =>
                    known[name] ??
                    Math.round(row.current?.cells[index]?.offsetWidth ?? WIDTHS[name])
                  }
                  from={name === "title" ? 160 : 60}
                  to={name === "title" ? 900 : 480}
                  move={(width) => setMoving(width === null ? {} : { [name]: width })}
                  store={save(name)}
                />
              )}
            </th>
          ))}
        </tr>
      </thead>
      {children}
    </table>
  );
}

export function TableView({
  sections,
  parts,
  groupBy,
  subGroupBy,
  shown,
  sort,
  setSort,
  activeId,
  onActive,
  pickingOf,
  openMenu,
}: {
  sections: Section[];
  parts: (section: Section) => Section[];
  groupBy: GroupBy | null;
  subGroupBy: GroupBy | null;
  shown: ReadonlySet<string>;
  sort: Sort | undefined;
  setSort: (sort: Sort | null) => void;
  activeId: string | undefined;
  onActive: (id: string) => void;
  pickingOf: (issue: Issue) => Picking;
  /** 分组头的菜单。 */
  openMenu: (section: Section, anchor: Anchor) => void;
}) {
  const columns = (Object.keys(PROPERTIES) as DisplayProperty[]).filter(
    (name) => name !== "identifier" && shown.has(name),
  );
  const heading = (section: Section, by: GroupBy, className: string) => (
    <tr
      className="group-row"
      data-phase={phaseOf(section, by)}
      {...(by === groupBy && onContextMenu((anchor) => openMenu(section, anchor)))}
    >
      <th colSpan={columns.length + 2} scope="rowgroup">
        <span className={className}>
          <GroupMark section={section} groupBy={by} />
          {section.name}
          <GroupCount section={section} />
        </span>
      </th>
    </tr>
  );
  return (
    <div className="table issues">
      <Sized columns={columns} sort={sort} setSort={setSort}>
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
                      <Pick name={issue.identifier} {...pickingOf(issue)} />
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
                      <td key={name} data-column={name}>
                        <Property name={name} issue={issue} named />
                      </td>
                    ))}
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>
        ))}
      </Sized>
    </div>
  );
}
