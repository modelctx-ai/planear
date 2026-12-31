import { SlidersHorizontal } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import type {
  DisplayProperty,
  EndedRange,
  Filter,
  GroupBy,
  Sort,
  ViewDisplay,
} from "../../src/contract/index.ts";
import { useRead } from "./api.ts";
import { dateOf } from "./bits.tsx";
import { tr } from "./i18n.ts";
import { ENDED, GROUPS, PROPERTIES, SORTS } from "./names.ts";
import { IconButton } from "./ui.tsx";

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
  properties: null,
};
const DEFAULT_PROPERTIES: DisplayProperty[] = [
  "identifier",
  "status",
  "priority",
  "labels",
  "subIssues",
  "dueDate",
  "assignee",
  "updated",
];
export const propertiesOf = (display: Pick<ViewDisplay, "properties">): ReadonlySet<string> =>
  new Set(display.properties ?? DEFAULT_PROPERTIES);

/** GraphQL 把省略的字段返回为 null，作为条件传回时须再省略。 */
export const groupByOf = (group: GroupBy | null): GroupBy | null =>
  group && {
    field: group.field,
    ...(group.labelGroup && { labelGroup: group.labelGroup }),
  };

const ENDED_DAYS = { day: 1, week: 7, month: 30 } as const;
/** 某个结束范围最早包含的日期，按浏览器时区。 */
export function endedSince(range: Exclude<EndedRange, "all" | "none">): string {
  const from = new Date();
  from.setDate(from.getDate() - ENDED_DAYS[range]);
  return dateOf(from);
}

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

/** 工具栏上的「显示」按钮与面板，内容由各页面给出。 */
export function DisplayPanel({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = box.current;
    const at = root.current?.getBoundingClientRect();
    if (!open || !element || !at) return;
    element.showModal();
    element.style.top = `${at.bottom + 6}px`;
    element.style.left = `${Math.max(8, at.right - element.offsetWidth)}px`;
  }, [open]);
  return (
    <div ref={root}>
      <IconButton label={tr("显示", "Display")} pressed={open} onClick={() => setOpen(true)}>
        <SlidersHorizontal />
      </IconButton>
      {open && (
        <dialog
          ref={box}
          className="menu anchored panel"
          aria-label={tr("显示", "Display")}
          onClose={() => setOpen(false)}
          onKeyDown={(event) => event.stopPropagation()}
          onClick={(event) => event.target === event.currentTarget && setOpen(false)}
        >
          <div>{children}</div>
        </dialog>
      )}
    </div>
  );
}

export function Segments<K extends string>({
  options,
  value,
  onChange,
}: {
  options: Record<K, readonly [name: string, icon: ReactNode]>;
  value: K;
  onChange: (value: K) => void;
}) {
  return (
    <div className="segments">
      {(Object.keys(options) as K[]).map((key) => (
        <button key={key} type="button" aria-pressed={key === value} onClick={() => onChange(key)}>
          {options[key][1]} {options[key][0]}
        </button>
      ))}
    </div>
  );
}

export function Choice({
  label,
  value,
  options,
  onChange,
  children,
}: {
  label: string;
  value: string;
  options: [value: string, name: string][];
  onChange: (value: string) => void;
  children?: ReactNode;
}) {
  return (
    <div className="setting">
      <span className="grow">{label}</span>
      {children}
      <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map(([key, name]) => (
          <option key={key} value={key}>
            {name}
          </option>
        ))}
      </select>
    </div>
  );
}

export function Switch({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="setting">
      <span className="grow">{label}</span>
      <input
        type="checkbox"
        role="switch"
        aria-checked={checked}
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
    </label>
  );
}

export function Chips<K extends string>({
  names,
  chosen,
  onChange,
}: {
  names: Record<K, string>;
  chosen: ReadonlySet<string>;
  onChange: (chosen: K[]) => void;
}) {
  const keys = Object.keys(names) as K[];
  return (
    <fieldset className="chips" aria-label={tr("显示属性", "Display properties")}>
      {keys.map((key) => (
        <button
          key={key}
          type="button"
          className="chip"
          aria-pressed={chosen.has(key)}
          onClick={() => onChange(keys.filter((k) => chosen.has(k) !== (k === key)))}
        >
          {names[key]}
        </button>
      ))}
    </fieldset>
  );
}

const groupKey = (group: GroupBy | null) => (group ? (group.labelGroup ?? group.field) : "");

/** 任务列表与看板的显示选项。 */
export function IssueDisplayPanel({
  display,
  layouts,
  update,
}: {
  display: ViewDisplay;
  layouts: Record<ViewDisplay["layout"], [string, ReactNode]>;
  update: (patch: Partial<ViewDisplay>) => void;
}) {
  const { data: labelGroups = [] } = useRead("label_group.list", {});
  const fields = [
    "status",
    "phase",
    "project",
    "assignee",
    "priority",
    "milestone",
    "cycle",
    "team",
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
          update({ groupBy, ...(same && { subGroupBy: null }) });
        }}
      />
      {!board && display.groupBy && (
        <Choice
          label={tr("子分组", "Sub-grouping")}
          value={groupKey(display.subGroupBy)}
          options={groups.filter(([key]) => !key || key !== groupKey(display.groupBy))}
          onChange={(key) => update({ subGroupBy: groupOf(key) })}
        />
      )}
      <SortChoice
        names={SORTS}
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
        names={PROPERTIES}
        chosen={propertiesOf(display)}
        onChange={(properties) => update({ properties })}
      />
    </DisplayPanel>
  );
}

/** 排序字段与方向。sort 为空时用默认次序。 */
export function SortChoice<F extends string>({
  names,
  sort,
  ascending,
  onChange,
}: {
  names: Record<F, string>;
  sort: { field: F; direction: Sort["direction"] } | undefined;
  /** 默认升序的字段，其余默认降序。 */
  ascending: NoInfer<F>[];
  onChange: (sort: { field: F; direction: Sort["direction"] } | null) => void;
}) {
  return (
    <Choice
      label={tr("排序", "Ordering")}
      value={sort?.field ?? ""}
      options={[["", tr("默认", "Default")], ...(Object.entries(names) as [string, string][])]}
      onChange={(key) => {
        const field = key as F;
        const direction = ascending.includes(field) ? "asc" : "desc";
        onChange(key ? { field, direction } : null);
      }}
    >
      {sort && (
        <button
          type="button"
          className="quiet"
          onClick={() =>
            onChange({ ...sort, direction: sort.direction === "asc" ? "desc" : "asc" })
          }
        >
          {sort.direction === "asc" ? tr("升序", "Ascending") : tr("降序", "Descending")}
        </button>
      )}
    </Choice>
  );
}
