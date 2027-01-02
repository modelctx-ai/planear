import { Settings } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "wouter";
import { Deleted } from "../common/deleted.tsx";
import { FavoriteButton } from "../common/favorites.tsx";
import { viewMenu } from "../common/views.tsx";
import { useRead } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { ObjectIcon } from "../ui/object-icon.tsx";
import { type Anchor, showMenu } from "../ui/overlay.tsx";
import { Crumbs, PageHeader, Tabs } from "../ui/page.tsx";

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

export function ProjectTitle({ project }: { project: string }) {
  const { data } = useRead("project.get", { project });
  return (
    <Crumbs>
      <Link href="/projects">{tr("项目", "Projects")}</Link>
      <h1>
        <ObjectIcon kind="project" of={data} />
        {data?.name ?? project}
      </h1>
      <FavoriteButton kind="project" id={data?.id} />
      <Link
        className="crumb-settings"
        href={`/settings/project/${project}`}
        aria-label={tr("项目设置", "Project settings")}
        title={tr("项目设置", "Project settings")}
      >
        <Settings />
      </Link>
      {data?.archivedAt && (
        <span className="muted">
          {data.deletedAt ? <Deleted at={data.deletedAt} /> : tr("已归档", "Archived")}
        </span>
      )}
    </Crumbs>
  );
}

export function ProjectTabs({ project }: { project: string }) {
  const base = `/project/${project}`;
  const { data } = useRead("project.get", { project });
  const pathOf = (id: string) => `${base}/view/${id}`;
  const { data: views = [] } = useRead("view.list", {});
  const own = views.filter((view) => view.projects.length === 1 && view.projects[0] === data?.id);
  return (
    <Tabs
      label={tr("项目", "Project")}
      items={[
        { href: base, name: tr("概览", "Overview"), exact: true },
        { href: `${base}/issues`, name: tr("任务", "Issues") },
        { href: `${base}/documents`, name: tr("文档", "Documents") },
        { href: `${base}/discussions`, name: tr("讨论", "Discussions") },
        { href: `${base}/activity`, name: tr("活动", "Activity") },
        ...own.map((view) => ({
          href: pathOf(view.id),
          name: view.name,
          menu: (anchor: Anchor) =>
            void showMenu(
              viewMenu("view", view, { pathOf, back: `${base}/issues` }, anchor),
              anchor,
            ),
        })),
      ]}
    />
  );
}
