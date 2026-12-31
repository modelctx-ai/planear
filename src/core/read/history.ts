import type { HistoryEntry, ViewChange } from "../../contract/index.ts";
import type { Db } from "../../db/open.ts";
import { required } from "../lookup.ts";
import { findIssue } from "../refs.ts";
import type { Row } from "../tx.ts";
import type { Readers } from "./context.ts";
import { loadIssueRefs } from "./issue-ref.ts";
import { sessionsById } from "./member.ts";

async function loadHistory(
  db: Db,
  issueId: string,
  after: number,
  limit: number,
): Promise<HistoryEntry[]> {
  const rows = await db
    .selectFrom("event")
    .selectAll()
    .where("issue_id", "=", issueId)
    .where("seq", ">", after)
    .orderBy("seq")
    .limit(limit)
    .execute();
  return toHistory(db, rows);
}

/** 调用方按查询条件说明读到的是操作事件还是视图事件。 */
export async function toHistory<E extends HistoryEntry | ViewChange = HistoryEntry>(
  db: Db,
  rows: Row<"event">[],
): Promise<E[]> {
  const sessions = await sessionsById(
    db,
    rows.map((e) => e.session_id),
  );
  const issues = await loadIssueRefs(db, [...new Set(rows.flatMap((e) => e.issue_id ?? []))]);
  const identifiers = new Map(issues.map((issue) => [issue.id, issue.identifier]));
  const entries = rows.map((e) => ({
    seq: e.seq,
    id: e.id,
    commitId: e.commit_id,
    type: e.type,
    projectId: e.project_id,
    issueId: e.issue_id,
    identifier: identifiers.get(e.issue_id ?? "") ?? null,
    by: e.session_id ? required(sessions, e.session_id) : null,
    causeId: e.cause_id,
    payload: JSON.parse(e.payload),
    at: e.created_at,
  }));
  return entries as unknown as E[];
}

export const historyReaders: Readers<"issue.history"> = {
  "issue.history": async ({ db }, args) =>
    loadHistory(db, (await findIssue(db, args.issue)).id, args.after, args.limit),
};
