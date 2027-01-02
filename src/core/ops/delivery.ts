import type { ResultFields } from "../../contract/index.ts";
import { SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import { loadDeliveries } from "../read/delivery.ts";
import { loadUnmet } from "../read/dependency.ts";
import { loadIssue } from "../read/issue.ts";
import { loadUnseen } from "../read/notice.ts";
import { activeMemberId, findActiveMember, findIssue, type IssueRow } from "../refs.ts";
import { effectiveReviewMode } from "../review-mode.ts";
import { newId, type Row, type Tx } from "../tx.ts";
import {
  claimOutcome,
  endClaim,
  openBlockingQuestions,
  requireHeldClaim,
  startClaim,
} from "./shared/claim.ts";
import { withDownstream } from "./shared/downstream.ts";
import type { Handlers } from "./shared/handlers.ts";
import { notifyAssignee } from "./shared/inbox.ts";
import { moveTo, target } from "./shared/issue.ts";

async function loadDelivery(tx: Tx, id: string) {
  const [delivery] = await loadDeliveries(tx.db, { deliveryId: id });
  if (!delivery)
    throw new SignalError("not_found", tr("交付不存在", "Delivery not found"), { ref: id });
  return delivery;
}

const deliveryOutcome = (tx: Tx, issue: IssueRow, id: string) => ({
  issueId: issue.id,
  data: async () => ({
    delivery: await loadDelivery(tx, id),
    issue: await loadIssue(tx.db, issue.id, tx.now),
  }),
});

/** 待验收的交付。已有结论或已撤回时返回已有结论。 */
async function findPending(tx: Tx, id: string) {
  const delivery = await loadDelivery(tx, id);
  if (delivery.state !== "pending") {
    throw new SignalError(
      "delivery_closed",
      tr("该交付已有结论或已撤回", "This delivery has already been reviewed or withdrawn"),
      {
        state: delivery.state,
        review: delivery.review,
      },
    );
  }
  return delivery;
}

async function requireNoOpenQuestion(tx: Tx, issue: IssueRow) {
  const questions = await openBlockingQuestions(tx, issue.id);
  if (questions.length) {
    throw new SignalError(
      "question_open",
      tr("有阻塞提问尚未答复", "A blocking question is still unanswered"),
      { questions },
    );
  }
}

function requireReviewer(tx: Tx, issue: IssueRow, delivererSessionId: string) {
  const mode = effectiveReviewMode(issue);
  if (mode === "human")
    tx.requireHuman(tr("该任务须由人验收", "This issue must be reviewed by a human"));
  if (mode === "peer" && delivererSessionId === tx.session.id) {
    throw new SignalError(
      "self_review",
      tr("不能验收本会话的交付", "A session cannot review its own delivery"),
    );
  }
}

async function addResultFields(
  tx: Tx,
  deliveryId: string,
  fields: ResultFields,
  byReviewer: boolean,
) {
  const rows = Object.entries(fields).map(([name, value]) => ({
    delivery_id: deliveryId,
    name,
    value: JSON.stringify(value),
    by_reviewer: byReviewer ? 1 : 0,
  }));
  if (rows.length) await tx.db.insertInto("result_field").values(rows).execute();
}

async function conclude(
  tx: Tx,
  deliveryId: string,
  review: Pick<Row<"review">, "verdict" | "note"> & { exempt?: boolean },
) {
  await tx.db
    .updateTable("delivery")
    .set({ state: review.verdict })
    .where("id", "=", deliveryId)
    .execute();
  await tx.db
    .insertInto("review")
    .values({
      delivery_id: deliveryId,
      verdict: review.verdict,
      session_id: review.exempt ? null : tx.session.id,
      exempt: review.exempt ? 1 : 0,
      note: review.note,
      created_at: tx.at,
    })
    .execute();
}

async function accept(
  tx: Tx,
  issue: IssueRow,
  deliveryId: string,
  note: string | null,
  result: ResultFields,
  exempt: boolean,
) {
  await withDownstream(tx, issue, async () => {
    await conclude(tx, deliveryId, { verdict: "accepted", note, exempt });
    const changes = await moveTo(tx, issue, "done", { accepted_delivery_id: deliveryId });
    const payload = { deliveryId, exempt, note, result, changes };
    await tx.emit("delivery.accepted", target(issue), payload);
  });
}

export const deliveryOps: Handlers<
  "delivery.submit" | "delivery.withdraw" | "review.accept" | "review.reject"
> = {
  async "delivery.submit"(tx, args) {
    const claim = await requireHeldClaim(tx, args.claim);
    const issue = await findIssue(tx.db, claim.issue_id);
    await requireNoOpenQuestion(tx, issue);
    const readUpTo = Math.max(args.readUpTo, claim.read_up_to);
    const unseen = await loadUnseen(tx.db, issue.id, readUpTo, tx.session.id);
    if (unseen.length) {
      throw new SignalError(
        "unseen_changes",
        tr(
          "有未读的新输入，请先阅读再交付",
          "There is new input you have not read. Read it before delivering",
        ),
        {
          unseen,
          position: tx.startSeq,
        },
      );
    }
    const mode = effectiveReviewMode(issue);
    const reviewer = args.reviewer ? await findActiveMember(tx.db, args.reviewer, tx.member) : null;
    if (reviewer && mode === "human" && reviewer.kind !== "human") {
      throw new SignalError(
        "human_required",
        tr(
          "该任务须由人验收，不能指定 Agent",
          "This issue must be reviewed by a human, so an agent cannot be the reviewer",
        ),
        {
          reviewer: reviewer.handle,
        },
      );
    }

    const id = newId("dlv");
    const last = await tx.db
      .selectFrom("delivery")
      .select((eb) => eb.fn.max("number").as("number"))
      .where("issue_id", "=", issue.id)
      .executeTakeFirst();
    const number = Number(last?.number ?? 0) + 1;
    await endClaim(tx, issue, claim, "delivered", null);
    const changes = await moveTo(
      tx,
      issue,
      "in_review",
      reviewer && mode !== "none" ? { assignee_id: reviewer.id } : {},
    );
    const seq = await tx.emit("delivery.submitted", target(issue), {
      deliveryId: id,
      number,
      changes,
    });
    if (changes.assignee) await notifyAssignee(tx, issue, seq);
    await tx.db
      .insertInto("delivery")
      .values({
        id,
        issue_id: issue.id,
        number,
        session_id: tx.session.id,
        note: args.note,
        evidence: JSON.stringify(args.evidence),
        state: "pending",
        seq,
        created_at: tx.at,
      })
      .execute();
    await addResultFields(tx, id, args.result, false);
    if (mode === "none") await accept(tx, issue, id, null, args.result, true);

    const outcome = deliveryOutcome(tx, issue, id);
    return {
      issueId: issue.id,
      data: async () => {
        const children = await tx.db
          .selectFrom("issue")
          .innerJoin("status", "status.id", "issue.status_id")
          .select("issue.number")
          .where("issue.parent_id", "=", issue.id)
          .where("issue.archived_at", "is", null)
          .where("status.phase", "not in", ["done", "canceled"])
          .orderBy("issue.number")
          .execute();
        return {
          ...(await outcome.data()),
          unfinishedChildren: children.map((c) => `${issue.project_key}-${c.number}`),
        };
      },
    };
  },

  async "delivery.withdraw"(tx, args) {
    const delivery = await findPending(tx, args.delivery);
    if (delivery.by.member.id !== tx.member.id) {
      throw new SignalError(
        "not_allowed",
        tr("只有交付成员能撤回", "Only the member who delivered can withdraw"),
        {
          ownerId: delivery.by.member.id,
        },
      );
    }
    const issue = await findIssue(tx.db, delivery.issueId);
    await tx.db
      .updateTable("delivery")
      .set({ state: "withdrawn" })
      .where("id", "=", delivery.id)
      .execute();
    await tx.emit("delivery.withdrawn", target(issue), { deliveryId: delivery.id, changes: {} });
    const previous = await tx.db
      .selectFrom("claim")
      .select("blocked_reason")
      .where("issue_id", "=", issue.id)
      .where("end_reason", "=", "delivered")
      .orderBy("ended_at", "desc")
      .limit(1)
      .executeTakeFirst();
    const blocked = (await loadUnmet(tx.db, issue.id)).length > 0;
    const reason = blocked ? (previous?.blocked_reason ?? null) : null;
    return claimOutcome(tx, issue, await startClaim(tx, issue, reason));
  },

  async "review.accept"(tx, args) {
    const delivery = await findPending(tx, args.delivery);
    const issue = await findIssue(tx.db, delivery.issueId);
    requireReviewer(tx, issue, delivery.by.id);
    await requireNoOpenQuestion(tx, issue);
    const added: ResultFields = {};
    for (const [name, value] of Object.entries(args.result)) {
      if (!Object.hasOwn(delivery.result, name)) added[name] = value;
      else if (delivery.result[name] !== value) {
        throw new SignalError(
          "invalid_input",
          tr(
            `不能改写交付者填写的「${name}」。不同意时请退回`,
            `Cannot overwrite “${name}” set by the deliverer. Reject the delivery if you disagree`,
          ),
          {
            current: delivery.result[name],
          },
        );
      }
    }
    await addResultFields(tx, delivery.id, added, true);
    const result = { ...delivery.result, ...added };
    await accept(tx, issue, delivery.id, args.note ?? null, result, false);
    return deliveryOutcome(tx, issue, delivery.id);
  },

  async "review.reject"(tx, args) {
    const delivery = await findPending(tx, args.delivery);
    const issue = await findIssue(tx.db, delivery.issueId);
    requireReviewer(tx, issue, delivery.by.id);
    await conclude(tx, delivery.id, { verdict: "rejected", note: args.reason });
    const changes = await moveTo(tx, issue, "todo", {
      assignee_id: await activeMemberId(tx.db, delivery.by.member.id),
    });
    const seq = await tx.emit("delivery.rejected", target(issue), {
      deliveryId: delivery.id,
      reason: args.reason,
      changes,
    });
    await notifyAssignee(tx, issue, seq, args.reason);
    return deliveryOutcome(tx, issue, delivery.id);
  },
};
