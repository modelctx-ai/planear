import { useMemo } from "react";
import type { Filter, GroupBy, Issue, Phase, Priority } from "../../../src/contract/index.ts";
import { useRead } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { cycleName, PHASES, PRIORITIES } from "../lib/names.ts";

export interface Section {
  key: string | null;
  name: string;
  count: number;
  items: Issue[];
}

/** 任务归入的组。按团队分组时要查所属项目的团队。 */
export function useKeysOf() {
  const { data: projects } = useRead("project.list", {});
  return useMemo(() => {
    const teams = new Map(projects?.map((p) => [p.id, p.team?.id ?? null]));
    return (issue: Issue, groupBy: GroupBy) => keysOf(issue, groupBy, teams);
  }, [projects]);
}

function keysOf(
  issue: Issue,
  { field, labelGroup }: GroupBy,
  teams: ReadonlyMap<string, string | null>,
): (string | null)[] {
  switch (field) {
    case "project":
      return [issue.projectId];
    case "phase":
      return [issue.phase];
    case "status":
      return [issue.status.id];
    case "assignee":
      return [issue.assignee?.id ?? null];
    case "priority":
      return [issue.priority];
    case "milestone":
      return [issue.milestone?.id ?? null];
    case "cycle":
      return [issue.cycle?.id ?? null];
    case "team":
      return [teams.get(issue.projectId) ?? null];
    case "label_group": {
      const ids = issue.labels.filter((l) => l.group?.id === labelGroup).map((l) => l.id);
      return ids.length ? ids : [null];
    }
  }
}

const EMPTY_NAMES: Partial<Record<GroupBy["field"], string>> = {
  assignee: tr("无经办人", "No assignee"),
  label_group: tr("无标签", "No labels"),
  milestone: tr("无里程碑", "No milestone"),
  cycle: tr("无周期", "No cycle"),
  team: tr("无团队", "No team"),
};
const LIST_PHASES: Phase[] = ["in_review", "in_progress", "todo", "backlog", "done", "canceled"];

/** 某个分组的全部取值，含没有任务的。 */
function useAllValues(groupBy: GroupBy | null, project: string | undefined, enabled: boolean) {
  const on = (field: GroupBy["field"]) => enabled && groupBy?.field === field;
  const { data: detail } = useRead(
    "project.get",
    { project: project ?? "" },
    (on("status") || on("milestone")) && project !== undefined,
  );
  const { data: projects } = useRead("project.list", {}, on("project"));
  const { data: members } = useRead("member.list", {}, on("assignee"));
  const { data: labels } = useRead("label.list", {}, on("label_group"));
  const { data: teams } = useRead("team.list", {}, on("team"));
  return useMemo<{ key: string | null; name: string }[]>(() => {
    const listed = (items: { id: string; name: string }[] = []) =>
      items.map(({ id, name }) => ({ key: id, name }));
    const none = { key: null, name: "" };
    if (!enabled) return [];
    switch (groupBy?.field) {
      case "phase":
        return Object.keys(PHASES).map((key) => ({ key, name: "" }));
      case "priority":
        return Object.keys(PRIORITIES).map((key) => ({ key, name: "" }));
      case "status":
        return listed(detail?.statuses);
      case "milestone":
        return [...listed(detail?.milestones), none];
      case "team":
        return [...listed(teams), none];
      case "project":
        return listed(projects);
      case "assignee":
        return [...listed(members?.filter((m) => !m.disabled)), none];
      case "label_group":
        return [
          ...listed(labels?.filter((l) => l.group?.id === groupBy.labelGroup && !l.disabled)),
          none,
        ];
      default:
        return [];
    }
  }, [enabled, groupBy, detail, projects, members, labels, teams]);
}

/** 组的次序与数量由服务端给出，成员在本地归入。 */
export function useSections(
  items: Issue[],
  filter: Filter,
  groupBy: GroupBy | null,
  {
    board = false,
    empty = false,
    project,
  }: { board?: boolean; empty?: boolean; project?: string | undefined } = {},
): Section[] {
  const { data } = useRead(
    "issue.groups",
    { filter, groupBy: groupBy ?? { field: "phase" } },
    groupBy !== null,
  );
  // 看板保留空列，任务才能拖进去。
  const fixed = board && ["phase", "priority", "status"].includes(groupBy?.field ?? "");
  const keysOf = useKeysOf();
  const values = useAllValues(groupBy, project, empty || fixed);
  return useMemo<Section[]>(() => {
    if (!groupBy) return [{ key: null, name: "", count: items.length, items }];
    const found = data?.groups ?? [];
    let groups = [
      ...values.map((v) => found.find((g) => g.key === v.key) ?? { ...v, count: 0 }),
      ...found.filter((g) => !values.some((v) => v.key === g.key)),
    ];
    if (groupBy.field === "phase") {
      if (!board) {
        const order = (key: string | null) => LIST_PHASES.indexOf(key as Phase);
        groups = groups.toSorted((a, b) => order(a.key) - order(b.key));
      } else if (!empty) groups = groups.filter((g) => g.key !== "canceled" || g.count > 0);
    }
    const nameOf = (key: string | null, name: string, first: Issue | undefined) => {
      if (key === null) return EMPTY_NAMES[groupBy.field] ?? tr("无", "None");
      if (groupBy.field === "phase") return PHASES[key as Phase];
      if (groupBy.field === "priority") return PRIORITIES[key as Priority];
      if (groupBy.field === "cycle" && first?.cycle) {
        return `${first.cycle.teamKey} ${cycleName(first.cycle)}`;
      }
      // 在单个项目内不重复写项目短码。
      const inProject = project && (groupBy.field === "status" || groupBy.field === "milestone");
      return inProject ? name.replace(/^[A-Z][A-Z0-9]*\//, "") : name;
    };
    return groups.map(({ key, name, count }) => {
      const own = items.filter((issue) => keysOf(issue, groupBy).includes(key));
      return { key, name: nameOf(key, name, own[0]), count, items: own };
    });
  }, [keysOf, project, items, data, groupBy, values, board, empty]);
}

interface Line {
  issue: Issue;
  depth: number;
  /** 父任务不在本组，只为说明子任务的归属而显示。 */
  context: boolean;
}

/** 把子任务排到父任务之下。父任务不在结果中的按顶层显示。 */
export function nest(items: Issue[], all: ReadonlyMap<string, Issue>): Line[] {
  const own = new Set(items.map((issue) => issue.id));
  const children = new Map<string, Issue[]>();
  const roots: Issue[] = [];
  const attach = (issue: Issue) => {
    if (children.has(issue.id)) return;
    children.set(issue.id, []);
    const parent = issue.parentId ? all.get(issue.parentId) : undefined;
    if (!parent) {
      roots.push(issue);
      return;
    }
    attach(parent);
    children.get(parent.id)?.push(issue);
  };
  for (const issue of items) attach(issue);
  const lines = (issue: Issue, depth: number): Line[] => [
    { issue, depth, context: !own.has(issue.id) },
    ...(children.get(issue.id) ?? []).flatMap((child) => lines(child, depth + 1)),
  ];
  return roots.flatMap((issue) => lines(issue, 0));
}
