import type {
  OperationInput,
  Priority,
  Project,
  ProjectGroupField,
  ProjectHealth,
  ProjectState,
} from "../../../src/contract/index.ts";
import { labelMenu, memberItems, priorityItems } from "../common/choices.tsx";
import { read, write } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { HEALTH, PROJECT_STATES } from "../lib/names.ts";
import { HealthIcon, StateIcon, TeamIcon } from "../ui/icons.tsx";
import { attempt, type Menu, type MenuItem } from "../ui/overlay.tsx";

/** 项目属性的修改与菜单，概览、项目列表和看板共用。 */

type Change = Omit<OperationInput<"project.update">, "project" | "version">;

export const updateProject = (project: Project, change: Change) =>
  attempt(() =>
    write("project.update", { project: project.id, version: project.version, ...change }),
  );

/** 属性菜单也可一次改多个，全部成功或全部不改。 */
export type Targets = Project | Project[];
const listOf = (projects: Targets) => (Array.isArray(projects) ? projects : [projects]);
type SharedChange = Omit<OperationInput<"project.update_many">, "projects">;

export function changeProjects(targets: Targets, change: SharedChange) {
  const [first, ...rest] = listOf(targets);
  if (first && !rest.length) return updateProject(first, change);
  return attempt(() =>
    write("project.update_many", { projects: listOf(targets).map(({ id }) => id), ...change }),
  );
}
/** 全部相同时的取值，不同时为 undefined。 */
export function common<T>(targets: Targets, pickFrom: (project: Project) => T): T | undefined {
  const [first, ...rest] = listOf(targets).map(pickFrom);
  return rest.every((value) => value === first) ? first : undefined;
}

export const PROJECT_FIELDS = {
  state: tr("状态", "Status"),
  health: tr("健康度", "Health"),
  priority: tr("优先级", "Priority"),
  lead: tr("负责人", "Lead"),
  team: tr("团队", "Team"),
} as const satisfies Record<ProjectGroupField, string>;
export type ProjectField = ProjectGroupField;

/** 某个属性的全部取值。空字符串表示未设置。 */
export async function fieldItems(
  field: ProjectField,
  isSelected: (key: string) => boolean,
  run: (key: string) => void,
): Promise<MenuItem[]> {
  const items = async (): Promise<MenuItem[]> => {
    switch (field) {
      case "state":
        return (Object.keys(PROJECT_STATES) as ProjectState[]).map((key) => ({
          key,
          label: PROJECT_STATES[key],
          icon: <StateIcon state={key} />,
          run: () => run(key),
        }));
      case "health":
        return [
          {
            key: "",
            label: tr("未填写", "Not set"),
            icon: <HealthIcon health={null} />,
            run: () => run(""),
          },
          ...(Object.keys(HEALTH) as ProjectHealth[]).map((key) => ({
            key,
            label: HEALTH[key],
            icon: <HealthIcon health={key} />,
            run: () => run(key),
          })),
        ];
      case "priority":
        return priorityItems(undefined, run);
      case "lead":
        return memberItems(undefined, (id) => run(id ?? ""), tr("无负责人", "No lead"));
      case "team":
        return [
          {
            key: "",
            label: tr("无团队", "No team"),
            icon: <TeamIcon team={null} />,
            run: () => run(""),
          },
          ...(await read("team.list", {})).map((team) => ({
            key: team.id,
            label: team.name,
            icon: <TeamIcon team={team} />,
            run: () => run(team.id),
          })),
        ];
    }
  };
  return (await items()).map((item) => ({ ...item, selected: isSelected(item.key) }));
}

export const fieldKey = (project: Project, field: ProjectField): string =>
  (field === "lead" || field === "team" ? project[field]?.id : project[field]) ?? "";

/** 把某个属性改为 fieldItems 给出的取值。 */
export function setField(projects: Targets, field: ProjectField, key: string) {
  switch (field) {
    case "state":
      return changeProjects(projects, { state: key as ProjectState });
    case "health":
      return changeProjects(projects, { health: (key || null) as ProjectHealth | null });
    case "priority":
      return changeProjects(projects, { priority: key as Priority });
    case "lead":
      return changeProjects(projects, { lead: key || null });
    case "team":
      return changeProjects(projects, { team: key || null });
  }
}

export const fieldMenu = async (projects: Targets, field: ProjectField): Promise<Menu> => ({
  placeholder: PROJECT_FIELDS[field],
  items: await fieldItems(
    field,
    (key) => key === common(projects, (project) => fieldKey(project, field)),
    (key) => void setField(projects, field, key),
  ),
});

/** 多个时，全部都有的标签才算已选。 */
export function projectLabelMenu(targets: Targets) {
  const [first, ...rest] = listOf(targets);
  const shared = (first?.labels ?? []).filter(({ id }) =>
    rest.every(({ labels }) => labels.some((label) => label.id === id)),
  );
  return labelMenu(shared, (change) =>
    write("project.update_many", { projects: listOf(targets).map(({ id }) => id), ...change }),
  );
}
