import type { EventPayloads, Notices, UnseenInput } from "../../contract/index.ts";
import type { Db } from "../../db/open.ts";
import { required } from "../lookup.ts";
import type { Row } from "../tx.ts";
import { loadComments } from "./comment.ts";
import { loadUnmet } from "./dependency.ts";
import { countUnread } from "./inbox.ts";
import { sessionsById } from "./member.ts";

/** after 之后、来自其他会话的人的评论、答复，以及对描述和验收项的修改。 */
export async function loadUnseen(
  db: Db,
  issueId: string,
  after: number,
  readerSessionId: string,
): Promise<UnseenInput[]> {
  const events = await db
    .selectFrom("event")
    .innerJoin("session", "session.id", "event.session_id")
    .innerJoin("member", "member.id", "session.member_id")
    .select(["event.seq", "event.type", "event.payload", "event.created_at", "event.session_id"])
    .select("member.kind")
    .where("event.issue_id", "=", issueId)
    .where("event.seq", ">", after)
    .where("event.session_id", "<>", readerSessionId)
    .where("event.type", "in", [
      "comment.created",
      "comment.updated",
      "comment.deleted",
      "question.answered",
      "issue.updated",
    ])
    .orderBy("event.seq")
    .execute();
  const sessions = await sessionsById(
    db,
    events.map((e) => e.session_id),
  );
  const comments = new Map(
    (
      await loadComments(db, {
        commentIds: events
          .filter((e) => e.type === "comment.created" || e.type === "comment.updated")
          .map((e) => JSON.parse(e.payload).commentId),
      })
    ).map((c) => [c.id, c]),
  );
  const unseen: UnseenInput[] = [];
  for (const event of events) {
    const base = {
      seq: event.seq,
      by: required(sessions, event.session_id ?? ""),
      at: event.created_at,
    };
    const payload = JSON.parse(event.payload);
    if (event.type === "comment.created" || event.type === "comment.updated") {
      if (event.kind !== "human") continue;
      const { commentId } = payload as EventPayloads["comment.created"];
      const comment = comments.get(commentId);
      if (!comment || comment.deleted) continue;
      unseen.push({ ...base, type: "comment", content: { commentId, body: comment.body } });
    } else if (event.type === "comment.deleted") {
      // 读过之后才删除的等于撤回要求；没读过的不必再提。
      const { commentId, commentSeq } = payload as EventPayloads["comment.deleted"];
      if (event.kind !== "human" || commentSeq > after) continue;
      unseen.push({ ...base, type: "comment", content: { commentId, deleted: true } });
    } else if (event.type === "question.answered") {
      const { questionId, version, option, text } = payload as EventPayloads["question.answered"];
      unseen.push({ ...base, type: "answer", content: { questionId, version, option, text } });
    } else {
      const { changes } = payload as EventPayloads["issue.updated"];
      const edited = ["description", "acceptance"].filter((field) => field in changes);
      if (!edited.length) continue;
      const content = Object.fromEntries(edited.map((field) => [field, changes[field]?.[1]]));
      unseen.push({ ...base, type: "edit", content });
    }
  }
  return unseen;
}

/**
 * 响应可交给调用者确认的位置。本会话领取的任务有人的新输入、而响应没有带出时，停在它之前，
 * 否则把 position 填进 readUpTo 会把没看过的内容记为已读。shown 是响应已完整带出的任务或提问。
 */
async function readablePosition(
  db: Db,
  reader: { memberId: string; sessionKey: string },
  latest: number,
  shown: { issueId?: string | undefined; questionId?: string | undefined } = {},
): Promise<number> {
  const claims = await db
    .selectFrom("claim")
    .innerJoin("session", "session.id", "claim.session_id")
    .selectAll("claim")
    .where("claim.ended_at", "is", null)
    .where("session.member_id", "=", reader.memberId)
    .where("session.key", "=", reader.sessionKey)
    .execute();
  let position = latest;
  for (const claim of claims) {
    if (claim.issue_id === shown.issueId) continue;
    const unseen = await loadUnseen(db, claim.issue_id, claim.read_up_to, claim.session_id);
    const first = unseen.find(
      (u) => u.type !== "answer" || u.content.questionId !== shown.questionId,
    );
    if (first) position = Math.min(position, first.seq - 1);
  }
  return position;
}

export async function loadNotices(db: Db, claim: Row<"claim">): Promise<Notices> {
  return {
    unseen: await loadUnseen(db, claim.issue_id, claim.read_up_to, claim.session_id),
    unmetDependencies: await loadUnmet(db, claim.issue_id),
  };
}

/** 每个响应都带上的位置与未读数。 */
export const readerState = async (
  db: Db,
  reader: { memberId: string; sessionKey: string; at: string },
  latest: number,
  shown?: Parameters<typeof readablePosition>[3],
) => ({
  position: await readablePosition(db, reader, latest, shown),
  unread: await countUnread(db, reader.memberId, reader.at),
});
