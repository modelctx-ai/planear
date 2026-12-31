import { navigate } from "wouter/use-browser-location";
import type { Draft } from "../../../src/contract/index.ts";
import { Post, Thread as Topic, threadsOf } from "../common/comments.tsx";
import { Composer } from "../common/composer.tsx";
import { uploads } from "../common/uploads.tsx";
import { saveDraft, useRead, write } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { Dialog, textOf } from "../ui/dialog.tsx";
import { attempt, openDialog, toast } from "../ui/overlay.tsx";
import { Failed } from "../ui/page.tsx";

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
