import type { Claim, SessionRef } from "../../contract/index.ts";
import type { Db } from "../../db/open.ts";
import { required } from "../lookup.ts";
import type { Row } from "../tx.ts";
import { sessionsById } from "./member.ts";

export const toClaim = (c: Row<"claim">, sessions: Map<string, SessionRef>): Claim => ({
  id: c.id,
  issueId: c.issue_id,
  session: required(sessions, c.session_id),
  startedAt: c.started_at,
  blockedReason: c.blocked_reason,
  endedAt: c.ended_at,
  endReason: c.end_reason,
  endNote: c.end_note,
});

export async function activeClaim(db: Db, issueId: string): Promise<Row<"claim"> | undefined> {
  return db
    .selectFrom("claim")
    .selectAll()
    .where("issue_id", "=", issueId)
    .where("ended_at", "is", null)
    .executeTakeFirst();
}

export async function loadClaim(db: Db, id: string): Promise<Claim> {
  const row = await db
    .selectFrom("claim")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirstOrThrow();
  return toClaim(row, await sessionsById(db, [row.session_id]));
}
