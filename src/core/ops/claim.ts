import { SignalError, type Sort } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import { orderIssues, pageWhere } from "../filter/index.ts";
import { loadUnmet } from "../read/dependency.ts";
import { readView } from "../read/view.ts";
import { activeMemberId, findIssue, findProject } from "../refs.ts";
import { newId } from "../tx.ts";
import {
  alreadyClaimed,
  claimOutcome,
  endClaim,
  findActiveClaim,
  openBlockingQuestions,
  requireHeldClaim,
  revokeClaim,
  startClaim,
} from "./shared/claim.ts";
import type { Handlers } from "./shared/handlers.ts";
import { issueOutcome, moveTo, requirePhase, target, touch } from "./shared/issue.ts";

/** 视图未规定次序时，同一优先级内按手动排序领取。 */
const QUEUE: Sort[] = [
  { field: "priority", direction: "desc" },
  { field: "manual", direction: "asc" },
];

export const claimOps: Handlers<
  | "issue.claim"
  | "issue.claim_next"
  | "claim.takeover"
  | "claim.release"
  | "claim.revoke"
  | "progress.report"
> = {
  async "issue.claim"(tx, args) {
    const issue = await findIssue(tx.db, args.issue);
    const taken = await alreadyClaimed(tx, issue);
    if (taken) throw taken;
    requirePhase(
      issue,
      ["todo"],
      tr("只有待办的任务可以领取", "Only issues in the todo phase can be claimed"),
    );
    // 指给已停用成员的任务没有人会来接，按没有经办人处理。
    const assignee = await activeMemberId(tx.db, issue.assignee_id);
    if (assignee && assignee !== tx.member.id) {
      throw new SignalError(
        "assigned_to_other",
        tr(
          `${issue.identifier} 已指给其他成员`,
          `${issue.identifier} is assigned to another member`,
        ),
        {
          assigneeId: assignee,
        },
      );
    }
    const conditions = await loadUnmet(tx.db, issue.id);
    const questions = await openBlockingQuestions(tx, issue.id);
    const blocked = conditions.length > 0 || questions.length > 0;
    if (blocked && !args.startBlockedReason) {
      throw new SignalError(
        "blocked",
        tr(
          `${issue.identifier} 的前置条件或阻塞提问尚未解决`,
          `${issue.identifier} has unmet dependencies or open blocking questions`,
        ),
        {
          conditions,
          questions,
        },
      );
    }
    const id = await startClaim(tx, issue, blocked ? (args.startBlockedReason ?? null) : null);
    return claimOutcome(tx, issue, id);
  },

  async "issue.claim_next"(tx, args) {
    const project = args.project ? await findProject(tx.db, args.project) : null;
    const view = args.view ? await readView(tx.db, args.view, tx.member.id) : null;
    const matches = await pageWhere(
      tx.db,
      { filter: view?.filter, narrow: args.filter },
      { memberId: tx.member.id, now: tx.now },
    );
    const candidates = tx.db
      .selectFrom("issue")
      .innerJoin("issue_fact", "issue_fact.issue_id", "issue.id")
      .select("issue.id")
      .where("issue_fact.claimable", "=", 1)
      .where("issue_fact.unfinished_children", "=", 0)
      .where((eb) =>
        eb.or([
          eb("issue.assignee_id", "is", null),
          eb("issue.assignee_id", "=", tx.member.id),
          eb(
            "issue.assignee_id",
            "in",
            eb.selectFrom("member").select("member.id").where("disabled_at", "is not", null),
          ),
        ]),
      )
      .where(matches)
      .$if(project !== null, (q) => q.where("issue.project_id", "=", project?.id ?? ""));
    const next = await orderIssues(
      candidates,
      view?.display.sort.length ? view.display.sort : QUEUE,
    )
      .limit(1)
      .executeTakeFirst();
    if (!next) return { data: async () => null };
    const issue = await findIssue(tx.db, next.id);
    return claimOutcome(tx, issue, await startClaim(tx, issue, null));
  },

  async "claim.takeover"(tx, args) {
    const claim = await findActiveClaim(tx, args.claim);
    if (claim.session_id === tx.session.id) {
      throw new SignalError(
        "invalid_input",
        tr(
          "本会话已持有该任务，无需接管",
          "This session already holds the issue, so there is nothing to take over",
        ),
      );
    }
    const issue = await findIssue(tx.db, claim.issue_id);
    await endClaim(tx, issue, claim, "taken_over", args.reason);
    // 带阻塞开工的声明随任务延续，除非阻塞已经解除。
    const blocked = (await loadUnmet(tx.db, issue.id)).length > 0;
    return claimOutcome(
      tx,
      issue,
      await startClaim(tx, issue, blocked ? claim.blocked_reason : null),
    );
  },

  async "claim.release"(tx, args) {
    const claim = await requireHeldClaim(tx, args.claim);
    const issue = await findIssue(tx.db, claim.issue_id);
    await endClaim(tx, issue, claim, "released", args.note, await moveTo(tx, issue, "todo"));
    return issueOutcome(tx, issue);
  },

  async "claim.revoke"(tx, args) {
    tx.requireHuman(tr("只有人能收回领取", "Only a human can revoke a claim"));
    const claim = await findActiveClaim(tx, args.claim);
    const issue = await findIssue(tx.db, claim.issue_id);
    await revokeClaim(tx, issue, claim, args.reason);
    return issueOutcome(tx, issue);
  },

  async "progress.report"(tx, args) {
    const claim = await requireHeldClaim(tx, args.claim);
    const issue = await findIssue(tx.db, claim.issue_id);
    const seq = await tx.emit("progress.reported", target(issue), {
      claimId: claim.id,
      text: args.text,
    });
    await tx.db
      .insertInto("progress")
      .values({
        id: newId("prg"),
        issue_id: issue.id,
        session_id: tx.session.id,
        text: args.text,
        seq,
        created_at: tx.at,
      })
      .execute();
    await touch(tx, issue);
    return issueOutcome(tx, issue);
  },
};
