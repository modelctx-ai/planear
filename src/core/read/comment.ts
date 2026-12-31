import type { Comment, CommentState, Reaction, SessionRef } from "../../contract/index.ts";
import type { Db } from "../../db/open.ts";
import { required } from "../lookup.ts";
import { findIssue } from "../refs.ts";
import type { Row } from "../tx.ts";
import type { Readers } from "./context.ts";
import { sessionsById } from "./member.ts";
import { loadReactions } from "./reaction.ts";

/** 任务评论与讨论回复共有的部分。 */
export function commentState(
  c: Row<"comment"> | Row<"discussion_comment">,
  sessions: Map<string, SessionRef>,
  reactions: Map<string, Reaction[]>,
): CommentState {
  return {
    reactions: reactions.get(c.id) ?? [],
    resolved:
      c.resolved_at && c.resolved_by
        ? { by: required(sessions, c.resolved_by), at: c.resolved_at, replyId: c.resolution_id }
        : null,
    deleted: c.deleted_at !== null,
  };
}

export async function loadComments(
  db: Db,
  by: { issueId: string; humanOnly?: boolean; after?: number } | { commentIds: string[] },
): Promise<Comment[]> {
  if ("commentIds" in by && !by.commentIds.length) return [];
  let query = db.selectFrom("comment").selectAll("comment").orderBy("comment.seq");
  if ("commentIds" in by) query = query.where("comment.id", "in", by.commentIds);
  else {
    query = query
      .where("comment.issue_id", "=", by.issueId)
      .where("comment.seq", ">", by.after ?? -1);
  }
  const rows = await query.execute();
  const sessions = await sessionsById(
    db,
    rows.flatMap((c) => [c.session_id, c.resolved_by]),
  );
  const reactions = await loadReactions(
    db,
    rows.map((c) => c.id),
  );
  const comments = rows.map((c) => ({
    ...commentState(c, sessions, reactions),
    id: c.id,
    issueId: c.issue_id,
    parentId: c.parent_id,
    by: required(sessions, c.session_id),
    body: c.body,
    seq: c.seq,
    createdAt: c.created_at,
    editedAt: c.edited_at,
  }));
  return "humanOnly" in by && by.humanOnly
    ? comments.filter((c) => c.by.member.kind === "human" && !c.deleted)
    : comments;
}

export const commentReaders: Readers<"comment.list"> = {
  "comment.list": async ({ db }, args) =>
    loadComments(db, { issueId: (await findIssue(db, args.issue)).id, after: args.after }),
};
