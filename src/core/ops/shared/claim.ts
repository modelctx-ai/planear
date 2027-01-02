import { type Changes, type ClaimEndReason, SignalError } from "../../../contract/index.ts";
import { tr } from "../../../contract/locale.ts";
import { activeClaim, loadClaim } from "../../read/claim.ts";
import { loadIssueDetail } from "../../read/issue-detail.ts";
import { loadProjectBrief } from "../../read/project.ts";
import { guidanceFor } from "../../read/workspace.ts";
import type { IssueRow } from "../../refs.ts";
import { newId, type Row, type Tx } from "../../tx.ts";
import { readIssueInbox } from "./inbox.ts";
import { moveTo, target } from "./issue.ts";

export const claimOutcome = (tx: Tx, issue: IssueRow, claimId: string) => ({
  issueId: issue.id,
  data: async () => ({
    claim: await loadClaim(tx.db, claimId),
    issue: await loadIssueDetail(tx.db, issue.id, tx.now),
    project: await loadProjectBrief(tx.db, issue.project_id),
    guidance: await guidanceFor(tx.db, issue.project_id),
  }),
});

async function holderOf(tx: Tx, issueId: string) {
  const claim = await activeClaim(tx.db, issueId);
  if (!claim) return null;
  const { id, session, startedAt } = await loadClaim(tx.db, claim.id);
  return { claimId: id, session, startedAt, mine: session.id === tx.session.id };
}

async function claimLost(tx: Tx, claim: Row<"claim">, message: string): Promise<SignalError> {
  return new SignalError("claim_lost", message, {
    claimId: claim.id,
    reason: claim.end_reason,
    note: claim.end_note,
    endedAt: claim.ended_at,
    holder: await holderOf(tx, claim.issue_id),
  });
}

/** 找到仍然有效的领取，不要求由本会话持有。 */
export async function findActiveClaim(tx: Tx, claimId: string): Promise<Row<"claim">> {
  const claim = await tx.db
    .selectFrom("claim")
    .selectAll()
    .where("id", "=", claimId)
    .executeTakeFirst();
  if (!claim)
    throw new SignalError("not_found", tr("领取不存在", "Claim not found"), { ref: claimId });
  if (claim.ended_at) throw await claimLost(tx, claim, tr("该领取已结束", "This claim has ended"));
  return claim;
}

/** 旧会话不能覆盖新会话：只有持有会话能用自己的有效领取写入。 */
export async function requireHeldClaim(tx: Tx, claimId: string): Promise<Row<"claim">> {
  const claim = await findActiveClaim(tx, claimId);
  if (claim.session_id !== tx.session.id)
    throw await claimLost(
      tx,
      claim,
      tr("该领取由其他会话持有", "This claim is held by another session"),
    );
  return claim;
}

export async function startClaim(tx: Tx, issue: IssueRow, blockedReason: string | null) {
  const id = newId("clm");
  const changes = await moveTo(tx, issue, "in_progress", { assignee_id: tx.member.id });
  await tx.db
    .insertInto("claim")
    .values({
      id,
      issue_id: issue.id,
      session_id: tx.session.id,
      blocked_reason: blockedReason,
      // 领取响应已包含此刻的全部上下文。
      read_up_to: tx.seq + 1,
      started_at: tx.at,
      ended_at: null,
      end_reason: null,
      end_note: null,
    })
    .execute();
  await tx.emit("claim.created", target(issue), { claimId: id, blockedReason, changes });
  await readIssueInbox(tx, issue.id);
  return id;
}

export async function endClaim(
  tx: Tx,
  issue: IssueRow,
  claim: Row<"claim">,
  reason: ClaimEndReason,
  note: string | null,
  changes: Changes = {},
) {
  await tx.db
    .updateTable("claim")
    .set({ ended_at: tx.at, end_reason: reason, end_note: note })
    .where("id", "=", claim.id)
    .execute();
  const holder = await loadClaim(tx.db, claim.id);
  await tx.emit("claim.ended", target(issue), {
    claimId: claim.id,
    memberId: holder.session.member.id,
    reason,
    note,
    changes,
  });
}

/** 收回领取，任务退回待办，经办人不变。 */
export const revokeClaim = async (tx: Tx, issue: IssueRow, claim: Row<"claim">, reason: string) =>
  endClaim(tx, issue, claim, "revoked", reason, await moveTo(tx, issue, "todo"));

export async function alreadyClaimed(tx: Tx, issue: IssueRow): Promise<SignalError | null> {
  const holder = await holderOf(tx, issue.id);
  if (!holder) return null;
  const by = `@${holder.session.member.handle}/${holder.session.name ?? holder.session.key}`;
  return new SignalError(
    "already_claimed",
    tr(`${issue.identifier} 已由 ${by} 领取`, `${issue.identifier} is already claimed by ${by}`),
    { holder },
  );
}

export async function openBlockingQuestions(tx: Tx, issueId: string) {
  return tx.db
    .selectFrom("question")
    .select(["id", "body"])
    .where("issue_id", "=", issueId)
    .where("state", "=", "open")
    .where("blocking", "=", 1)
    .execute();
}
