import type { HistoryEntry } from "../contract/index.ts";
import type { Db } from "../db/open.ts";

export async function headPosition(db: Db): Promise<number> {
  const row = await db
    .selectFrom("event")
    .select((eb) => eb.fn.max("seq").as("seq"))
    .executeTakeFirst();
  return Number(row?.seq ?? 0);
}

export function historyRows(db: Db) {
  return db
    .selectFrom("event as e")
    .leftJoin("session as s", "s.id", "e.session_id")
    .leftJoin("member as m", "m.id", "s.member_id")
    .select([
      "e.seq",
      "e.id",
      "e.commit_id",
      "e.type",
      "e.project_id",
      "e.issue_id",
      "e.cause_id",
      "e.payload",
      "e.created_at",
      "s.id as session_id",
      "s.key as session_key",
      "s.name as session_name",
      "m.id as member_id",
      "m.handle as member_handle",
      "m.name as member_name",
      "m.kind as member_kind",
    ]);
}

type HistoryRow = Awaited<ReturnType<ReturnType<typeof historyRows>["execute"]>>[number];

export function toHistoryEntry(row: HistoryRow): HistoryEntry {
  const by =
    row.session_id !== null &&
    row.session_key !== null &&
    row.member_id !== null &&
    row.member_handle !== null &&
    row.member_name !== null &&
    row.member_kind !== null
      ? {
          id: row.session_id,
          key: row.session_key,
          name: row.session_name,
          member: {
            id: row.member_id,
            handle: row.member_handle,
            name: row.member_name,
            kind: row.member_kind,
          },
        }
      : null;
  return {
    seq: row.seq,
    id: row.id,
    commitId: row.commit_id,
    type: row.type,
    projectId: row.project_id,
    issueId: row.issue_id,
    by,
    causeId: row.cause_id,
    payload: JSON.parse(row.payload),
    at: row.created_at,
  };
}
