import { ArchiveRestore, FileText } from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { Link } from "wouter";
import type { Filter } from "../../../src/contract/index.ts";
import { Browser, type Query } from "../issue/browser.tsx";
import { DISPLAY } from "../issue/display.tsx";
import { useRead, write } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { Time } from "../ui/bits.tsx";
import { IconButton } from "../ui/controls.tsx";
import { ObjectIcon } from "../ui/object-icon.tsx";
import { attempt } from "../ui/overlay.tsx";
import { Empty, Loading, PageHeader, Tabs } from "../ui/page.tsx";

const RECENT: Query = {
  filter: { all: [] },
  display: { ...DISPLAY, sort: [{ field: "updated", direction: "desc" }] },
};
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

/** 归档的任务、项目、文档，以及删除的任务。都可恢复。 */
export function ArchivePage({ tab }: { tab?: string | undefined }) {
  if (tab === "projects") return <Projects />;
  if (tab === "documents") return <Documents />;
  return <Issues deleted={tab === "deleted"} />;
}

function Issues({ deleted }: { deleted: boolean }) {
  const scope = useMemo<Filter>(
    () => ({ field: "archived", op: "is", value: deleted ? "deleted" : "only" }),
    [deleted],
  );
  return <Browser {...header} scope={scope} defaults={RECENT} />;
}

function Projects() {
  const { data, error } = useRead("project.list", { archived: true });
  return (
    <>
      <PageHeader {...header} />
      <Loading error={error} done={data !== undefined} />
      {data?.length === 0 && <Empty>{tr("没有归档的项目", "No archived projects")}</Empty>}
      {data?.map((project) => (
        <Row
          key={project.id}
          href={`/project/${project.key}`}
          icon={<ObjectIcon kind="project" of={project} />}
          name={project.name}
          detail={project.key}
          at={project.archivedAt}
          restore={() => write("project.restore", { project: project.id })}
        />
      ))}
    </>
  );
}

function Documents() {
  const { data, error } = useRead("document.list", { archived: true, limit: 200 });
  const { data: projects = [] } = useRead("project.list", {});
  return (
    <>
      <PageHeader {...header} />
      <Loading error={error} done={data !== undefined} />
      {data?.items.length === 0 && <Empty>{tr("没有归档的文档", "No archived documents")}</Empty>}
      {data?.items.map((document) => (
        <Row
          key={document.id}
          href={`/document/${document.id}`}
          icon={<FileText className="muted" />}
          name={document.title}
          detail={projects.find((p) => p.id === document.projectId)?.key}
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
  detail,
  at,
  restore,
}: {
  href: string;
  icon: ReactNode;
  name: string;
  detail: string | undefined;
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
      <span className="project-key">{detail}</span>
      <span className="updated">{at && <Time at={at} />}</span>
      <IconButton label={tr("恢复", "Restore")} onClick={() => void attempt(restore)}>
        <ArchiveRestore />
      </IconButton>
    </div>
  );
}
