import { Fragment } from "react";
import { Link } from "wouter";
import type { DisplayProperty, GroupBy, Issue } from "../../../src/contract/index.ts";
import { tr } from "../lib/i18n.ts";
import { PROPERTIES } from "../lib/names.ts";
import { issuePath } from "../lib/paths.ts";
import { GroupMark } from "./group.tsx";
import { classOf, type Picking, Property, pointerOf } from "./row.tsx";
import type { Section } from "./sections.ts";
import { Pick } from "./selection.tsx";
import { Signals } from "./signals.tsx";

export function TableView({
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
            <th scope="col">{tr("编号", "ID")}</th>
            <th scope="col">{tr("标题", "Title")}</th>
            {columns.map((name) => (
              <th key={name} scope="col" data-column={name}>
                {PROPERTIES[name]}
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
      </table>
    </div>
  );
}
