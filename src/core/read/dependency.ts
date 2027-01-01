import type { SelectQueryBuilder } from "kysely";
import type { Blocker, DependencyCondition, ResultValue } from "../../contract/index.ts";
import type { Db } from "../../db/open.ts";
import type { Database } from "../../db/schema.ts";
import { required, unique } from "../lookup.ts";
import { lastAnswers } from "./delivery.ts";
import { loadIssueRefs } from "./issue-ref.ts";
import { membersById, sessionsById } from "./member.ts";

/** 被阻塞的 Issue 各自未满足的上游，以及谁在做。ids 可以是子查询。 */
export async function loadBlockers(
  db: Db,
  ids: string[] | SelectQueryBuilder<Database, "issue", { id: string }>,
): Promise<Map<string, Blocker[]>> {
  const rows = await db
    .selectFrom("dependency_fact")
    .innerJoin("issue_fact", "issue_fact.issue_id", "dependency_fact.issue_id")
    .innerJoin("issue as upstream", "upstream.id", "dependency_fact.upstream_id")
    .leftJoin("claim", (join) =>
      join.onRef("claim.issue_id", "=", "upstream.id").on("claim.ended_at", "is", null),
    )
    .select(["dependency_fact.issue_id", "dependency_fact.upstream_id", "dependency_fact.reason"])
    .select(["upstream.assignee_id", "claim.session_id"])
    .where("issue_fact.blocked", "=", 1)
    .where("dependency_fact.reason", "is not", null)
    .where("dependency_fact.issue_id", "in", ids)
    .orderBy("dependency_fact.position")
    .execute();
  const pick = (id: "upstream_id" | "assignee_id" | "session_id") => rows.map((row) => row[id]);
  const refs = new Map((await loadIssueRefs(db, pick("upstream_id"))).map((ref) => [ref.id, ref]));
  const members = await membersById(db, pick("assignee_id"));
  const sessions = await sessionsById(db, pick("session_id"));

  const blockers = new Map<string, Blocker[]>();
  for (const { issue_id, upstream_id, reason, assignee_id, session_id } of rows) {
    const own = blockers.get(issue_id) ?? [];
    // 同一上游可以有多个结果条件，只列一次。
    if (!reason || own.some((blocker) => blocker.id === upstream_id)) continue;
    blockers.set(issue_id, [
      ...own,
      {
        ...required(refs, upstream_id),
        reason,
        assignee: assignee_id ? required(members, assignee_id) : null,
        session: session_id ? required(sessions, session_id) : null,
      },
    ]);
  }
  return blockers;
}

export async function loadConditions(db: Db, issueId: string): Promise<DependencyCondition[]> {
  const rows = await db
    .selectFrom("dependency_fact")
    .selectAll()
    .where("issue_id", "=", issueId)
    .orderBy("position")
    .execute();
  const upstreamIds = unique(rows.map((d) => d.upstream_id));
  const refs = await loadIssueRefs(db, upstreamIds);
  const answered = await lastAnswers(db, upstreamIds);
  const accepted = new Map(
    (
      await db
        .selectFrom("issue")
        .innerJoin("delivery", "delivery.id", "issue.accepted_delivery_id")
        .select(["issue.id", "delivery.seq"])
        .where("issue.id", "in", [...upstreamIds, ""])
        .execute()
    ).map((row) => [row.id, row.seq]),
  );
  const upstreams = new Map(refs.map((r) => [r.id, r]));
  const parse = (value: string | null): ResultValue | null =>
    value === null ? null : JSON.parse(value);
  return rows.map((d) => ({
    upstream: required(upstreams, d.upstream_id),
    field: d.field || null,
    equals: parse(d.expected),
    actual: parse(d.actual),
    satisfied: d.reason === null,
    reason: d.reason,
    answersChangedSince:
      (answered.get(d.upstream_id) ?? 0) > (accepted.get(d.upstream_id) ?? Infinity),
  }));
}

/** 整组依赖仍未满足时，返回其中未满足的条件；ANY 已满足时为空。 */
export async function loadUnmet(db: Db, issueId: string): Promise<DependencyCondition[]> {
  const fact = await db
    .selectFrom("issue_fact")
    .select("dependencies_satisfied")
    .where("issue_id", "=", issueId)
    .executeTakeFirstOrThrow();
  if (fact.dependencies_satisfied === 1) return [];
  return (await loadConditions(db, issueId)).filter((c) => !c.satisfied);
}

/** 直接依赖这些任务且已经开工的下游，以及各由谁在做：进行中为领取者，待审核为交付者。 */
export async function startedDownstream(db: Db, upstreamIds: string[]) {
  const downstream = db
    .selectFrom("dependency")
    .innerJoin("issue", "issue.id", "dependency.issue_id")
    .where("dependency.upstream_id", "in", [...upstreamIds, ""])
    .where("issue.deleted_at", "is", null)
    .select(["dependency.upstream_id as upstreamId", "issue.id as issueId"])
    .distinct();
  const claimed = await downstream
    .innerJoin("claim", "claim.issue_id", "issue.id")
    .innerJoin("session", "session.id", "claim.session_id")
    .where("claim.ended_at", "is", null)
    .select("session.member_id as memberId")
    .execute();
  const delivered = await downstream
    .innerJoin("delivery", "delivery.issue_id", "issue.id")
    .innerJoin("session", "session.id", "delivery.session_id")
    .where("delivery.state", "=", "pending")
    .select("session.member_id as memberId")
    .execute();
  return [...claimed, ...delivered];
}
