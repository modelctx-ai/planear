import type {
  Project,
  ProjectDisplay,
  ProjectFilter,
  ProjectProperty,
  ProjectView,
} from "../../../src/contract/index.ts";
import { endedSince } from "../lib/date.ts";
import { REGION, tr } from "../lib/i18n.ts";
import { PRIORITIES } from "../lib/names.ts";
import { fieldKey, type ProjectField } from "./fields.tsx";

export const PROPERTIES = {
  identifier: tr("短码", "Identifier"),
  progress: tr("现状", "Latest update"),
  health: tr("健康度", "Health"),
  priority: tr("优先级", "Priority"),
  lead: tr("负责人", "Lead"),
  team: tr("团队", "Team"),
  labels: tr("标签", "Labels"),
  startDate: tr("开始日期", "Start date"),
  targetDate: tr("目标日期", "Target date"),
  issues: tr("任务", "Issues"),
  state: tr("状态", "Status"),
  updated: tr("最近修改", "Updated"),
} as const satisfies Record<ProjectProperty, string>;
type Display = Omit<ProjectDisplay, "properties"> & { properties: ProjectProperty[] };
export interface ProjectQuery {
  filter: ProjectFilter;
  display: Display;
}
/** 改条件或显示选项，未给出的保持原样。 */
export type Update = (patch: { filter?: ProjectFilter } & Partial<Display>) => void;

export const NO_FILTER: ProjectFilter = {
  state: [],
  health: [],
  priority: [],
  lead: [],
  team: [],
  label: [],
};
export const DEFAULT_DISPLAY: Display = {
  layout: "list",
  groupBy: null,
  sort: null,
  ended: "all",
  emptyGroups: false,
  properties: ["health", "priority", "lead", "targetDate", "issues", "state"],
};

export const queryOf = (view: Pick<ProjectView, "filter" | "display">): ProjectQuery => ({
  filter: view.filter,
  display: { ...view.display, properties: view.display.properties ?? DEFAULT_DISPLAY.properties },
});

const STATES = ["active", "planned", "paused", "completed", "canceled"];
export const ratio = ({ completion: { done, total } }: Project) => (total ? done / total : 0);

export function compare(a: Project, b: Project, sort: Display["sort"]): number {
  const byName = a.name.localeCompare(b.name, REGION);
  if (!sort) return STATES.indexOf(a.state) - STATES.indexOf(b.state) || byName;
  const sign = sort.direction === "asc" ? 1 : -1;
  if (sort.field === "name") return byName * sign;
  if (sort.field === "completion") return (ratio(a) - ratio(b)) * sign || byName;
  if (sort.field === "priority") {
    const rank = (p: Project) => -Object.keys(PRIORITIES).indexOf(p.priority);
    return (rank(a) - rank(b)) * sign || byName;
  }
  const [x, y] = [a[sort.field], b[sort.field]];
  // 没有日期的总在最后。
  if (!x || !y) return Number(!x) - Number(!y) || byName;
  return x.localeCompare(y) * sign || byName;
}

export const isShown = ({ endedAt }: Project, { ended }: Display) =>
  !endedAt || ended === "all" || (ended !== "none" && endedAt >= endedSince(ended));

export interface Group {
  key: string;
  projects: Project[];
}
const FIXED: Partial<Record<ProjectField, string[]>> = {
  state: STATES,
  health: ["on_track", "at_risk", "off_track", ""],
  priority: Object.keys(PRIORITIES),
};
export function groupsOf(projects: Project[], field: ProjectField | null, empty: boolean): Group[] {
  if (!field) return [{ key: "", projects }];
  const byKey = Map.groupBy(projects, (project) => fieldKey(project, field));
  const keys = FIXED[field] ?? [...byKey.keys()].toSorted((a, b) => Number(!a) - Number(!b));
  return keys.flatMap((key) => {
    const own = byKey.get(key) ?? [];
    return own.length || empty ? [{ key, projects: own }] : [];
  });
}
