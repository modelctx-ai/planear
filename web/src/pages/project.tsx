import { Calendar, CalendarCheck, Plus, Tag } from "lucide-react";
import { Fragment, useEffect, useMemo, useState } from "react";
import type { Filter, Project } from "../../../src/contract/index.ts";
import { EventFeed } from "../common/activity.tsx";
import { dateMenu } from "../common/dates.tsx";
import { Editable } from "../common/editable.tsx";
import { ItemLink } from "../common/links.tsx";
import { ProjectProgress } from "../common/progress-chart.tsx";
import { Browser, type Query } from "../issue/browser.tsx";
import { DISPLAY } from "../issue/display.tsx";
import { read, useRead, write } from "../lib/api.ts";
import { shortDate } from "../lib/date.ts";
import { tr } from "../lib/i18n.ts";
import { HEALTH, PRIORITIES, PROJECT_STATES } from "../lib/names.ts";
import { useVisited } from "../lib/recent.ts";
import { fieldMenu, PROJECT_FIELDS, projectLabelMenu, updateProject } from "../project/fields.tsx";
import { ProjectHeader, ProjectTabs, ProjectTitle } from "../project/header.tsx";
import { Milestones } from "../project/milestones.tsx";
import { Repositories } from "../project/repositories.tsx";
import { ProjectUpdates, WriteUpdate } from "../project/updates.tsx";
import { Avatar, LabelChip } from "../ui/bits.tsx";
import { IconButton } from "../ui/controls.tsx";
import { HealthIcon, PriorityIcon, StateIcon } from "../ui/icons.tsx";
import { LookButton, ObjectIcon } from "../ui/object-icon.tsx";
import { Loading } from "../ui/page.tsx";
import { Value } from "../ui/value.tsx";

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
  const { data: updates } = useRead("project_update.list", { project: key, limit: 50 });
  /** 还没有内容、刚点开来写的部分。 */
  const [adding, setAdding] = useState<"goal" | "description" | null>(null);
  // 从项目列表的「无动态」来，直接开始写。
  const [writing, setWriting] = useState(() => new URLSearchParams(location.search).has("write"));
  useEffect(() => {
    if (location.search === "?write") history.replaceState(null, "", location.pathname);
  }, []);
  if (!project) return <Loading error={error} page />;
  const save =
    (field: "name" | "goal" | "description" | "progress") => (value: string, version: number) =>
      write("project.update", {
        project: project.id,
        version,
        [field]: field === "progress" ? value || null : value,
      });
  const named = { goal: tr("目标", "Goal"), description: tr("说明", "Description") };
  const texts = ["goal", "description"] as const;
  const missing = texts.filter((field) => !project[field] && adding !== field);
  const silent = updates?.items.length === 0 && !writing;
  const { health } = project;
  return (
    <>
      <ProjectHeader project={key} />
      <div className="detail">
        <article className="content">
          <LookButton
            kind="project"
            of={project}
            save={async (look) => {
              // 选颜色后接着选图标时，版本已经变了。
              const { version } = await read("project.get", { project: project.id });
              await updateProject({ ...project, version }, look);
            }}
          />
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
          {!silent && (
            <h2>
              {tr("动态", "Updates")}
              <IconButton label={tr("发布动态", "Post update")} onClick={() => setWriting(true)}>
                <Plus />
              </IconButton>
            </h2>
          )}
          {writing && <WriteUpdate project={project} onClose={() => setWriting(false)} />}
          <ProjectUpdates project={project} />
          {texts
            .filter((field) => !missing.includes(field))
            .map((field) => (
              <Fragment key={field}>
                <h2>{named[field]}</h2>
                <Editable
                  label={named[field]}
                  value={project[field]}
                  version={project.version}
                  save={save(field)}
                  place={{ target: project.id, field }}
                  writing={adding === field}
                  onClose={() => setAdding(null)}
                />
              </Fragment>
            ))}
          {(silent || missing.length > 0) && (
            <div className="add-parts">
              {silent && (
                <button type="button" className="quiet" onClick={() => setWriting(true)}>
                  {tr("发布动态", "Post update")}
                </button>
              )}
              {missing.map((field) => (
                <button
                  key={field}
                  type="button"
                  className="quiet"
                  onClick={() => setAdding(field)}
                >
                  {named[field]}
                </button>
              ))}
            </div>
          )}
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
          <section className="values">
            <Value
              name={PROJECT_FIELDS.state}
              value={PROJECT_STATES[project.state]}
              icon={<StateIcon state={project.state} />}
              menu={() => fieldMenu(project, "state")}
            />
            <Value
              name={PROJECT_FIELDS.health}
              value={health && HEALTH[health]}
              icon={<HealthIcon health={health} />}
              menu={() => fieldMenu(project, "health")}
            />
            <Value
              name={PROJECT_FIELDS.priority}
              value={project.priority === "none" ? null : PRIORITIES[project.priority]}
              icon={<PriorityIcon priority={project.priority} />}
              menu={() => fieldMenu(project, "priority")}
            />
            <Value
              name={PROJECT_FIELDS.lead}
              value={project.lead?.name}
              icon={<Avatar member={project.lead} />}
              menu={() => fieldMenu(project, "lead")}
            />
            <Value
              name={PROJECT_FIELDS.team}
              value={project.team?.name}
              icon={<ObjectIcon kind="team" of={project.team} />}
              menu={() => fieldMenu(project, "team")}
            />
            <ProjectDate project={project} field="startDate" name={tr("开始日期", "Start date")} />
            <ProjectDate
              project={project}
              field="targetDate"
              name={tr("目标日期", "Target date")}
            />
            <Value
              name={tr("标签", "Labels")}
              value={project.labels.map((label) => label.name).join(tr("、", ", ")) || null}
              icon={<Tag />}
              menu={() => projectLabelMenu(project)}
            >
              {project.labels.length > 0 &&
                project.labels.map((label) => <LabelChip key={label.id} label={label} />)}
            </Value>
          </section>
          <section className="values">
            <Milestones project={project} />
          </section>
          <ProjectProgress project={project} />
          <section className="values">
            <Repositories project={project} />
          </section>
        </aside>
      </div>
    </>
  );
}

function ProjectDate({
  project,
  field,
  name,
}: {
  project: Project;
  field: "startDate" | "targetDate";
  name: string;
}) {
  const day = project[field];
  const text = day && shortDate(new Date(`${day}T00:00:00`));
  return (
    <Value
      name={name}
      value={day}
      icon={field === "startDate" ? <Calendar /> : <CalendarCheck />}
      menu={() => dateMenu(name, day, (date) => void updateProject(project, { [field]: date }))}
    >
      {text && (
        <>
          {field === "startDate" ? <Calendar /> : <CalendarCheck />}
          <span title={name}>{text}</span>
        </>
      )}
    </Value>
  );
}

export function ActivityPage({ project }: { project: string }) {
  return (
    <>
      <ProjectHeader project={project} />
      <EventFeed project={project} />
    </>
  );
}
