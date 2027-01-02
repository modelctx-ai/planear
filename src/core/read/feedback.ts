import type { Feedback } from "../../contract/index.ts";
import type { Db } from "../../db/open.ts";
import { required } from "../lookup.ts";
import { sessionsById } from "./member.ts";

const LATEST = 10;

/** 任务自身和与它重复的任务收到的反馈，最近的在前。 */
export async function loadFeedback(db: Db, issueId: string): Promise<Feedback[]> {
  const rows = await db
    .selectFrom("feedback")
    .innerJoin("issue", "issue.id", "feedback.issue_id")
    .selectAll("feedback")
    .where((eb) => eb.or([eb("issue.id", "=", issueId), eb("issue.duplicate_of_id", "=", issueId)]))
    .orderBy("feedback.created_at", "desc")
    .orderBy("feedback.id")
    .limit(LATEST)
    .execute();
  const sessions = await sessionsById(
    db,
    rows.map((row) => row.session_id),
  );
  return rows.map((row) => ({
    id: row.id,
    by: required(sessions, row.session_id),
    at: row.created_at,
    problem: row.problem,
    suggestion: row.suggestion,
    client: row.client,
    trace: row.trace_id,
    calls: JSON.parse(row.calls),
  }));
}
