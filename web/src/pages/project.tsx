import { Plus, UsersRound } from "lucide-react";
import { Fragment, useMemo } from "react";
import type { Filter, Project } from "../../../src/contract/index.ts";
import { EventFeed } from "../common/activity.tsx";
import { Editable } from "../common/editable.tsx";
import { ItemLink } from "../common/links.tsx";
import { Browser, type Query } from "../issue/browser.tsx";
import { DISPLAY } from "../issue/display.tsx";
import { useRead, write } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { HEALTH, PRIORITIES, PROJECT_STATES } from "../lib/names.ts";
import { useVisited } from "../lib/recent.ts";
import {
  openFieldMenu,
  openProjectLabelMenu,
  PROJECT_FIELDS,
  type ProjectField,
  updateProject,
} from "../project/fields.tsx";
import { ProjectHeader, ProjectTabs, ProjectTitle } from "../project/header.tsx";
import { Milestones } from "../project/milestones.tsx";
import { Repositories } from "../project/repositories.tsx";
import { ProjectUpdates, writeUpdate } from "../project/updates.tsx";
import { Avatar, LabelChip, None, Progress } from "../ui/bits.tsx";
import { DateInput, IconButton } from "../ui/controls.tsx";
import { HealthIcon, PriorityIcon, StateIcon } from "../ui/icons.tsx";
import { Failed } from "../ui/page.tsx";

const BOARD: Query = {
  filter: { all: [] },
  display: { ...DISPLAY, layout: "board", groupBy: { field: "phase" }, ended: "month" },
};

export function ProjectIssues({ project }: { project: string }) {
  const scope = useMemo<Filter>(
    () => ({ field: "project", op: "in", values: [project] }),
    [project],
  );
  return (
    <Browser
      title={<ProjectTitle project={project} />}
      tabs={<ProjectTabs project={project} />}
      scope={scope}
      defaults={BOARD}
      project={project}
    />
  );
}

export function ProjectOverview({ project: key }: { project: string }) {
  const { data: project, error } = useRead("project.get", { project: key });
  useVisited(
    project && {
      kind: "project",
      id: project.id,
      name: `${project.key} ${project.name}`,
      href: `/project/${project.key}`,
    },
  );
  if (!project) return <Failed error={error} />;
  const save =
    (field: "name" | "goal" | "description" | "progress") => (value: string, version: number) =>
      write("project.update", {
        project: project.id,
        version,
        [field]: field === "progress" ? value || null : value,
      });
  return (
    <>
      <ProjectHeader project={key} />
      <div className="detail">
        <article className="content">
          <Editable
            label={tr("项目名称", "Project name")}
            value={project.name}
            version={project.version}
            save={save("name")}
            title
          />
          <Editable
            label={tr("现状", "Latest update")}
            value={project.progress ?? ""}
            version={project.version}
            save={save("progress")}
            place={{ target: project.id, field: "progress" }}
          />
          <h2>
            {tr("动态", "Updates")}
            <IconButton label={tr("发布动态", "Post update")} onClick={() => writeUpdate(project)}>
              <Plus />
            </IconButton>
          </h2>
          <ProjectUpdates project={project} />
          <h2>{tr("目标", "Goal")}</h2>
          <Editable
            label={tr("目标", "Goal")}
            value={project.goal}
            version={project.version}
            save={save("goal")}
            place={{ target: project.id, field: "goal" }}
          />
          <h2>{tr("说明", "Description")}</h2>
          <Editable
            label={tr("说明", "Description")}
            value={project.description}
            version={project.version}
            save={save("description")}
            place={{ target: project.id, field: "description" }}
          />
          {project.links.length > 0 && (
            <ul className="links">
              {project.links.map((link) => (
                <li key={`${link.title} ${link.url}`}>
                  <ItemLink link={link} />
                </li>
              ))}
            </ul>
          )}
        </article>
        <aside className="properties">
          <div className="ratio-line">
            <Progress {...project.completion} />
            {project.completion.done}/{project.completion.total}
          </div>
          <dl>
            {(Object.keys(PROJECT_FIELDS) as ProjectField[]).map((field) => (
              <Fragment key={field}>
                <dt>{PROJECT_FIELDS[field]}</dt>
                <dd>
                  <button
                    type="button"
                    aria-label={PROJECT_FIELDS[field]}
                    onClick={(event) => void openFieldMenu(project, field, event.currentTarget)}
                  >
                    <FieldValue project={project} field={field} />
                  </button>
                </dd>
              </Fragment>
            ))}
            <dt>{tr("标签", "Labels")}</dt>
            <dd>
              <button
                type="button"
                aria-label={tr("标签", "Labels")}
                onClick={(event) => void openProjectLabelMenu(project, event.currentTarget)}
              >
                {project.labels.map((label) => (
                  <LabelChip key={label.id} label={label} />
                ))}
                {project.labels.length === 0 && <None />}
              </button>
            </dd>
            <dt>{tr("开始日期", "Start date")}</dt>
            <dd>
              <DateInput
                label={tr("开始日期", "Start date")}
                empty={tr("无", "None")}
                value={project.startDate ?? ""}
                onChange={(date) => void updateProject(project, { startDate: date || null })}
              />
            </dd>
            <dt>{tr("目标日期", "Target date")}</dt>
            <dd>
              <DateInput
                label={tr("目标日期", "Target date")}
                empty={tr("无", "None")}
                value={project.targetDate ?? ""}
                onChange={(date) => void updateProject(project, { targetDate: date || null })}
              />
            </dd>
          </dl>
          <Repositories project={project} />
          <Milestones project={project} />
        </aside>
      </div>
    </>
  );
}

function FieldValue({ project, field }: { project: Project; field: ProjectField }) {
  switch (field) {
    case "state":
      return (
        <>
          <StateIcon state={project.state} /> {PROJECT_STATES[project.state]}
        </>
      );
    case "health":
      return (
        <>
          <HealthIcon health={project.health} />{" "}
          {project.health ? HEALTH[project.health] : <None />}
        </>
      );
    case "priority":
      return (
        <>
          <PriorityIcon priority={project.priority} /> {PRIORITIES[project.priority]}
        </>
      );
    case "lead":
      return (
        <>
          <Avatar member={project.lead} /> {project.lead?.name ?? <None />}
        </>
      );
    case "team":
      return (
        <>
          <UsersRound className="muted" /> {project.team?.name ?? <None />}
        </>
      );
  }
}

export function ActivityPage({ project }: { project: string }) {
  return (
    <>
      <ProjectHeader project={project} />
      <EventFeed project={project} />
    </>
  );
}
