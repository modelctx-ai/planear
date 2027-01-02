import { Archive, ArchiveRestore, FileText } from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { Link } from "wouter";
import type { Filter, Project } from "../../../src/contract/index.ts";
import { Browser, type Query } from "../issue/browser.tsx";
import { DISPLAY } from "../issue/display.tsx";
import { useRead, write } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { ProjectChip } from "../project/chip.tsx";
import { Time } from "../ui/bits.tsx";
import { IconButton } from "../ui/controls.tsx";
import { ObjectIcon } from "../ui/object-icon.tsx";
import { attempt } from "../ui/overlay.tsx";
import { Empty, Loading, PageHeader, Tabs } from "../ui/page.tsx";

const RECENT: Query = {
  filter: { all: [] },
  display: { ...DISPLAY, sort: [{ field: "updated", direction: "desc" }] },
};
const nothing = (text: string) => <Empty icon={<Archive />}>{text}</Empty>;
const ARCHIVED: Filter = { field: "archived", op: "is", value: "only" };
const NAME = tr("归档", "Archive");
const header = {
  title: <h1>{NAME}</h1>,
  tabs: (
    <Tabs
      label={NAME}
      items={[
        { href: "/archive", name: tr("任务", "Issues"), exact: true },
        { href: "/archive/projects", name: tr("项目", "Projects") },
        { href: "/archive/documents", name: tr("文档", "Documents") },
        { href: "/archive/deleted", name: tr("已删除", "Deleted") },
      ]}
    />
  ),
};

/** 归档的任务、项目、文档，以及删除的项目和任务。都可恢复。 */
export function ArchivePage({ tab }: { tab?: string | undefined }) {
  if (tab === "projects") return <Projects />;
  if (tab === "documents") return <Documents />;
  return tab === "deleted" ? <Deleted /> : <Issues />;
}

function Issues() {
  return (
    <Browser
      {...header}
      scope={ARCHIVED}
      defaults={RECENT}
      empty={nothing(tr("没有归档的任务", "No archived issues"))}
    />
  );
}

/** 随项目删除的任务不单列，恢复项目时一起回来。 */
function Deleted() {
  const { data: projects, error } = useRead("project.list", { deleted: true });
  const scope = useMemo<Filter>(() => {
    const deleted: Filter = { field: "archived", op: "is", value: "deleted" };
    if (!projects?.length) return deleted;
    const values = projects.map((project) => project.id);
    return { all: [deleted, { field: "project", op: "not_in", values }] };
  }, [projects]);
  if (!projects) {
    return (
      <>
        <PageHeader {...header} />
        <Loading error={error} />
      </>
    );
  }
  const rows = projects.length > 0 && <ProjectRows projects={projects} />;
  return (
    <Browser
      {...header}
      scope={scope}
      defaults={RECENT}
      before={rows}
      empty={nothing(tr("没有已删除的内容", "Nothing deleted"))}
    />
  );
}

function Projects() {
  const { data, error } = useRead("project.list", { archived: true });
  return (
    <>
      <PageHeader {...header} />
      <Loading error={error} done={data !== undefined} />
      {data?.length === 0 && nothing(tr("没有归档的项目", "No archived projects"))}
      {data && <ProjectRows projects={data} />}
    </>
  );
}

const ProjectRows = ({ projects }: { projects: Project[] }) =>
  projects.map((project) => (
    <Row
      key={project.id}
      href={`/project/${project.key}`}
      icon={<ObjectIcon kind="project" of={project} />}
      name={project.name}
      at={project.deletedAt ?? project.archivedAt}
      restore={() => write("project.restore", { project: project.id })}
    />
  ));

function Documents() {
  const { data, error } = useRead("document.list", { archived: true, limit: 200 });
  return (
    <>
      <PageHeader {...header} />
      <Loading error={error} done={data !== undefined} />
      {data?.items.length === 0 && nothing(tr("没有归档的文档", "No archived documents"))}
      {data?.items.map((document) => (
        <Row
          key={document.id}
          href={`/document/${document.id}`}
          icon={<FileText className="muted" />}
          name={document.title}
          project={document.projectId}
          at={document.archivedAt}
          restore={() => write("document.restore", { document: document.id })}
        />
      ))}
    </>
  );
}

function Row({
  href,
  icon,
  name,
  project,
  at,
  restore,
}: {
  href: string;
  icon: ReactNode;
  name: string;
  project?: string | null;
  at: string | null;
  restore: () => Promise<unknown>;
}) {
  return (
    <div className="row">
      {icon}
      <Link href={href} className="row-title truncate">
        {name}
      </Link>
      <span className="grow" />
      {project && <ProjectChip id={project} />}
      <span className="updated">{at && <Time at={at} />}</span>
      <IconButton label={tr("恢复", "Restore")} onClick={() => void attempt(restore)}>
        <ArchiveRestore />
      </IconButton>
    </div>
  );
}
