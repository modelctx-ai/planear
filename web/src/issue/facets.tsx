import { Fragment, type ReactNode, useState } from "react";
import type { Filter, FilterCondition, GroupBy, IssueGroup } from "../../../src/contract/index.ts";
import { useRead } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { GROUPS } from "../lib/names.ts";
import { groupOf, isGroup, valuesOf } from "./filter/model.ts";
import { GroupMark } from "./group.tsx";
import { EMPTY_NAMES, nameOfGroup } from "./sections.ts";

const FIELDS = ["assignee", "label", "priority", "project"] as const;
type Field = (typeof FIELDS)[number];

const conditionOf = (field: Field, key: string | null): Filter => {
  if (key === null) return { field, op: "empty" } as FilterCondition;
  return { field, op: field === "label" ? "any" : "in", values: [key] } as FilterCondition;
};

/** 当前结果按经办人、标签等的分布，点一项即按它筛选，再点取消。 */
export function Facets({
  scope,
  filter,
  edit,
  project,
  children,
}: {
  scope: Filter;
  filter: Filter;
  edit: (filter: Filter) => void;
  project: string | undefined;
  children?: ReactNode;
}) {
  const fields = FIELDS.filter((field) => field !== "project" || !project);
  const [field, setField] = useState<Field>("assignee");
  const groupBy: GroupBy = { field };
  const { data } = useRead("issue.groups", { filter: scope, groupBy });
  const { mode, items } = groupOf(filter);
  const indexOf = (group: IssueGroup) =>
    items.findIndex(
      (item) =>
        !isGroup(item) &&
        item.field === field &&
        (group.key === null ? item.op === "empty" : valuesOf(item).join() === group.key),
    );
  const toggle = (group: IssueGroup) => {
    const at = indexOf(group);
    const rest = items.filter((_, index) => index !== at);
    const next = at >= 0 ? rest : [conditionOf(field, group.key)];
    if (at >= 0) edit(mode === "any" && rest.length ? { any: rest } : { all: rest });
    // 「或」连接的条件作为一个整体，再与新条件取交集。
    else edit({ all: [...(mode === "any" ? [filter] : items), ...next] });
  };
  return (
    <aside className="facets" aria-label={tr("统计", "Breakdown")}>
      {children}
      <div className="tabs">
        {fields.map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={name === field}
            onClick={() => setField(name)}
          >
            {GROUPS[name]}
          </button>
        ))}
      </div>
      {data?.groups.map((group) => (
        <Fragment key={group.key}>
          <button
            type="button"
            className="facet"
            aria-pressed={indexOf(group) >= 0}
            onClick={() => toggle(group)}
          >
            <GroupMark section={{ ...group, items: [] }} groupBy={groupBy} />
            <span className="grow truncate">
              {group.key === null ? EMPTY_NAMES[field] : nameOfGroup(groupBy, group)}
            </span>
            <span className="count">{group.count}</span>
          </button>
        </Fragment>
      ))}
    </aside>
  );
}
