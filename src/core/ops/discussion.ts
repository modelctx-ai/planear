import { SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import { findDiscussion, loadDiscussion, loadDiscussionComments } from "../read/discussion.ts";
import { findProject } from "../refs.ts";
import { newId, type Tx } from "../tx.ts";
import { reopenThread, touchDiscussion } from "./comment.ts";
import type { Handlers } from "./shared/handlers.ts";
import { publish, type ReplyTo } from "./shared/publish.ts";
import { keepRevision, requireAuthor, spendDraft } from "./shared/text.ts";

const discussionOutcome = (tx: Tx, id: string) => ({
  data: async () => ({ discussion: await loadDiscussion(tx.db, id) }),
});

export const discussionOps: Handlers<
  "discussion.create" | "discussion.update" | "discussion.reply"
> = {
  async "discussion.create"(tx, args) {
    const project = await findProject(tx.db, args.project);
    await spendDraft(tx, args.draft);
    const id = newId("dsc");
    const discussion = await tx.db
      .insertInto("discussion")
      .values({
        id,
        project_id: project.id,
        title: args.title,
        body: args.body,
        session_id: tx.session.id,
        version: 1,
        created_at: tx.at,
        updated_at: tx.at,
        edited_at: null,
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    const seq = await tx.emit(
      "discussion.updated",
      { projectId: project.id },
      { discussionId: id, action: "created", commentId: null },
    );
    await publish(tx, { source: { kind: "discussion", id, discussion }, after: [args.body], seq });
    return discussionOutcome(tx, id);
  },

  async "discussion.update"(tx, args) {
    const discussion = await findDiscussion(tx.db, args.discussion);
    await requireAuthor(tx, discussion.session_id);
    if (discussion.version !== args.version) {
      throw new SignalError(
        "version_conflict",
        tr("讨论已被修改", "The discussion has been changed"),
        {
          version: discussion.version,
          current: await loadDiscussion(tx.db, discussion.id),
        },
      );
    }
    const title = args.title ?? discussion.title;
    const body = args.body ?? discussion.body;
    if (title === discussion.title && body === discussion.body) {
      return discussionOutcome(tx, discussion.id);
    }
    await keepRevision(tx, discussion.id, discussion.title, discussion.body);
    await tx.db
      .updateTable("discussion")
      .set({
        title,
        body,
        version: discussion.version + 1,
        edited_at: tx.at,
        updated_at: tx.at,
      })
      .where("id", "=", discussion.id)
      .execute();
    const seq = await tx.emit(
      "discussion.updated",
      { projectId: discussion.project_id },
      { discussionId: discussion.id, action: "edited", commentId: null },
    );
    await publish(tx, {
      source: { kind: "discussion", id: discussion.id, discussion },
      before: [discussion.body],
      after: [body],
      seq,
    });
    return discussionOutcome(tx, discussion.id);
  },

  async "discussion.reply"(tx, args) {
    const discussion = await findDiscussion(tx.db, args.discussion);
    await spendDraft(tx, args.draft);
    let replyTo: ReplyTo | null = null;
    if (args.parent) {
      const parent = await tx.db
        .selectFrom("discussion_comment")
        .innerJoin("session", "session.id", "discussion_comment.session_id")
        .select(["discussion_comment.id", "discussion_comment.discussion_id", "session.member_id"])
        .select("discussion_comment.deleted_at")
        .where("discussion_comment.id", "=", args.parent)
        .executeTakeFirst();
      if (parent?.discussion_id !== discussion.id) {
        throw new SignalError(
          "not_found",
          tr("被回复的内容不存在", "The item being replied to does not exist"),
          { ref: args.parent },
        );
      }
      if (!parent.deleted_at) replyTo = { commentId: parent.id, memberId: parent.member_id };
    }
    const id = newId("dsr");
    const seq = await tx.emit(
      "discussion.updated",
      { projectId: discussion.project_id },
      { discussionId: discussion.id, action: "replied", commentId: id },
    );
    await tx.db
      .insertInto("discussion_comment")
      .values({
        id,
        discussion_id: discussion.id,
        parent_id: args.parent ?? null,
        session_id: tx.session.id,
        body: args.body,
        seq,
        created_at: tx.at,
        edited_at: null,
      })
      .execute();
    if (args.parent) await reopenThread(tx, "discussion_comment", args.parent);
    await touchDiscussion(tx, discussion.id);
    await publish(tx, {
      source: { kind: "discussion_comment", id, discussion },
      after: [args.body],
      seq,
      replyTo,
      notifyFollowers: true,
    });
    return {
      data: async () => {
        const [comment] = await loadDiscussionComments(tx.db, { id });
        if (!comment) throw new Error(`回复不存在：${id}`);
        return { comment };
      },
    };
  },
};
