import { Plus } from "lucide-react";
import { Link } from "wouter";
import { navigate } from "wouter/use-browser-location";
import type { Draft } from "../../../src/contract/index.ts";
import { saveDraft, useRead, write } from "../api.ts";
import { Avatar, Markdown, sessionName, Time } from "../bits.tsx";
import { Composer } from "../composer.tsx";
import { attempt, Dialog, Empty, Failed, openDialog, textOf, toast } from "../ui.tsx";
import { CommentBody } from "./issue.tsx";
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
          toast("已存为草稿");
        });
      }}
      title="新建讨论"
      submit="发起"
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
        aria-label="标题"
        placeholder="标题"
        defaultValue={draft?.title}
      />
      <textarea
        name="body"
        required
        rows={6}
        aria-label="正文"
        placeholder="正文"
        defaultValue={draft?.body}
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
            <Plus /> 新建讨论
          </button>
        }
      />
      <Failed error={error} />
      {data?.items.length === 0 && <Empty>还没有讨论</Empty>}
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
  if (!data) return <Failed error={error} />;
  const { discussion, comments } = data;
  return (
    <article className="content">
      <h1>{discussion.title}</h1>
      <div className="comment-body">
        <header>
          <Avatar member={discussion.by.member} />
          <b>{sessionName(discussion.by)}</b>
          <Time at={discussion.createdAt} />
        </header>
        <Markdown text={discussion.body} />
      </div>
      {comments.map((comment) => (
        <CommentBody key={comment.id} comment={comment} />
      ))}
      <Composer
        label="回复"
        draftOf={{ kind: "reply", discussion: id }}
        send={(body, draft) =>
          write("discussion.reply", { discussion: id, body, ...(draft && { draft }) })
        }
      />
    </article>
  );
}
