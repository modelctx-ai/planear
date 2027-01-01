import type { Claim, SessionRef } from "../../contract/index.ts";
import type { Db } from "../../db/open.ts";
import { required } from "../lookup.ts";
import type { Row } from "../tx.ts";
import { sessionsById } from "./member.ts";

/** 领取和其间最近一句进展。 */
export const selectClaims = (db: Db) =>
  db
    .selectFrom("claim")
    .selectAll("claim")
    .select((eb) =>
      (["text", "created_at"] as const).map((column) =>
        eb
          .selectFrom("progress")
          .select(column)
          .whereRef("progress.issue_id", "=", "claim.issue_id")
          .whereRef("progress.session_id", "=", "claim.session_id")
          .whereRef("progress.created_at", ">=", "claim.started_at")
          .where((within) =>
            within.or([
              within("claim.ended_at", "is", null),
              within("progress.created_at", "<=", within.ref("claim.ended_at")),
            ]),
          )
          .orderBy("progress.seq", "desc")
          .limit(1)
          .as(`progress_${column}`),
      ),
    );
type ClaimRow = Awaited<ReturnType<ReturnType<typeof selectClaims>["executeTakeFirstOrThrow"]>>;

export const toClaim = (c: ClaimRow, sessions: Map<string, SessionRef>): Claim => ({
  id: c.id,
  issueId: c.issue_id,
  session: required(sessions, c.session_id),
  startedAt: c.started_at,
  blockedReason: c.blocked_reason,
  progress:
    c.progress_text !== null && c.progress_created_at !== null
      ? { text: c.progress_text, at: c.progress_created_at }
      : null,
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
  const row = await selectClaims(db).where("claim.id", "=", id).executeTakeFirstOrThrow();
  return toClaim(row, await sessionsById(db, [row.session_id]));
}
