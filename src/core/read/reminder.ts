import type { Reminder, reminderQueries } from "../../contract/index.ts";
import type { Db } from "../../db/open.ts";
import { required } from "../lookup.ts";
import type { Readers } from "./context.ts";
import { loadIssueRefs } from "./issue-ref.ts";

export async function loadReminders(db: Db, memberId: string): Promise<Reminder[]> {
  const rows = await db
    .selectFrom("reminder")
    .selectAll()
    .where("member_id", "=", memberId)
    .orderBy("remind_at")
    .execute();
  const refs = await loadIssueRefs(
    db,
    rows.map((row) => row.issue_id),
  );
  const byId = new Map(refs.map((ref) => [ref.id, ref]));
  return rows.map((row) => ({ issue: required(byId, row.issue_id), at: row.remind_at }));
}

export const reminderReaders: Readers<keyof typeof reminderQueries> = {
  "reminder.list": ({ db, me }) => loadReminders(db, me.id),
};
