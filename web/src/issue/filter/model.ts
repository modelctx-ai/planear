import type { Filter, FilterCondition } from "../../../../src/contract/index.ts";
import { plural, tr } from "../../lib/i18n.ts";

/** 条件组：一组条件和它们之间的「且」「或」。 */
export interface Group {
  mode: "all" | "any";
  items: Filter[];
}
export const JOINERS = { all: tr("且", "and"), any: tr("或", "or") } as const;
export const OTHER = { all: "any", any: "all" } as const;

export const isGroup = (filter: Filter): filter is Exclude<Filter, FilterCondition> =>
  "all" in filter || "any" in filter;
export const groupOf = (filter: Filter): Group => {
  if ("any" in filter) return { mode: "any", items: filter.any };
  return { mode: "all", items: "all" in filter ? filter.all : [filter] };
};
export const filterOf = ({ mode, items }: Group): Filter =>
  mode === "any" ? { any: items } : { all: items };

/** 某个条件之外的范围，用来统计换成其他值会有多少。 */
export const around = ({ mode, items }: Group, index: number, within: Filter): Filter =>
  mode === "all" ? { all: [within, ...items.filter((_, i) => i !== index)] } : within;

/** 写入某个条件所在的位置，空值为移除。菜单打开期间反复调用时，以最后一次为准。 */
export type Put = (next: Filter | null) => void;

export const slot =
  ({ items }: Group, index: number, change: (items: Filter[]) => void): Put =>
  (next) => {
    if (index < 0) change(next ? [...items, next] : items);
    else change(next ? items.with(index, next) : items.filter((_, i) => i !== index));
  };

export const PICKS = {
  phase: tr("状态", "Status"),
  status: tr("具体状态", "Exact status"),
  priority: tr("优先级", "Priority"),
  estimate: tr("预估", "Estimate"),
  label: tr("标签", "Label"),
  assignee: tr("经办人", "Assignee"),
  creator: tr("创建者", "Creator"),
  claimant: tr("领取者", "Claimant"),
  claimant_session: tr("会话", "Session"),
  follower: tr("关注者", "Subscriber"),
  question_addressee: tr("答复对象", "Question for"),
  project: tr("项目", "Project"),
  team: tr("团队", "Team"),
  cycle: tr("周期", "Cycle"),
  milestone: tr("里程碑", "Milestone"),
  project_label: tr("项目标签", "Project label"),
  issue: tr("任务", "Issue"),
  parent: tr("父任务", "Parent issue"),
  assignee_kind: tr("经办人类型", "Assignee type"),
  creator_kind: tr("创建者类型", "Creator type"),
  archived: tr("归档", "Archived"),
} as const;
export type Pick = keyof typeof PICKS;

export const DATES = {
  due: tr("截止日期", "Due date"),
  created: tr("创建日期", "Created date"),
  updated: tr("最近活动", "Updated date"),
  ended: tr("结束日期", "Completed date"),
} as const;
export type DateField = keyof typeof DATES;
export type DateCondition = Extract<FilterCondition, { op: "between" }>;

export const WORDS = {
  text: tr("包含", "Contains"),
  comment: tr("评论包含", "Comments contain"),
} as const;

export const OPERATORS = {
  in: tr("是", "is"),
  not_in: tr("不是", "is not"),
  any: tr("含任一", "includes any of"),
  all: tr("全含", "includes all of"),
  none: tr("不含", "includes none of"),
} as const;
export type Operator = keyof typeof OPERATORS;
/** 其余字段只能是「属于其中之一」。 */
export const operatorsOf = (field: string): Operator[] => {
  if (field === "label") return ["any", "all", "none"];
  if (field === "project_label") return ["any", "none"];
  if (["claimant_session", "issue", "parent", "question_addressee"].includes(field)) return ["in"];
  return ["in", "not_in"];
};
export const ARCHIVED = {
  only: tr("仅归档", "Archived only"),
  all: tr("含归档", "Including archived"),
  deleted: tr("已删除", "Deleted"),
} as const;

export const valuesOf = (condition: Filter | null): string[] =>
  condition && "values" in condition ? condition.values.map(String) : [];
export function daysName(days: number): string {
  const named = {
    "-1": tr("昨天", "yesterday"),
    0: tr("今天", "today"),
    1: tr("明天", "tomorrow"),
  }[days];
  if (named) return named;
  const count = Math.abs(days);
  return `${count % 7 ? tr(`${count} 天`, `${plural(count, "day")}`) : tr(`${count / 7} 周`, `${plural(count / 7, "week")}`)}${days < 0 ? tr("前", " ago") : tr("后", " from now")}`;
}

export const RANGES = {
  from: tr("不早于", "on or after"),
  to: tr("不晚于", "on or before"),
  on: tr("是", "is"),
  between: tr("介于", "between"),
} as const;
export type Range = keyof typeof RANGES;
export const rangeOf = ({ from, to }: DateCondition): Range => {
  if (!to) return "from";
  if (!from) return "to";
  return from === to ? "on" : "between";
};
