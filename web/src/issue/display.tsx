import type { ReactNode } from "react";
import type {
  DisplayProperty,
  EndedRange,
  Filter,
  GroupBy,
  ViewDisplay,
} from "../../../src/contract/index.ts";
import { useRead } from "../lib/api.ts";
import { ENDED_DAYS } from "../lib/date.ts";
import { tr } from "../lib/i18n.ts";
import { ENDED, GROUPS, PROPERTIES, SORTS } from "../lib/names.ts";
import { Chips, Choice, DisplayPanel, Segments, SortChoice, Switch } from "../ui/controls.tsx";
import { useEstimated } from "./estimate.tsx";

/** 与契约中 ViewDisplay 的默认值一致。 */
export const DISPLAY: ViewDisplay = {
  layout: "list",
  groupBy: null,
  subGroupBy: null,
  sort: [],
  ended: "all",
  subIssues: true,
  nested: false,
  emptyGroups: false,
  hiddenGroups: [],
  properties: null,
};
const DEFAULT_PROPERTIES: DisplayProperty[] = [
  "identifier",
  "status",
  "priority",
  "estimate",
  "labels",
  "subIssues",
  "project",
  "dueDate",
  "assignee",
  "created",
];
export const propertiesOf = (display: Pick<ViewDisplay, "properties">): ReadonlySet<string> =>
  new Set(display.properties ?? DEFAULT_PROPERTIES);

/** GraphQL 把省略的字段返回为 null，作为条件传回时须再省略。 */
export const groupByOf = (group: GroupBy | null): GroupBy | null =>
  group && {
    field: group.field,
    ...(group.labelGroup && { labelGroup: group.labelGroup }),
  };

/** 显示选项隐藏的任务也由服务端筛掉，分组数量因此与列表一致。 */
export function hidingFilter({ ended, subIssues }: ViewDisplay): Filter[] {
  const open: Filter = { field: "phase", op: "not_in", values: ["done", "canceled"] };
  const filters: Filter[] = [];
  if (ended === "none") filters.push(open);
  else if (ended !== "all") {
    const from = `today-${ENDED_DAYS[ended]}`;
    filters.push({ any: [open, { field: "ended", op: "between", from }] });
  }
  if (!subIssues) filters.push({ field: "top_level", op: "is", value: true });
  return filters;
}

const groupKey = (group: GroupBy | null) => (group ? (group.labelGroup ?? group.field) : "");

/** 任务列表与看板的显示选项。 */
export function IssueDisplayPanel({
  display,
  layouts,
  update,
  reset,
}: {
  display: ViewDisplay;
  layouts: Record<ViewDisplay["layout"], [string, ReactNode]>;
  update: (patch: Partial<ViewDisplay>) => void;
  /** 与默认不同时才有。 */
  reset?: (() => void) | undefined;
}) {
  const { data: labelGroups = [] } = useRead("label_group.list", {});
  const estimated = useEstimated().any;
  /** 没有团队使用预估时不列出它。 */
  const offered = <T extends { estimate: string }>(names: T): T => {
    const { estimate: _, ...rest } = names;
    return estimated ? names : (rest as T);
  };
  const fields = [
    "status",
    "phase",
    "project",
    "assignee",
    "priority",
    "milestone",
    "cycle",
    "team",
    "label",
  ] as const;
  const groups: [string, string][] = [
    ["", tr("不分组", "No grouping")],
    ...fields.map((field): [string, string] => [field, GROUPS[field]]),
    ...labelGroups.map((g): [string, string] => [g.id, g.name]),
  ];
  const groupOf = (key: string): GroupBy | null => {
    if (!key) return null;
    const field = fields.find((f) => f === key);
    return field ? { field } : { field: "label_group", labelGroup: key };
  };
  const [sort] = display.sort;
  const board = display.layout === "board";
  return (
    <DisplayPanel>
      <Segments
        options={layouts}
        value={display.layout}
        onChange={(layout) => update({ layout })}
      />
      <Choice
        label={board ? tr("列", "Columns") : tr("分组", "Grouping")}
        value={groupKey(display.groupBy) || (board ? "phase" : "")}
        options={board ? groups.slice(1) : groups}
        onChange={(key) => {
          const groupBy = groupOf(key);
          const same = !groupBy || key === groupKey(display.subGroupBy);
          update({ groupBy, hiddenGroups: [], ...(same && { subGroupBy: null }) });
        }}
      />
      {(board || display.groupBy) && (
        <Choice
          label={board ? tr("行", "Rows") : tr("子分组", "Sub-grouping")}
          value={groupKey(display.subGroupBy)}
          options={groups.filter(([key]) => !key || key !== (groupKey(display.groupBy) || "phase"))}
          onChange={(key) => update({ subGroupBy: groupOf(key) })}
        />
      )}
      <SortChoice
        names={offered(SORTS)}
        sort={sort}
        ascending={["due", "identifier", "manual"]}
        onChange={(next) => update({ sort: next ? [next] : [] })}
      />
      <hr />
      <Choice
        label={tr("已结束的任务", "Completed issues")}
        value={display.ended}
        options={Object.entries(ENDED)}
        onChange={(ended) => update({ ended: ended as EndedRange })}
      />
      <Switch
        label={tr("子任务", "Sub-issues")}
        checked={display.subIssues}
        onChange={(subIssues) => update({ subIssues })}
      />
      {display.layout === "list" && display.subIssues && (
        <Switch
          label={tr("嵌套子任务", "Nested sub-issues")}
          checked={display.nested}
          onChange={(nested) => update({ nested })}
        />
      )}
      {(display.groupBy || board) && (
        <Switch
          label={tr("空分组", "Empty groups")}
          checked={display.emptyGroups}
          onChange={(emptyGroups) => update({ emptyGroups })}
        />
      )}
      <hr />
      <Chips
        names={offered(PROPERTIES)}
        chosen={propertiesOf(display)}
        onChange={(properties) => update({ properties })}
      />
      {reset && (
        <button type="button" className="quiet reset" onClick={reset}>
          {tr("恢复默认", "Reset to default")}
        </button>
      )}
    </DisplayPanel>
  );
}
