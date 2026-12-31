import { Plus } from "lucide-react";
import { Link } from "wouter";
import { navigate } from "wouter/use-browser-location";
import type { Draft } from "../../../src/contract/index.ts";
import { saveDraft, useRead, write } from "../api.ts";
import { Avatar, Time } from "../bits.tsx";
import { Post, Thread as Topic, threadsOf } from "../comments.tsx";
import { Composer } from "../composer.tsx";
import { tr } from "../i18n.ts";
import { attempt, Dialog, Empty, Failed, openDialog, textOf, toast } from "../ui.tsx";
import { uploads } from "../uploads.tsx";
import { ProjectHeader } from "./project.tsx";

export const createDiscussion = (project: string, draft?: Draft) =>
  openDialog(
    <Dialog
      onDismiss={(form) => {
        const [title, body] = [textOf(form, "title"), textOf(form, "body")];
        if (!title && !body) return;
        void attempt(async () => {
          await saveDraft({
            ...(draft && { draft: draft.id }),
            kind: "discussion",
            project,
            title,
            body,
          });
          toast(tr("已存为草稿", "Saved as draft"));
        });
      }}
      title={tr("新建讨论", "New discussion")}
      submit={tr("发起", "Post")}
      onSubmit={async (form) => {
        const { discussion } = await write("discussion.create", {
          project,
          title: textOf(form, "title"),
          body: textOf(form, "body"),
          ...(draft && { draft: draft.id }),
        });
        navigate(`/project/${project}/discussions/${discussion.id}`);
      }}
    >
      <input
        name="title"
        className="title"
        required
        data-focus
        aria-label={tr("标题", "Title")}
        placeholder={tr("标题", "Title")}
        defaultValue={draft?.title}
      />
      <textarea
        name="body"
        required
        rows={6}
        aria-label={tr("正文", "Body")}
        placeholder={tr("正文", "Body")}
        defaultValue={draft?.body}
        {...uploads}
      />
    </Dialog>,
  );

export function Discussions({
  project,
  selected,
}: {
  project: string;
  selected?: string | undefined;
}) {
  const { data, error } = useRead("discussion.list", { project, limit: 200 });
  return (
    <>
      <ProjectHeader
        project={project}
        actions={
          <button type="button" className="quiet" onClick={() => createDiscussion(project)}>
            <Plus /> {tr("新建讨论", "New discussion")}
          </button>
        }
      />
      <Failed error={error} />
      {data?.items.length === 0 && <Empty>{tr("还没有讨论", "No discussions yet")}</Empty>}
      <div className={selected ? "split chosen" : "split"}>
        <div className="split-list">
          {data?.items.map((d) => (
            <Link
              key={d.id}
              href={`/project/${project}/discussions/${d.id}`}
              className="topic"
              aria-current={d.id === selected ? "true" : undefined}
            >
              <Avatar member={d.by.member} />
              <span className="grow truncate">{d.title}</span>
              {d.replyCount > 0 && <span className="count">{d.replyCount}</span>}
              <Time at={d.updatedAt} />
            </Link>
          ))}
        </div>
        {selected && <Thread id={selected} />}
      </div>
    </>
  );
}

export function Thread({ id }: { id: string }) {
  const { data, error } = useRead("discussion.get", { discussion: id, limit: 200 });
  const { data: project } = useRead(
    "project.get",
    { project: data?.discussion.projectId ?? "" },
    data !== undefined,
  );
  if (!data) return <Failed error={error} />;
  const { discussion, comments } = data;
  const link = project && `/project/${project.key}/discussions/${id}`;
  return (
    <article className="content">
      <h1>{discussion.title}</h1>
      <Post
        post={discussion}
        link={link}
        save={(body) =>
          write("discussion.update", { discussion: id, version: discussion.version, body })
        }
      />
      <ol className="activity">
        {threadsOf(comments).map(({ root, replies }) => (
          <Topic
            key={root.id}
            root={root}
            replies={replies}
            {...(link && { link })}
            reply={(body) => write("discussion.reply", { discussion: id, parent: root.id, body })}
          />
        ))}
      </ol>
      <Composer
        label={tr("回复", "Reply")}
        draftOf={{ kind: "reply", discussion: id }}
        send={(body, draft) =>
          write("discussion.reply", { discussion: id, body, ...(draft && { draft }) })
        }
      />
    </article>
  );
}
