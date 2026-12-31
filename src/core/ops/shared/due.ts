import type { InboxReason } from "../../../contract/index.ts";
import { topicOf } from "../../read/topic.ts";
import { findIssue, type IssueRow } from "../../refs.ts";
import type { Tx } from "../../tx.ts";
import { today } from "./cycle.ts";
import { insertInboxItem } from "./inbox.ts";
import { target, UNFINISHED } from "./issue.ts";

const tell = (tx: Tx, issue: IssueRow, memberId: string, seq: number, reason: InboxReason) =>
  insertInboxItem(tx, {
    member_id: memberId,
    seq,
    reason,
    ...topicOf({ issue_id: issue.id }),
    source_kind: "issue",
    source_id: issue.id,
    excerpt: issue.title,
  });

/** 到了截止日通知经办人，没有经办人时通知创建人。改过截止日后重新通知。 */
export async function notifyDue(tx: Tx) {
  const rows = await tx.db
    .selectFrom("issue")
    .innerJoin("status", "status.id", "issue.status_id")
    .select("issue.id")
    .where("issue.due_date", "<=", await today(tx))
    .where((eb) =>
      eb.or([
        eb("issue.due_notified", "is", null),
        eb("issue.due_notified", "<>", eb.ref("issue.due_date")),
      ]),
    )
    .where("issue.archived_at", "is", null)
    .where("status.phase", "in", UNFINISHED)
    .orderBy("issue.due_date")
    .execute();
  for (const { id } of rows) {
    const issue = await findIssue(tx.db, id);
    if (!issue.due_date) continue;
    const seq = await tx.emit("issue.due", target(issue), { dueDate: issue.due_date });
    await tell(tx, issue, issue.assignee_id ?? issue.creator_id, seq, "due");
    await tx.db
      .updateTable("issue")
      .set({ due_notified: issue.due_date })
      .where("id", "=", id)
      .execute();
  }
}

export async function deliverReminders(tx: Tx) {
  const rows = await tx.db
    .deleteFrom("reminder")
    .where("remind_at", "<=", tx.at)
    .returningAll()
    .execute();
  for (const row of rows) {
    const issue = await findIssue(tx.db, row.issue_id);
    if (issue.deleted_at) continue;
    const seq = await tx.emit("issue.reminded", target(issue), { memberId: row.member_id });
    await tell(tx, issue, row.member_id, seq, "reminder");
  }
}
