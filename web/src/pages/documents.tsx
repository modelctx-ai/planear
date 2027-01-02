import { keepPreviousData } from "@tanstack/react-query";
import { Archive, Ellipsis, FileText, Plus, Search } from "lucide-react";
import { useDeferredValue, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { navigate } from "wouter/use-browser-location";
import type { Document } from "../../../src/contract/index.ts";
import { scan } from "../../../src/contract/scan.ts";
import { Editable } from "../common/editable.tsx";
import { FavoriteButton } from "../common/favorites.tsx";
import { Markdown } from "../common/markdown.tsx";
import { Outline } from "../common/outline.tsx";
import { openVersions } from "../common/versions.tsx";
import { useFit } from "../issue/fit.ts";
import { IssueRow } from "../issue/row.tsx";
import { read, useQuery, useRead, write } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { useVisited } from "../lib/recent.ts";
import { ProjectHeader } from "../project/header.tsx";
import { Avatar, Time } from "../ui/bits.tsx";
import { IconButton } from "../ui/controls.tsx";
import { Dialog, textOf } from "../ui/dialog.tsx";
import { attempt, copy, openDialog, openMenu } from "../ui/overlay.tsx";
import { Crumbs, Empty, Loading, PageHeader } from "../ui/page.tsx";

/** 选项目，空字符串为工作空间。 */
export const createDocument = (project?: string) =>
  attempt(async () => {
    const projects = await read("project.list", {});
    openDialog(
      <Dialog
        title={tr("新建文档", "New document")}
        submit={tr("新建", "Create")}
        onSubmit={async (form) => {
          const owner = textOf(form, "project");
          const { document } = await write("document.create", {
            title: textOf(form, "title"),
            ...(owner && { project: owner }),
          });
          navigate(`/document/${document.id}`);
        }}
      >
        <input
          name="title"
          className="title"
          required
          data-focus
          aria-label={tr("标题", "Title")}
          placeholder={tr("标题", "Title")}
        />
        <div className="properties-row">
          <select
            name="project"
            aria-label={tr("项目", "Project")}
            defaultValue={projects.find((p) => p.key === project)?.id ?? ""}
          >
            <option value="">{tr("工作空间", "Workspace")}</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.key} {p.name}
              </option>
            ))}
          </select>
        </div>
      </Dialog>,
    );
  });

export function Documents({ project }: { project?: string }) {
  const [archived, setArchived] = useState(false);
  const [text, setText] = useState("");
  const search = useDeferredValue(text.trim());
  const { data, error } = useRead("document.list", {
    archived,
    limit: 200,
    ...(project && { project }),
    ...(search && { search }),
  });
  const { data: projects = [] } = useRead("project.list", {});
  const actions = (
    <button type="button" className="quiet" onClick={() => void createDocument(project)}>
      <Plus /> {tr("新建文档", "New document")}
    </button>
  );
  const tools = (
    <>
      <label className="search">
        <Search />
        <input
          type="search"
          aria-label={tr("查找文档", "Find documents")}
          placeholder={tr("查找", "Find")}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      </label>
      <IconButton
        label={tr("已归档", "Archived")}
        pressed={archived}
        onClick={() => setArchived(!archived)}
      >
        <Archive />
      </IconButton>
    </>
  );
  return (
    <>
      {project ? (
        <ProjectHeader project={project} actions={actions} tools={tools} />
      ) : (
        <PageHeader title={<h1>{tr("文档", "Documents")}</h1>} actions={actions} tools={tools} />
      )}
      <Loading error={error} done={data !== undefined} />
      {data?.items.length === 0 && (
        <Empty
          icon={<FileText />}
          {...(!search &&
            !archived && {
              action: {
                name: tr("新建文档", "New document"),
                hint: "N D",
                run: () => createDocument(project),
              },
            })}
        >
          {tr("没有文档", "No documents")}
        </Empty>
      )}
      {data?.items.map((document) => (
        <Link key={document.id} href={`/document/${document.id}`} className="row">
          <FileText className="muted" />
          <span className="row-title truncate">{document.title}</span>
          <span className="grow" />
          {!project && (
            <span className="project-key">
              {projects.find((p) => p.id === document.projectId)?.key}
            </span>
          )}
          <Avatar member={document.editedBy.member} />
          <span className="updated">
            <Time at={document.updatedAt} />
          </span>
        </Link>
      ))}
    </>
  );
}

export function DocumentPage({ id }: { id: string }) {
  const { data: document, error } = useRead("document.get", { document: id });
  const article = useRef<HTMLElement>(null);
  const { data: projects = [] } = useRead("project.list", {});
  useVisited(document && { kind: "document", id, name: document.title, href: `/document/${id}` });
  if (!document) return <Loading error={error} page />;
  const project = projects.find((p) => p.id === document.projectId);
  const save = (field: "title" | "body") => (value: string, version: number) =>
    write("document.update", { document: id, version, [field]: value });
  return (
    <>
      <PageHeader
        title={
          <>
            <Crumbs>
              {project ? (
                <Link href={`/project/${project.key}/documents`}>{project.name}</Link>
              ) : (
                <Link href="/documents">{tr("文档", "Documents")}</Link>
              )}
              <span className="truncate">{document.title}</span>
            </Crumbs>
            {document.archivedAt ? (
              <span className="muted">{tr("已归档", "Archived")}</span>
            ) : (
              <FavoriteButton kind="document" id={document.id} />
            )}
          </>
        }
        actions={
          <>
            <Avatar member={document.editedBy.member} />
            <Time at={document.updatedAt} />
            <IconButton
              label={tr("更多操作", "More actions")}
              onClick={(event) => openDocumentMenu(document, event.currentTarget)}
            >
              <Ellipsis />
            </IconButton>
          </>
        }
      />
      <Outline of={article} text={document.body} />
      <article className="content" ref={article}>
        {document.archivedAt ? (
          <>
            <h1>{document.title}</h1>
            <Markdown text={document.body} />
          </>
        ) : (
          <>
            <Editable
              label={tr("标题", "Title")}
              value={document.title}
              version={document.version}
              save={save("title")}
              title
            />
            <Editable
              label={tr("正文", "Body")}
              value={document.body}
              version={document.version}
              save={save("body")}
              place={{ target: id }}
            />
          </>
        )}
        <MentionedIssues text={document.body} />
      </article>
    </>
  );
}

const MOST = 50;
/** 正文提到的任务，按出现的次序。写了编号但不存在的不列。 */
function MentionedIssues({ text }: { text: string }) {
  const { data: projects } = useRead("project.list", {});
  const known = useMemo(() => {
    const keys = new Set(projects?.map(({ key }) => key));
    return scan(text)
      .identifiers.flatMap(({ key, number }) => (keys.has(key) ? `${key}-${number}` : []))
      .slice(0, MOST);
  }, [text, projects]);
  const { data: issues = [] } = useQuery({
    queryKey: ["mentioned", known],
    queryFn: async () => {
      const found = await Promise.allSettled(known.map((issue) => read("issue.get", { issue })));
      const issues = found.flatMap((result) =>
        result.status === "fulfilled" ? [result.value] : [],
      );
      // 移到其他项目的任务，新旧编号指同一条。
      return [...new Map(issues.map((issue) => [issue.id, issue])).values()];
    },
    enabled: known.length > 0,
    placeholderData: keepPreviousData,
  });
  const list = useRef<HTMLDivElement>(null);
  useFit(list, known.length > 0 && issues.length > 0);
  if (!known.length || !issues.length) return null;
  return (
    <section className="mentioned">
      <h2>{tr("提到的任务", "Mentioned issues")}</h2>
      <div className="sub-list" ref={list}>
        {issues.map((issue) => (
          <IssueRow key={issue.id} issue={issue} />
        ))}
      </div>
    </section>
  );
}

function openDocumentMenu(document: Document, anchor: Element) {
  const { id: key, archivedAt } = document;
  openMenu({
    anchor,
    placeholder: tr("更多操作", "More actions"),
    items: [
      {
        key: "copy",
        label: tr("复制链接", "Copy link"),
        run: () => void copy(`${location.origin}/document/${key}`),
      },
      {
        key: "history",
        label: tr("历史版本", "Version history"),
        run: () => void openHistory(document),
      },
      ...(archivedAt
        ? [
            {
              key: "restore",
              label: tr("恢复", "Restore"),
              run: () => void attempt(() => write("document.restore", { document: key })),
            },
          ]
        : [
            {
              key: "move",
              label: tr("移到项目", "Move to project"),
              run: () => void openMove(document, anchor),
            },
            {
              key: "archive",
              label: tr("归档", "Archive"),
              run: () => void attempt(() => write("document.archive", { document: key })),
            },
          ]),
    ],
  });
}

const openMove = (document: Document, anchor: Element) =>
  attempt(async () => {
    const projects = await read("project.list", {});
    const move = (project: string | null) => () =>
      void attempt(() =>
        write("document.update", { document: document.id, version: document.version, project }),
      );
    openMenu({
      anchor,
      placeholder: tr("移到", "Move to"),
      items: [
        {
          key: "workspace",
          label: tr("工作空间", "Workspace"),
          selected: !document.projectId,
          run: move(null),
        },
        ...projects.map((p) => ({
          key: p.id,
          label: `${p.key} ${p.name}`,
          selected: p.id === document.projectId,
          run: move(p.id),
        })),
      ],
    });
  });

const openHistory = (document: Document) =>
  attempt(() =>
    openVersions({
      ...document,
      heading: tr("历史版本", "Version history"),
      creator: document.by.member,
      restore: ({ title, body }) =>
        write("document.update", {
          document: document.id,
          version: document.version,
          body,
          ...(title && { title }),
        }),
    }),
  );
