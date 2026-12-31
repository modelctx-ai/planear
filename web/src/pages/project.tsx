import { Plus, Settings } from "lucide-react";
import { Fragment, type ReactNode, useMemo } from "react";
import { Link } from "wouter";
import type { Filter, Project } from "../../../src/contract/index.ts";
import { EventFeed } from "../activity.tsx";
import { useRead, write } from "../api.ts";
import {
  Avatar,
  HealthIcon,
  LabelChip,
  PriorityIcon,
  Progress,
  StateIcon,
  TeamIcon,
} from "../bits.tsx";
import { Browser, type Query } from "../browser.tsx";
import { DISPLAY } from "../display.tsx";
import { Editable } from "../editable.tsx";
import {
  openFieldMenu,
  openProjectLabelMenu,
  PROJECT_FIELDS,
  type ProjectField,
  updateProject,
} from "../fields.tsx";
import { Milestones } from "../milestones.tsx";
import { HEALTH, PRIORITIES, PROJECT_STATES } from "../names.ts";
import { Failed, PageHeader, Tabs } from "../ui.tsx";

export function ProjectHeader({
  project,
  actions,
  tools,
}: {
  project: string;
  actions?: ReactNode;
  tools?: ReactNode;
}) {
  return (
    <PageHeader
      title={<ProjectTitle project={project} />}
      actions={actions}
      tabs={<ProjectTabs project={project} />}
      tools={tools}
    />
  );
}

function ProjectTitle({ project }: { project: string }) {
  const { data } = useRead("project.get", { project });
  return (
    <nav className="crumbs" aria-label="位置">
      <Link href="/projects">项目</Link>
      <h1>{data?.name ?? project}</h1>
      <Link href={`/settings/project/${project}`} aria-label="项目设置" title="项目设置">
        <Settings />
      </Link>
    </nav>
  );
}

function ProjectTabs({ project }: { project: string }) {
  const base = `/project/${project}`;
  return (
    <Tabs
      label="项目"
      items={[
        { href: base, name: "概览", exact: true },
        { href: `${base}/issues`, name: "任务" },
        { href: `${base}/documents`, name: "文档" },
        { href: `${base}/discussions`, name: "讨论" },
        { href: `${base}/activity`, name: "活动" },
      ]}
    />
  );
}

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
            label="项目名称"
            value={project.name}
            version={project.version}
            save={save("name")}
            title
          />
          <Editable
            label="现状"
            value={project.progress ?? ""}
            version={project.version}
            save={save("progress")}
          />
          <h2>目标</h2>
          <Editable
            label="目标"
            value={project.goal}
            version={project.version}
            save={save("goal")}
          />
          <h2>说明</h2>
          <Editable
            label="说明"
            value={project.description}
            version={project.version}
            save={save("description")}
          />
          {project.links.length > 0 && (
            <ul className="links">
              {project.links.map((link) => (
                <li key={`${link.title} ${link.url}`}>
                  <a href={link.url} target="_blank" rel="noreferrer">
                    {link.title}
                  </a>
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
            <dt>标签</dt>
            <dd>
              <button
                type="button"
                aria-label="标签"
                onClick={(event) => void openProjectLabelMenu(project, event.currentTarget)}
              >
                {project.labels.map((label) => (
                  <LabelChip key={label.id} label={label} />
                ))}
                {project.labels.length === 0 && <Plus />}
              </button>
            </dd>
            <dt>开始日期</dt>
            <dd>
              <input
                type="date"
                aria-label="开始日期"
                className={project.startDate ? undefined : "unset"}
                value={project.startDate ?? ""}
                onChange={(event) =>
                  void updateProject(project, { startDate: event.target.value || null })
                }
              />
            </dd>
            <dt>目标日期</dt>
            <dd>
              <input
                type="date"
                aria-label="目标日期"
                className={project.targetDate ? undefined : "unset"}
                value={project.targetDate ?? ""}
                onChange={(event) =>
                  void updateProject(project, { targetDate: event.target.value || null })
                }
              />
            </dd>
          </dl>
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
          <HealthIcon health={project.health} /> {project.health && HEALTH[project.health]}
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
          <Avatar member={project.lead} /> {project.lead?.name ?? "无"}
        </>
      );
    case "team":
      return (
        <>
          <TeamIcon team={project.team} /> {project.team?.name ?? "无"}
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
