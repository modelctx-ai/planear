import type { TextSource } from "../../contract/index.ts";
import { SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import type { ReactionTarget } from "../../db/schema.ts";
import { type Topic, toTextSource } from "../exchange/publish.ts";
import { loadReactions } from "../exchange/reactions.ts";
import { findDiscussion, loadDiscussionComments } from "../exchange/readers.ts";
import { loadComments } from "../read.ts";
import { findIssue, type IssueRow } from "../refs.ts";
import type { Row, Tx } from "../tx.ts";
import { eraseText, type Handlers, requireAuthor, target } from "./shared.ts";

/** 任务的评论与讨论的回复规则相同，只是存放的表不同。 */
type Found =
  | { table: "comment"; row: Row<"comment">; issue: IssueRow }
  | { table: "discussion_comment"; row: Row<"discussion_comment">; discussion: Row<"discussion"> };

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

const placeOf = (found: Found) =>
  found.table === "comment"
    ? { target: target(found.issue), discussionId: null }
    : {
        target: { projectId: found.discussion.project_id },
        discussionId: found.discussion.id,
      };

export const commentOutcome = (tx: Tx, { table, row }: Found) => ({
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

interface ReactionPlace {
  kind: ReactionTarget;
  id: string;
  target: { projectId: string | null; issue?: { id: string; version: number } };
  source: TextSource;
}

const NO_TOPIC: Topic = {
  issue_id: null,
  discussion_id: null,
  document_id: null,
  project_update_id: null,
};

/** 可以加表情的对象。编号和任务 ID 指任务描述，其余按 ID 查找。 */
async function findReactionTarget(tx: Tx, ref: string): Promise<ReactionPlace> {
  const place = (
    kind: ReactionTarget,
    id: string,
    at: ReactionPlace["target"],
    topic: Partial<Topic>,
  ): ReactionPlace => ({
    kind,
    id,
    target: at,
    source: toTextSource(kind, id, { ...NO_TOPIC, ...topic }),
  });
  const discussion = await tx.db
    .selectFrom("discussion")
    .select(["id", "project_id"])
    .where("id", "=", ref)
    .executeTakeFirst();
  if (discussion) {
    const topic = { discussion_id: discussion.id };
    return place("discussion", discussion.id, { projectId: discussion.project_id }, topic);
  }
  const update = await tx.db
    .selectFrom("project_update")
    .select(["id", "project_id"])
    .where("id", "=", ref)
    .executeTakeFirst();
  if (update) {
    const topic = { project_update_id: update.id };
    return place("project_update", update.id, { projectId: update.project_id }, topic);
  }
  const comment = await findComment(tx, ref).catch((error) => {
    if (error instanceof SignalError && error.code === "not_found") return null;
    throw error;
  });
  if (comment) {
    const topic =
      comment.table === "comment"
        ? { issue_id: comment.issue.id }
        : { discussion_id: comment.discussion.id };
    return place(comment.table, comment.row.id, placeOf(comment).target, topic);
  }
  const issue = await findIssue(tx.db, ref);
  return place("issue", issue.id, target(issue), { issue_id: issue.id });
}

export const commentOps: Handlers<"comment.resolve" | "comment.delete" | "reaction.set"> = {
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

  async "reaction.set"(tx, args) {
    const place = await findReactionTarget(tx, args.target);
    const key = { target_id: place.id, member_id: tx.member.id, emoji: args.emoji };
    const changed = args.on
      ? await tx.db
          .insertInto("reaction")
          .values({ ...key, target_kind: place.kind, created_at: tx.at })
          .onConflict((c) => c.doNothing())
          .returning("target_id")
          .execute()
      : await tx.db
          .deleteFrom("reaction")
          .where("target_id", "=", key.target_id)
          .where("member_id", "=", key.member_id)
          .where("emoji", "=", key.emoji)
          .returning("target_id")
          .execute();
    if (changed.length) {
      const payload = { source: place.source, emoji: args.emoji, on: args.on };
      await tx.emit("reaction.updated", place.target, payload);
    }
    return {
      data: async () => ({
        reactions: (await loadReactions(tx.db, [place.id])).get(place.id) ?? [],
      }),
    };
  },
};
