import { SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import { loadComments } from "../read/comment.ts";
import { findDiscussion, loadDiscussionComments } from "../read/discussion.ts";
import { loadIssue } from "../read/issue.ts";
import { findIssue, type IssueRow } from "../refs.ts";
import { newId, type Row, type Tx } from "../tx.ts";
import type { Handlers } from "./shared/handlers.ts";
import { target, touch } from "./shared/issue.ts";
import { publish, type ReplyTo } from "./shared/publish.ts";
import { eraseText, keepRevision, requireAuthor, spendDraft } from "./shared/text.ts";

export async function touchDiscussion(tx: Tx, id: string) {
  await tx.db.updateTable("discussion").set({ updated_at: tx.at }).where("id", "=", id).execute();
}

async function commentEdited(tx: Tx, { row, issue }: Found<"comment">, body: string) {
  const seq = await tx.emit("comment.updated", target(issue), { commentId: row.id });
  await touch(tx, issue);
  await publish(tx, {
    source: { kind: "comment", id: row.id, issue },
    before: [row.body],
    after: [body],
    seq,
  });
}

async function replyEdited(tx: Tx, { row, discussion }: Found<"discussion_comment">, body: string) {
  const seq = await tx.emit(
    "discussion.updated",
    { projectId: discussion.project_id },
    { discussionId: discussion.id, action: "edited", commentId: row.id },
  );
  await touchDiscussion(tx, discussion.id);
  await publish(tx, {
    source: { kind: "discussion_comment", id: row.id, discussion },
    before: [row.body],
    after: [body],
    seq,
  });
}

/** 任务的评论与讨论的回复规则相同，只是存放的表不同。 */
type AnyComment =
  | { table: "comment"; row: Row<"comment">; issue: IssueRow }
  | { table: "discussion_comment"; row: Row<"discussion_comment">; discussion: Row<"discussion"> };
type Found<T extends AnyComment["table"] = AnyComment["table"]> = Extract<AnyComment, { table: T }>;

export async function findComment(tx: Tx, id: string): Promise<Found> {
  const row = await tx.db
    .selectFrom("comment")
    .selectAll()
    .where("id", "=", id)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
  if (row) return { table: "comment", row, issue: await findIssue(tx.db, row.issue_id) };
  const reply = await tx.db
    .selectFrom("discussion_comment")
    .selectAll()
    .where("id", "=", id)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
  if (!reply)
    throw new SignalError("not_found", tr("评论不存在", "Comment not found"), { ref: id });
  const discussion = await findDiscussion(tx.db, reply.discussion_id);
  return { table: "discussion_comment", row: reply, discussion };
}

export const placeOf = (found: Found) =>
  found.table === "comment"
    ? { target: target(found.issue), discussionId: null }
    : {
        target: { projectId: found.discussion.project_id },
        discussionId: found.discussion.id,
      };

const commentOutcome = (tx: Tx, { table, row }: Found) => ({
  data: async () =>
    table === "comment"
      ? {
          comment: (await loadComments(tx.db, { commentIds: [row.id] }))[0] ?? null,
          reply: null,
        }
      : {
          comment: null,
          reply: (await loadDiscussionComments(tx.db, { id: row.id }))[0] ?? null,
        },
});

/** 所在话题的顶层评论。 */
async function rootOf(tx: Tx, table: Found["table"], id: string) {
  for (let at = id; ; ) {
    const row = await tx.db
      .selectFrom(table)
      .select(["id", "parent_id", "resolved_at"])
      .where("id", "=", at)
      .executeTakeFirstOrThrow();
    if (!row.parent_id) return row;
    at = row.parent_id;
  }
}

async function setResolved(tx: Tx, found: Found, resolved: boolean, replyId: string | null) {
  await tx.db
    .updateTable(found.table)
    .set({
      resolved_at: resolved ? tx.at : null,
      resolved_by: resolved ? tx.session.id : null,
      resolution_id: replyId,
    })
    .where("id", "=", found.row.id)
    .execute();
  const place = placeOf(found);
  await tx.emit("comment.resolved", place.target, {
    commentId: found.row.id,
    discussionId: place.discussionId,
    resolved,
    replyId,
  });
}

/** 有新回复时恢复为未解决。 */
export async function reopenThread(tx: Tx, table: Found["table"], parentId: string) {
  const root = await rootOf(tx, table, parentId);
  if (!root.resolved_at) return;
  if (table === "comment") {
    const row = await tx.db
      .selectFrom("comment")
      .selectAll()
      .where("id", "=", root.id)
      .executeTakeFirstOrThrow();
    await setResolved(tx, { table, row, issue: await findIssue(tx.db, row.issue_id) }, false, null);
  } else {
    const row = await tx.db
      .selectFrom("discussion_comment")
      .selectAll()
      .where("id", "=", root.id)
      .executeTakeFirstOrThrow();
    const discussion = await findDiscussion(tx.db, row.discussion_id);
    await setResolved(tx, { table, row, discussion }, false, null);
  }
}

/** 删去没有回复的行；上级若已是空位且不再有回复，一并删去。 */
async function prune(tx: Tx, table: Found["table"], id: string) {
  for (let at: string | null = id; at; ) {
    const child = await tx.db
      .selectFrom(table)
      .select("id")
      .where("parent_id", "=", at)
      .limit(1)
      .executeTakeFirst();
    if (child) return;
    const row: { parent_id: string | null; deleted_at: string | null } = await tx.db
      .selectFrom(table)
      .select(["parent_id", "deleted_at"])
      .where("id", "=", at)
      .executeTakeFirstOrThrow();
    if (!row.deleted_at) return;
    await tx.db.deleteFrom(table).where("id", "=", at).execute();
    at = row.parent_id;
  }
}

export const commentOps: Handlers<
  "comment.create" | "comment.update" | "comment.resolve" | "comment.delete"
> = {
  async "comment.create"(tx, args) {
    const issue = await findIssue(tx.db, args.issue);
    await spendDraft(tx, args.draft);
    let replyTo: ReplyTo | null = null;
    if (args.parent) {
      const parent = await tx.db
        .selectFrom("comment")
        .innerJoin("session", "session.id", "comment.session_id")
        .select(["comment.id", "comment.issue_id", "comment.deleted_at", "session.member_id"])
        .where("comment.id", "=", args.parent)
        .executeTakeFirst();
      if (parent?.issue_id !== issue.id) {
        throw new SignalError(
          "not_found",
          tr("被回复的评论不存在", "The comment being replied to does not exist"),
          { ref: args.parent },
        );
      }
      if (!parent.deleted_at) replyTo = { commentId: parent.id, memberId: parent.member_id };
    }
    const id = newId("cmm");
    const parentId = args.parent ?? null;
    const seq = await tx.emit("comment.created", target(issue), { commentId: id, parentId });
    await tx.db
      .insertInto("comment")
      .values({
        id,
        issue_id: issue.id,
        parent_id: parentId,
        session_id: tx.session.id,
        body: args.body,
        seq,
        created_at: tx.at,
      })
      .execute();
    if (parentId) await reopenThread(tx, "comment", parentId);
    await touch(tx, issue);
    await publish(tx, {
      source: { kind: "comment", id, issue },
      after: [args.body],
      seq,
      replyTo,
      notifyFollowers: true,
    });
    return {
      issueId: issue.id,
      data: async () => {
        const [comment] = await loadComments(tx.db, { commentIds: [id] });
        if (!comment) throw new Error(`评论不存在：${id}`);
        return { comment, issue: await loadIssue(tx.db, issue.id, tx.now) };
      },
    };
  },

  async "comment.update"(tx, args) {
    const found = await findComment(tx, args.comment);
    const { table, row } = found;
    await requireAuthor(tx, row.session_id);
    if (args.body !== row.body) {
      await keepRevision(tx, row.id, null, row.body);
      await tx.db
        .updateTable(table)
        .set({ body: args.body, edited_at: tx.at })
        .where("id", "=", row.id)
        .execute();
      if (found.table === "comment") await commentEdited(tx, found, args.body);
      else await replyEdited(tx, found, args.body);
    }
    return {
      ...(found.table === "comment" && { issueId: found.issue.id }),
      ...commentOutcome(tx, found),
    };
  },

  async "comment.resolve"(tx, args) {
    const found = await findComment(tx, args.comment);
    const { table, row } = found;
    if (row.parent_id) {
      const root = await rootOf(tx, table, row.id);
      throw new SignalError(
        "invalid_input",
        tr(
          "只能解决整个话题，请给出顶层评论",
          "Only a whole thread can be resolved. Give its top-level comment",
        ),
        {
          candidates: [root.id],
        },
      );
    }
    let replyId: string | null = null;
    if (args.resolved && args.reply) {
      const reply = await findComment(tx, args.reply);
      const sameThread =
        reply.table === table &&
        reply.row.id !== row.id &&
        (await rootOf(tx, table, reply.row.id)).id === row.id;
      if (!sameThread) {
        throw new SignalError(
          "invalid_input",
          tr("该回复不在这个话题中", "That reply is not in this thread"),
          { refs: [args.reply] },
        );
      }
      replyId = reply.row.id;
    }
    const unchanged = (row.resolved_at !== null) === args.resolved && row.resolution_id === replyId;
    if (!unchanged) await setResolved(tx, found, args.resolved, replyId);
    return commentOutcome(tx, found);
  },

  async "comment.delete"(tx, args) {
    const found = await findComment(tx, args.comment);
    const { table, row } = found;
    await requireAuthor(tx, row.session_id);
    await eraseText(tx, row.id);
    await tx.db
      .updateTable(table)
      .set({ resolution_id: null })
      .where("resolution_id", "=", row.id)
      .execute();
    await tx.db
      .updateTable(table)
      .set({ body: "", deleted_at: tx.at })
      .where("id", "=", row.id)
      .execute();
    await prune(tx, table, row.id);
    const place = placeOf(found);
    await tx.emit("comment.deleted", place.target, {
      commentId: row.id,
      discussionId: place.discussionId,
      commentSeq: row.seq,
    });
    return { data: async () => ({ id: row.id }) };
  },
};
