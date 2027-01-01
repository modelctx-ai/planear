import type { InboxReason, QuestionAnswer } from "../../../contract/index.ts";
import { startedDownstream } from "../../read/dependency.ts";
import { answerText } from "../../read/question.ts";
import { topicOf } from "../../read/topic.ts";
import type { IssueRow } from "../../refs.ts";
import type { Row, Tx } from "../../tx.ts";
import { insertInboxItem } from "./inbox.ts";

/** 待审核时该由谁复核：指定的验收者，没有指定就是项目负责人。 */
async function reviewerOf(tx: Tx, issue: IssueRow): Promise<string | null> {
  const delivery = await tx.db
    .selectFrom("delivery")
    .innerJoin("session", "session.id", "delivery.session_id")
    .select("session.member_id")
    .where("delivery.issue_id", "=", issue.id)
    .where("delivery.state", "=", "pending")
    .executeTakeFirstOrThrow();
  if (issue.assignee_id && issue.assignee_id !== delivery.member_id) return issue.assignee_id;
  const project = await tx.db
    .selectFrom("project")
    .select("lead_id")
    .where("id", "=", issue.project_id)
    .executeTakeFirstOrThrow();
  return project.lead_id;
}

/**
 * 已有人按旧答复做完或正在做时，答复有变要告诉他们。本任务仍在进行中的会话不在此列，
 * 它会在 notices.unseen 得知，交付前必须读。同一提问未读的只留最新一条。
 */
export async function notifyAnswerChanged(
  tx: Tx,
  issue: IssueRow,
  question: Row<"question">,
  answer: Pick<QuestionAnswer, "version" | "option" | "text">,
  seq: number,
) {
  const delivered = issue.phase === "in_review" || issue.phase === "done";
  if (answer.version === 1 && !delivered) return;
  const members = new Set(
    (await startedDownstream(tx.db, [issue.id])).map(({ memberId }) => memberId),
  );
  if (issue.phase === "in_review") {
    const reviewer = await reviewerOf(tx, issue);
    if (reviewer) members.add(reviewer);
  }
  members.delete(tx.member.id);
  const asked = [...question.body.replace(/\s+/g, " ").trim()];
  const body = asked.length > 80 ? `${asked.slice(0, 80).join("")}…` : asked.join("");
  for (const memberId of members) {
    await tx.db
      .deleteFrom("inbox_item")
      .where("member_id", "=", memberId)
      .where("reason", "=", "answer")
      .where("source_id", "=", question.id)
      .where("read_at", "is", null)
      .execute();
    await insertInboxItem(tx, {
      member_id: memberId,
      seq,
      reason: "answer" satisfies InboxReason,
      ...topicOf({ issue_id: issue.id }),
      source_kind: "question",
      source_id: question.id,
      excerpt: `${body} → ${answerText({ options: JSON.parse(question.options) }, answer)}`,
    });
  }
}
