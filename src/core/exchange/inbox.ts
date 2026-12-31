import type { ExpressionBuilder } from "kysely";
import type { InboxReason } from "../../contract/index.ts";
import type { Db } from "../../db/open.ts";
import type { Database } from "../../db/schema.ts";
import type { IssueRow } from "../refs.ts";
import { newId, type Row, type Tx } from "../tx.ts";

type Item = Omit<Row<"inbox_item">, "id" | "event_id" | "read_at" | "snoozed_until" | "removed_at">;

/** 话题各列，每条消息恰有一列非空。 */
export const TOPICS = ["issue_id", "discussion_id", "document_id", "project_update_id"] as const;

export async function insertInboxItem(tx: Tx, item: Item) {
  const event = await tx.db
    .selectFrom("event")
    .select("id")
    .where("seq", "=", item.seq)
    .executeTakeFirstOrThrow();
  // 同一话题有新消息，稍后提醒的随之提前出现。
  let snoozed = tx.db
    .updateTable("inbox_item")
    .set({ snoozed_until: null })
    .where("member_id", "=", item.member_id)
    .where("snoozed_until", "is not", null);
  for (const topic of TOPICS) snoozed = snoozed.where(topic, item[topic] ? "=" : "is", item[topic]);
  await snoozed.execute();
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
  if (!issue.assignee_id || issue.assignee_id === tx.member.id) return;
  await insertInboxItem(tx, {
    member_id: issue.assignee_id,
    seq,
    reason: "assignment" satisfies InboxReason,
    issue_id: issue.id,
    discussion_id: null,
    document_id: null,
    project_update_id: null,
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

/** 已到提醒时间，或没有设提醒。 */
export const isAwake = (at: string) => (eb: ExpressionBuilder<Database, "inbox_item">) =>
  eb.or([eb("inbox_item.snoozed_until", "is", null), eb("inbox_item.snoozed_until", "<=", at)]);

export async function countUnread(db: Db, memberId: string, at: string): Promise<number> {
  const { count } = await db
    .selectFrom("inbox_item")
    .select((eb) => eb.fn.countAll().as("count"))
    .where("member_id", "=", memberId)
    .where("read_at", "is", null)
    .where(isAwake(at))
    .executeTakeFirstOrThrow();
  return Number(count);
}
