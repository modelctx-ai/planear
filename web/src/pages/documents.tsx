import { Archive, Ellipsis, FileText, Plus, Search } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { Link } from "wouter";
import { navigate } from "wouter/use-browser-location";
import type { Document, TextRevision } from "../../../src/contract/index.ts";
import { copy } from "../actions.tsx";
import { read, useRead, write } from "../api.ts";
import { Avatar, Markdown, Time } from "../bits.tsx";
import { Editable } from "../editable.tsx";
import {
  attempt,
  Dialog,
  Empty,
  Failed,
  IconButton,
  openDialog,
  openMenu,
  PageHeader,
  textOf,
  toast,
} from "../ui.tsx";
import { ProjectHeader } from "./project.tsx";

/** 选项目，空字符串为工作空间。 */
const createDocument = (project?: string) =>
  attempt(async () => {
    const projects = await read("project.list", {});
    openDialog(
      <Dialog
        title="新建文档"
        submit="新建"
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
          aria-label="标题"
          placeholder="标题"
        />
        <div className="properties-row">
          <select
            name="project"
            aria-label="项目"
            defaultValue={projects.find((p) => p.key === project)?.id ?? ""}
          >
            <option value="">工作空间</option>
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
      <Plus /> 新建文档
    </button>
  );
  const tools = (
    <>
      <label className="search">
        <Search />
        <input
          type="search"
          aria-label="查找文档"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      </label>
      <IconButton label="已归档" pressed={archived} onClick={() => setArchived(!archived)}>
        <Archive />
      </IconButton>
    </>
  );
  return (
    <>
      {project ? (
        <ProjectHeader project={project} actions={actions} tools={tools} />
      ) : (
        <PageHeader title={<h1>文档</h1>} actions={actions} tools={tools} />
      )}
      <Failed error={error} />
      {data?.items.length === 0 && <Empty>没有文档</Empty>}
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
  const { data: projects = [] } = useRead("project.list", {});
  if (!document) return <Failed error={error} />;
  const project = projects.find((p) => p.id === document.projectId);
  const save = (field: "title" | "body") => (value: string, version: number) =>
    write("document.update", { document: id, version, [field]: value });
  return (
    <>
      <PageHeader
        title={
          <>
            <nav className="crumbs" aria-label="位置">
              {project ? (
                <Link href={`/project/${project.key}/documents`}>{project.name}</Link>
              ) : (
                <Link href="/documents">文档</Link>
              )}
              <span className="truncate">{document.title}</span>
            </nav>
            {document.archivedAt && <span className="muted">已归档</span>}
          </>
        }
        actions={
          <>
            <Avatar member={document.editedBy.member} />
            <Time at={document.updatedAt} />
            <IconButton
              label="更多操作"
              onClick={(event) => openDocumentMenu(document, event.currentTarget)}
            >
              <Ellipsis />
            </IconButton>
          </>
        }
      />
      <article className="content">
        {document.archivedAt ? (
          <>
            <h1>{document.title}</h1>
            <Markdown text={document.body} />
          </>
        ) : (
          <>
            <Editable
              label="标题"
              value={document.title}
              version={document.version}
              save={save("title")}
              title
            />
            <Editable
              label="正文"
              value={document.body}
              version={document.version}
              save={save("body")}
            />
          </>
        )}
      </article>
    </>
  );
}

function openDocumentMenu(document: Document, anchor: Element) {
  const { id: key, archivedAt } = document;
  openMenu({
    anchor,
    placeholder: "更多操作",
    items: [
      {
        key: "copy",
        label: "复制链接",
        run: () => void copy(`${location.origin}/document/${key}`),
      },
      { key: "history", label: "历史版本", run: () => void openHistory(document, anchor) },
      ...(archivedAt
        ? [
            {
              key: "restore",
              label: "恢复",
              run: () => void attempt(() => write("document.restore", { document: key })),
            },
          ]
        : [
            { key: "move", label: "移到项目", run: () => void openMove(document, anchor) },
            {
              key: "archive",
              label: "归档",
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
      placeholder: "移到",
      items: [
        {
          key: "workspace",
          label: "工作空间",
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

const openHistory = (document: Document, anchor: Element) =>
  attempt(async () => {
    const revisions = await read("text.revisions", { id: document.id });
    if (!revisions.length) return toast("还没有编辑过");
    openMenu({
      anchor,
      placeholder: "历史版本",
      items: revisions.map((revision, index) => ({
        key: String(index),
        label: new Date(revision.replacedAt).toLocaleString("zh-CN"),
        run: () => openRevision(document, revision),
      })),
    });
  });

const openRevision = (document: Document, { title, body, replacedAt }: TextRevision) =>
  openDialog(
    <Dialog
      title={`${new Date(replacedAt).toLocaleString("zh-CN")} 之前`}
      submit="恢复为此版本"
      onSubmit={() =>
        write("document.update", {
          document: document.id,
          version: document.version,
          body,
          ...(title && { title }),
        })
      }
    >
      <h1>{title}</h1>
      <Markdown text={body} />
    </Dialog>,
  );
