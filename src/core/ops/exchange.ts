import { PlanearError } from "../../contract/index.ts";
import { publish, type ReplyTo } from "../exchange/publish.ts";
import { findDiscussion, loadDiscussion, loadDiscussionComments } from "../exchange/readers.ts";
import { loadComments } from "../read.ts";
import { findIssue, findProject } from "../refs.ts";
import { newId, type Row, type Tx } from "../tx.ts";
import { type Handlers, target, touch } from "./shared.ts";

const discussionOutcome = (tx: Tx, id: string) => ({
  data: async () => ({ discussion: await loadDiscussion(tx.db, id) }),
});

async function requireAuthor(tx: Tx, sessionId: string) {
  const author = await tx.db
    .selectFrom("session")
    .select("member_id")
    .where("id", "=", sessionId)
    .executeTakeFirstOrThrow();
  if (author.member_id !== tx.member.id) {
    throw new PlanearError("not_allowed", "只有作者能编辑", { authorId: author.member_id });
  }
}

async function keepRevision(tx: Tx, targetId: string, title: string | null, body: string) {
  const last = await tx.db
    .selectFrom("text_revision")
    .select((eb) => eb.fn.max("number").as("number"))
    .where("target_id", "=", targetId)
    .executeTakeFirst();
  await tx.db
    .insertInto("text_revision")
    .values({
      target_id: targetId,
      number: Number(last?.number ?? 0) + 1,
      title,
      body,
      replaced_at: tx.at,
    })
    .execute();
}

async function touchDiscussion(tx: Tx, id: string) {
  await tx.db.updateTable("discussion").set({ updated_at: tx.at }).where("id", "=", id).execute();
}

async function editIssueComment(tx: Tx, comment: Row<"comment">, body: string) {
  await requireAuthor(tx, comment.session_id);
  const issue = await findIssue(tx.db, comment.issue_id);
  if (body !== comment.body) {
    await keepRevision(tx, comment.id, null, comment.body);
    await tx.db
      .updateTable("comment")
      .set({ body, edited_at: tx.at })
      .where("id", "=", comment.id)
      .execute();
    const seq = await tx.emit("comment.updated", target(issue), { commentId: comment.id });
    await touch(tx, issue);
    await publish(tx, {
      source: { kind: "comment", id: comment.id, issue },
      before: [comment.body],
      after: [body],
      seq,
    });
  }
  return {
    issueId: issue.id,
    data: async () => ({
      comment: (await loadComments(tx.db, { commentIds: [comment.id] }))[0] ?? null,
      reply: null,
    }),
  };
}

async function editReply(tx: Tx, comment: Row<"discussion_comment">, body: string) {
  await requireAuthor(tx, comment.session_id);
  const discussion = await findDiscussion(tx.db, comment.discussion_id);
  if (body !== comment.body) {
    await keepRevision(tx, comment.id, null, comment.body);
    await tx.db
      .updateTable("discussion_comment")
      .set({ body, edited_at: tx.at })
      .where("id", "=", comment.id)
      .execute();
    const seq = await tx.emit(
      "discussion.updated",
      { projectId: discussion.project_id },
      { discussionId: discussion.id, action: "edited", commentId: comment.id },
    );
    await touchDiscussion(tx, discussion.id);
    await publish(tx, {
      source: { kind: "discussion_comment", id: comment.id, discussion },
      before: [comment.body],
      after: [body],
      seq,
    });
  }
  return {
    data: async () => ({
      comment: null,
      reply: (await loadDiscussionComments(tx.db, { id: comment.id }))[0] ?? null,
    }),
  };
}

export const exchangeOps: Handlers<
  | "discussion.create"
  | "discussion.update"
  | "discussion.reply"
  | "comment.update"
  | "follow.set"
  | "inbox.mark_read"
> = {
  async "discussion.create"(tx, args) {
    const project = await findProject(tx.db, args.project);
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
      throw new PlanearError("version_conflict", "讨论已被修改", {
        version: discussion.version,
        current: await loadDiscussion(tx.db, discussion.id),
      });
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
    let replyTo: ReplyTo | null = null;
    if (args.parent) {
      const parent = await tx.db
        .selectFrom("discussion_comment")
        .innerJoin("session", "session.id", "discussion_comment.session_id")
        .select(["discussion_comment.id", "discussion_comment.discussion_id", "session.member_id"])
        .where("discussion_comment.id", "=", args.parent)
        .executeTakeFirst();
      if (parent?.discussion_id !== discussion.id) {
        throw new PlanearError("not_found", "被回复的内容不存在", { ref: args.parent });
      }
      replyTo = { commentId: parent.id, memberId: parent.member_id };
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

  async "comment.update"(tx, args) {
    const comment = await tx.db
      .selectFrom("comment")
      .selectAll()
      .where("id", "=", args.comment)
      .executeTakeFirst();
    if (comment) return editIssueComment(tx, comment, args.body);
    const reply = await tx.db
      .selectFrom("discussion_comment")
      .selectAll()
      .where("id", "=", args.comment)
      .executeTakeFirst();
    if (reply) return editReply(tx, reply, args.body);
    throw new PlanearError("not_found", "评论不存在", { ref: args.comment });
  },

  async "follow.set"(tx, args) {
    const topic = args.issue
      ? { issue_id: (await findIssue(tx.db, args.issue)).id, discussion_id: null }
      : {
          issue_id: null,
          discussion_id: (await findDiscussion(tx.db, args.discussion ?? "")).id,
        };
    await tx.db
      .deleteFrom("follow")
      .where("member_id", "=", tx.member.id)
      .where((eb) =>
        eb.or([eb("issue_id", "=", topic.issue_id), eb("discussion_id", "=", topic.discussion_id)]),
      )
      .execute();
    await tx.db
      .insertInto("follow")
      .values({ ...topic, member_id: tx.member.id, following: args.follow ? 1 : 0 })
      .execute();
    return { data: async () => ({ follow: args.follow }) };
  },

  async "inbox.mark_read"(tx, args) {
    const marked = await tx.db
      .updateTable("inbox_item")
      .set({ read_at: tx.at })
      .where("member_id", "=", tx.member.id)
      .where("read_at", "is", null)
      .$if(args.items !== undefined, (q) => q.where("id", "in", [...(args.items ?? []), ""]))
      .$if(args.upTo !== undefined, (q) => q.where("seq", "<=", args.upTo ?? 0))
      .returning("id")
      .execute();
    return { data: async () => ({ marked: marked.length }) };
  },
};
