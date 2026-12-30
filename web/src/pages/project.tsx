import { useInfiniteQuery } from "@tanstack/react-query";
import { type ReactNode, useMemo } from "react";
import { Link, useLocation } from "wouter";
import type { Filter, Project, ProjectState, ReviewMode } from "../../../src/contract/index.ts";
import { memberItems } from "../actions.tsx";
import { EventLine, TIMELINE } from "../activity.tsx";
import { read, useIssues, useRead, write } from "../api.ts";
import { Avatar, Progress } from "../bits.tsx";
import { Browser, type Query } from "../browser.tsx";
import { Editable } from "../editable.tsx";
import { PROJECT_STATES, REVIEW_MODES } from "../names.ts";
import { attempt, Failed, openMenu } from "../ui.tsx";

export function ProjectTabs({ project, actions }: { project: string; actions?: ReactNode }) {
  const [location] = useLocation();
  const { data } = useRead("project.get", { project });
  const base = `/project/${project}`;
  const tabs = [
    [base, "概览"],
    [`${base}/issues`, "任务"],
    [`${base}/discussions`, "讨论"],
    [`${base}/activity`, "活动"],
  ] as const;
  return (
    <>
      <h1>{data?.name ?? project}</h1>
      <nav className="tabs" aria-label="项目">
        {tabs.map(([href, name]) => {
          const current = href === base ? location === base : location.startsWith(href);
          return (
            <Link key={href} href={href} aria-current={current ? "page" : undefined}>
              {name}
            </Link>
          );
        })}
      </nav>
      {actions}
    </>
  );
}

const BOARD: Query = {
  filter: { all: [] },
  display: { layout: "board", groupBy: { field: "phase" }, sort: [] },
};

export function ProjectIssues({ project }: { project: string }) {
  const scope = useMemo<Filter>(
    () => ({ field: "project", op: "in", values: [project] }),
    [project],
  );
  return (
    <Browser
      title={<ProjectTabs project={project} />}
      scope={scope}
      defaults={BOARD}
      project={project}
    />
  );
}

export function ProjectOverview({ project: key }: { project: string }) {
  const { data: project, error } = useRead("project.get", { project: key });
  if (!project) return <Failed error={error} />;
  const update = (version: number, change: Partial<Project>) =>
    write("project.update", {
      project: project.id,
      version,
      ...(change as { name?: string }),
    });
  const set = (change: Partial<Project>) => void attempt(() => update(project.version, change));
  return (
    <>
      <header className="page-header">
        <ProjectTabs project={key} />
      </header>
      <div className="detail">
        <article className="content">
          <Editable
            label="项目名称"
            value={project.name}
            version={project.version}
            save={(name, version) => update(version, { name })}
            title
          />
          <Editable
            label="现状"
            value={project.progress ?? ""}
            version={project.version}
            save={(progress, version) => update(version, { progress: progress || null })}
          />
          <h2>目标</h2>
          <Editable
            label="目标"
            value={project.goal}
            version={project.version}
            save={(goal, version) => update(version, { goal })}
          />
          <h2>说明</h2>
          <Editable
            label="说明"
            value={project.description}
            version={project.version}
            save={(description, version) => update(version, { description })}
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
            <dt>状态</dt>
            <dd>
              <button
                type="button"
                onClick={(event) =>
                  openMenu({
                    anchor: event.currentTarget,
                    placeholder: "项目状态",
                    items: (Object.keys(PROJECT_STATES) as ProjectState[]).map((state) => ({
                      key: state,
                      label: PROJECT_STATES[state],
                      selected: state === project.state,
                      run: () => set({ state }),
                    })),
                  })
                }
              >
                {PROJECT_STATES[project.state]}
              </button>
            </dd>
            <dt>负责人</dt>
            <dd>
              <button
                type="button"
                onClick={(event) => {
                  const anchor = event.currentTarget;
                  void attempt(async () => {
                    const items = await memberItems(
                      project.lead?.id ?? null,
                      (lead) => set({ lead } as never),
                      "无负责人",
                    );
                    openMenu({ anchor, placeholder: "负责人", items });
                  });
                }}
              >
                <Avatar member={project.lead} /> {project.lead?.name}
              </button>
            </dd>
            <dt>目标日期</dt>
            <dd>
              <input
                type="date"
                aria-label="目标日期"
                className={project.targetDate ? undefined : "unset"}
                value={project.targetDate ?? ""}
                onChange={(event) => set({ targetDate: event.target.value || null })}
              />
            </dd>
            <dt>验收方式</dt>
            <dd>
              <button
                type="button"
                onClick={(event) =>
                  openMenu({
                    anchor: event.currentTarget,
                    placeholder: "验收方式",
                    items: (Object.keys(REVIEW_MODES) as ReviewMode[]).map((reviewMode) => ({
                      key: reviewMode,
                      label: REVIEW_MODES[reviewMode],
                      selected: reviewMode === project.reviewMode,
                      run: () => set({ reviewMode }),
                    })),
                  })
                }
              >
                {REVIEW_MODES[project.reviewMode]}
              </button>
            </dd>
          </dl>
        </aside>
      </div>
    </>
  );
}

const LATEST = 2 ** 31 - 1;

export function ActivityPage({ project }: { project: string }) {
  const filter = useMemo<Filter>(
    () => ({
      all: [
        { field: "project", op: "in", values: [project] },
        { field: "archived", op: "is", value: "all" },
      ],
    }),
    [project],
  );
  const { items } = useIssues(filter);
  const issues = new Map(items.map((issue) => [issue.id, issue]));
  const { data: members = [] } = useRead("member.list", {});
  const { data, error, hasNextPage, fetchNextPage } = useInfiniteQuery({
    queryKey: ["event.list", project],
    queryFn: ({ pageParam }) =>
      read("event.list", {
        project,
        before: pageParam,
        types: [...TIMELINE, "comment.created"],
        limit: 50,
      }),
    initialPageParam: LATEST,
    getNextPageParam: (page) => (page.hasMore ? page.events.at(-1)?.seq : undefined),
  });
  return (
    <>
      <header className="page-header">
        <ProjectTabs project={project} />
      </header>
      <Failed error={error} />
      <ol className="activity page">
        {data?.pages
          .flatMap((page) => page.events)
          .map((event) => (
            <EventLine
              key={event.id}
              event={event}
              members={members}
              issue={event.issueId ? issues.get(event.issueId) : undefined}
            />
          ))}
      </ol>
      {hasNextPage && (
        <button type="button" className="quiet more" onClick={() => void fetchNextPage()}>
          更早
        </button>
      )}
    </>
  );
}
