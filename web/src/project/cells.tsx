import { Link } from "wouter";
import type {
  Priority,
  Project,
  ProjectHealth,
  ProjectProperty,
  ProjectState,
} from "../../../src/contract/index.ts";
import { useRead } from "../lib/api.ts";
import { ago } from "../lib/date.ts";
import { tr } from "../lib/i18n.ts";
import { HEALTH, PRIORITIES, PROJECT_STATES } from "../lib/names.ts";
import { Avatar, LabelChip, Time } from "../ui/bits.tsx";
import { HealthIcon, PriorityIcon, StateIcon, TeamIcon } from "../ui/icons.tsx";
import { showMenu } from "../ui/overlay.tsx";
import { fieldMenu, type ProjectField } from "./fields.tsx";
import { type Group, ratio } from "./query.ts";

export type Fixed = "state" | "health" | "priority";
export function valueName(field: Fixed, key: string) {
  if (field === "state") return PROJECT_STATES[key as ProjectState];
  if (field === "priority") return PRIORITIES[key as Priority];
  return HEALTH[key as ProjectHealth] ?? tr("未填写", "Not set");
}

export function GroupTitle({ group, field }: { group: Group; field: ProjectField }) {
  const { data: teams } = useRead("team.list", {}, field === "team");
  const [first] = group.projects;
  // 空组没有项目可取，固定取值的属性由 key 得出，空团队从目录中查。
  const lead = first?.lead ?? null;
  const team = first?.team ?? teams?.find((t) => t.id === group.key) ?? null;
  const value = { [field]: group.key || null, lead, team } as unknown as Pick<
    Project,
    ProjectField
  >;
  const name =
    field === "lead"
      ? (lead?.name ?? tr("无负责人", "No lead"))
      : field === "team"
        ? (team?.name ?? tr("无团队", "No team"))
        : valueName(field, group.key);
  return (
    <>
      <FieldIcon project={value} field={field} />
      {name}
      <span className="count">{group.projects.length}</span>
    </>
  );
}

function FieldIcon({
  project,
  field,
}: {
  project: Pick<Project, ProjectField>;
  field: ProjectField;
}) {
  if (field === "state") return <StateIcon state={project.state} />;
  if (field === "health") return <HealthIcon health={project.health} />;
  if (field === "priority") return <PriorityIcon priority={project.priority} />;
  if (field === "team") return <TeamIcon team={project.team} />;
  return <Avatar member={project.lead} />;
}

/** 点击即改的属性。 */
export const FieldButton = ({ project, field }: { project: Project; field: ProjectField }) => (
  <button
    type="button"
    className="bare"
    onClick={(event) => void showMenu(fieldMenu(project, field), event.currentTarget)}
  >
    <FieldIcon project={project} field={field} />
  </button>
);

/** 两周没有更新的淡显。从没写过动态的，点击去写。 */
function Health({ project }: { project: Project }) {
  const { health, lastUpdateAt } = project;
  if (!health && !lastUpdateAt)
    return (
      <Link href={`/project/${project.key}?write`} className="muted silent">
        {tr("无动态", "No updates")}
      </Link>
    );
  const old = lastUpdateAt && Date.now() - Date.parse(lastUpdateAt) > 14 * 86_400_000;
  return (
    <button
      type="button"
      className={old ? "bare health-cell old" : "bare health-cell"}
      title={[project.progress, lastUpdateAt && ago(new Date(lastUpdateAt))]
        .filter(Boolean)
        .join("\n")}
      onClick={(event) => void showMenu(fieldMenu(project, "health"), event.currentTarget)}
    >
      <HealthIcon health={health} /> {valueName("health", health ?? "")}
    </button>
  );
}

export function Cell({ project, name }: { project: Project; name: ProjectProperty }) {
  switch (name) {
    case "identifier":
      return <span className="identifier">{project.key}</span>;
    case "progress":
      return <span className="muted">{project.progress}</span>;
    case "health":
      return <Health project={project} />;
    case "priority":
    case "lead":
    case "team":
      return <FieldButton project={project} field={name} />;
    case "labels":
      return (
        <span className="cell">
          {project.labels.map((label) => (
            <LabelChip key={label.id} label={label} />
          ))}
        </span>
      );
    case "state":
      return (
        <span className="cell">
          <FieldButton project={project} field="state" />
          {project.completion.total > 0 && (
            <span className="ratio">{Math.floor(ratio(project) * 100)}%</span>
          )}
        </span>
      );
    case "issues":
      return <span className="ratio">{project.completion.total}</span>;
    case "startDate":
    case "targetDate": {
      const date = project[name];
      return date && <Time at={date} date />;
    }
    case "updated":
      return <Time at={project.updatedAt} />;
  }
}
