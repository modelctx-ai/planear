import type { InboxReason } from "../../../contract/index.ts";
import { inTopic, topicOf } from "../../read/topic.ts";
import { activeMemberId, type IssueRow } from "../../refs.ts";
import { newId, type Row, type Tx } from "../../tx.ts";

type Item = Omit<Row<"inbox_item">, "id" | "event_id" | "read_at" | "snoozed_until" | "removed_at">;

/** 停用的成员不再收到消息。 */
export async function insertInboxItem(tx: Tx, item: Item) {
  if (!(await activeMemberId(tx.db, item.member_id))) return;
  const event = await tx.db
    .selectFrom("event")
    .select("id")
    .where("seq", "=", item.seq)
    .executeTakeFirstOrThrow();
  // 同一话题有新消息，稍后提醒的随之提前出现。
  await tx.db
    .updateTable("inbox_item")
    .set({ snoozed_until: null })
    .where("member_id", "=", item.member_id)
    .where("snoozed_until", "is not", null)
    .where(inTopic(item))
    .execute();
  await tx.db
    .insertInto("inbox_item")
    .values({
      ...item,
      excerpt: [...item.excerpt].slice(0, 200).join(""),
      id: newId("inb"),
      event_id: event.id,
      read_at: null,
      snoozed_until: null,
      removed_at: null,
    })
    .execute();
}

/** 任务交到别人手里时送达对方。text 为空时用标题。 */
export async function notifyAssignee(tx: Tx, issue: IssueRow, seq: number, text?: string) {
  if (!issue.assignee_id || issue.assignee_id === tx.actorId) return;
  await insertInboxItem(tx, {
    member_id: issue.assignee_id,
    seq,
    reason: "assignment" satisfies InboxReason,
    ...topicOf({ issue_id: issue.id }),
    source_kind: "issue",
    source_id: issue.id,
    excerpt: text ?? issue.title,
  });
}

/**
 * 领取响应和 notices.unseen 已带出的消息不必再读一遍：指派、描述中的提及和人的评论。
 * Agent 的评论和提问不在其中，仍留作未读。
 */
export async function readIssueInbox(tx: Tx, issueId: string, upTo = tx.seq) {
  await tx.db
    .updateTable("inbox_item")
    .set({ read_at: tx.at })
    .where("member_id", "=", tx.member.id)
    .where("issue_id", "=", issueId)
    .where("seq", "<=", upTo)
    .where("read_at", "is", null)
    .where((eb) =>
      eb.or([
        eb("source_kind", "=", "issue"),
        eb.and([
          eb("source_kind", "=", "comment"),
          eb(
            "event_id",
            "in",
            eb
              .selectFrom("event")
              .innerJoin("session", "session.id", "event.session_id")
              .innerJoin("member", "member.id", "session.member_id")
              .select("event.id")
              .where("event.issue_id", "=", issueId)
              .where("member.kind", "=", "human"),
          ),
        ]),
      ]),
    )
    .execute();
}
