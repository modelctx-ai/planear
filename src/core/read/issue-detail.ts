import type { IssueDetail } from "../../contract/index.ts";
import type { Db } from "../../db/open.ts";
import { required } from "../lookup.ts";
import { findIssue, type IssueRow } from "../refs.ts";
import { effectiveReviewMode } from "../review-mode.ts";
import { selectClaims, toClaim } from "./claim.ts";
import { loadComments } from "./comment.ts";
import type { Readers } from "./context.ts";
import { loadDeliveries } from "./delivery.ts";
import { loadConditions } from "./dependency.ts";
import { loadFeedback } from "./feedback.ts";
import { loadFollowers } from "./follow.ts";
import { loadIssueNodes } from "./graph.ts";
import { loadIssue } from "./issue.ts";
import { loadAncestors, loadIssueRefs } from "./issue-ref.ts";
import { sessionsById } from "./member.ts";
import { loadQuestions } from "./question.ts";
import { loadReactions } from "./reaction.ts";

export async function loadIssueDetail(db: Db, id: string, now: Date): Promise<IssueDetail> {
  const row: IssueRow = await findIssue(db, id);
  const issue = await loadIssue(db, id, now);
  const conditions = await loadConditions(db, id);
  const fact = await db
    .selectFrom("issue_fact")
    .select("dependencies_satisfied")
    .where("issue_id", "=", id)
    .executeTakeFirstOrThrow();
  const children = await db
    .selectFrom("issue")
    .select("id")
    .where("parent_id", "=", id)
    .where("deleted_at", "is", null)
    .execute();
  const dependents = await db
    .selectFrom("dependency")
    .innerJoin("issue", "issue.id", "dependency.issue_id")
    .select(["issue_id", "field", "expected"])
    .where("upstream_id", "=", id)
    .where("issue.deleted_at", "is", null)
    .orderBy("dependency.position")
    .execute();
  const relations = await db
    .selectFrom("issue_relation")
    .innerJoin("issue as a", "a.id", "issue_relation.issue_id")
    .innerJoin("issue as b", "b.id", "issue_relation.related_id")
    .selectAll("issue_relation")
    .where("a.deleted_at", "is", null)
    .where("b.deleted_at", "is", null)
    .where((eb) => eb.or([eb("issue_id", "=", id), eb("related_id", "=", id)]))
    .execute();
  const progress = await db
    .selectFrom("progress")
    .selectAll()
    .where("issue_id", "=", id)
    .orderBy("seq", "desc")
    .limit(1)
    .executeTakeFirst();
  const claims = await selectClaims(db)
    .where("claim.issue_id", "=", id)
    .where("claim.ended_at", "is not", null)
    .execute();
  // 同一毫秒内可能先后结束又建立领取，按结束事件的顺序排列。
  const endedOrder = await db
    .selectFrom("event")
    .select(["seq", "payload"])
    .where("issue_id", "=", id)
    .where("type", "=", "claim.ended")
    .execute();
  const endedSeq = new Map(endedOrder.map((e) => [JSON.parse(e.payload).claimId, e.seq]));
  claims.sort((a, b) => (endedSeq.get(b.id) ?? 0) - (endedSeq.get(a.id) ?? 0));
  const sessions = await sessionsById(db, [
    progress?.session_id ?? null,
    ...claims.map((c) => c.session_id),
  ]);
  const deliveries = await loadDeliveries(db, { issueId: id });
  const accepted = deliveries.find((d) => d.id === row.accepted_delivery_id);
  const ancestors = await loadAncestors(db, row.parent_id);
  const [discoveredFrom] = await loadIssueRefs(db, [row.discovered_from_id]);
  const [duplicateOf] = await loadIssueRefs(db, [row.duplicate_of_id]);
  const duplicates = await db
    .selectFrom("issue")
    .select("id")
    .where("duplicate_of_id", "=", id)
    .where("deleted_at", "is", null)
    .execute();

  const recurrence = row.recurrence_id
    ? await db
        .selectFrom("recurrence")
        .select(["id", "unit", "count", "next_due"])
        .where("id", "=", row.recurrence_id)
        .executeTakeFirst()
    : null;

  return {
    ...issue,
    description: row.description,
    acceptance: row.acceptance,
    reviewMode: { override: row.review_mode, effective: effectiveReviewMode(row) },
    recurrence: recurrence
      ? {
          id: recurrence.id,
          every: { unit: recurrence.unit, count: recurrence.count },
          nextDue: recurrence.next_due,
        }
      : null,
    parent: ancestors.at(-1) ?? null,
    ancestors,
    children: await loadIssueRefs(
      db,
      children.map((c) => c.id),
    ),
    related: await loadIssueRefs(
      db,
      relations.map((r) => (r.issue_id === id ? r.related_id : r.issue_id)),
    ),
    discoveredFrom: discoveredFrom ?? null,
    duplicateOf: duplicateOf ?? null,
    duplicates: await loadIssueRefs(
      db,
      duplicates.map((d) => d.id),
    ),
    links: JSON.parse(row.links),
    dependencies: {
      mode: row.dependency_mode,
      satisfied: fact.dependencies_satisfied === 1,
      conditions,
    },
    dependents: (
      await loadIssueRefs(
        db,
        dependents.map((d) => d.issue_id),
      )
    ).map((ref) => ({
      ...ref,
      awaits: dependents
        .filter((d) => d.issue_id === ref.id && d.field)
        .map((d) => ({ field: d.field, equals: JSON.parse(d.expected ?? "null") })),
    })),
    reactions: (await loadReactions(db, [id])).get(id) ?? [],
    progress: progress
      ? {
          text: progress.text,
          by: required(sessions, progress.session_id),
          at: progress.created_at,
        }
      : null,
    questions: await loadQuestions(db, { issueId: id }),
    deliveries,
    result: accepted
      ? {
          deliveryId: accepted.id,
          note: accepted.note,
          evidence: accepted.evidence,
          fields: accepted.result,
        }
      : null,
    humanComments: await loadComments(db, { issueId: id, humanOnly: true }),
    documents: await db
      .selectFrom("issue_reference")
      .innerJoin("document", "document.id", "issue_reference.source_id")
      .select(["document.id", "document.title"])
      .where("issue_reference.source_kind", "=", "document")
      .where("issue_reference.issue_id", "=", id)
      .where("document.archived_at", "is", null)
      .orderBy("document.updated_at", "desc")
      .execute(),
    nodes: await loadIssueNodes(db, id),
    feedback: issue.reports ? await loadFeedback(db, id) : [],
    followers: await loadFollowers(db, id),
    pastClaims: claims.map((c) => toClaim(c, sessions)),
  };
}

export const issueDetailReaders: Readers<"issue.get"> = {
  "issue.get": async ({ db, now }, args) =>
    loadIssueDetail(db, (await findIssue(db, args.issue)).id, now),
};
