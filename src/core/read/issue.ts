import type { Issue } from "../../contract/index.ts";
import type { Db } from "../../db/open.ts";
import { pageIssues, reportsOf } from "../filter/index.ts";
import { required, unique } from "../lookup.ts";
import { loadClaim, selectClaims, toClaim } from "./claim.ts";
import type { Readers } from "./context.ts";
import { loadBlockers } from "./dependency.ts";
import { loadLabels } from "./label.ts";
import { membersById, sessionsById } from "./member.ts";

/** 使未接手的任务开始等待的最近一次事件。 */
async function waitingSince(db: Db, issues: { id: string; created_at: string }[]) {
  const since = new Map(issues.map((i) => [i.id, i.created_at]));
  if (!issues.length) return since;
  const events = await db
    .selectFrom("event")
    .select(["issue_id", "type", "payload", "created_at"])
    .where("issue_id", "in", [...since.keys()])
    .where("type", "in", [
      "issue.assigned",
      "issue.updated",
      "issue.dependencies_changed",
      "claim.ended",
      "question.answered",
      "question.withdrawn",
      "delivery.rejected",
    ])
    .orderBy("seq")
    .execute();
  for (const event of events) {
    const p = JSON.parse(event.payload);
    const starts =
      event.type === "issue.updated"
        ? ["phase", "archived", "deleted", "dependencies"].some((field) => field in p.changes)
        : event.type === "issue.dependencies_changed"
          ? p.after.satisfied && !p.before.satisfied
          : event.type === "question.answered"
            ? p.blocking && p.version === 1
            : event.type === "question.withdrawn"
              ? p.blocking
              : true;
    if (starts && event.issue_id) since.set(event.issue_id, event.created_at);
  }
  return since;
}

/** 按给定顺序批量读取。 */
export async function loadIssues(db: Db, ids: string[], now: Date): Promise<Issue[]> {
  if (!ids.length) return [];
  const rows = await db
    .selectFrom("issue")
    .innerJoin("status", "status.id", "issue.status_id")
    .innerJoin("project", "project.id", "issue.project_id")
    .innerJoin("issue_fact", "issue_fact.issue_id", "issue.id")
    .leftJoin("milestone", "milestone.id", "issue.milestone_id")
    .leftJoin("cycle", "cycle.id", "issue.cycle_id")
    .leftJoin("team", "team.id", "cycle.team_id")
    .selectAll("issue")
    .select(["milestone.name as milestone_name", "team.key as team_key"])
    .select(["cycle.number as cycle_number", "cycle.name as cycle_name"])
    .select(["status.name as status_name", "status.phase"])
    .select(["project.key as project_key", "project.stall_minutes"])
    .select(["issue_fact.blocked", "issue_fact.claimable", "issue_fact.open_questions"])
    .select(["issue_fact.open_blocking_questions", reportsOf.as("reports")])
    .where("issue.id", "in", ids)
    .execute();
  const questions = await db
    .selectFrom("question")
    .select(["issue_id", "addressee_id"])
    .distinct()
    .where("issue_id", "in", ids)
    .where("state", "=", "open")
    .where("addressee_id", "is not", null)
    .execute();
  const members = await membersById(db, [
    ...rows.flatMap((i) => [i.assignee_id, i.creator_id]),
    ...questions.map((q) => q.addressee_id),
  ]);
  const blockers = await loadBlockers(db, ids);
  const children = await db
    .selectFrom("issue")
    .innerJoin("issue_fact", "issue_fact.issue_id", "issue.id")
    .select((eb) => ["issue.parent_id", "issue_fact.phase", eb.fn.countAll<number>().as("count")])
    .where("issue.parent_id", "in", ids)
    .where("issue_fact.counted", "=", 1)
    .groupBy(["issue.parent_id", "issue_fact.phase"])
    .execute();
  const labelRows = await db
    .selectFrom("issue_label")
    .selectAll()
    .where("issue_id", "in", ids)
    .execute();
  const labels = await loadLabels(db, unique(labelRows.map((l) => l.label_id)));
  const claims = await selectClaims(db)
    .innerJoin("session", "session.id", "claim.session_id")
    .select("session.last_write_at")
    .where("claim.issue_id", "in", ids)
    .where("claim.ended_at", "is", null)
    .execute();
  const sessions = await sessionsById(
    db,
    claims.map((c) => c.session_id),
  );
  const claimByIssue = new Map(claims.map((c) => [c.issue_id, c]));
  const since = await waitingSince(
    db,
    rows.filter((i) => i.claimable === 1 && i.assignee_id),
  );

  const byId = new Map<string, Issue>();
  for (const i of rows) {
    const claim = claimByIssue.get(i.id);
    const subIssues = { done: 0, total: 0 };
    for (const { phase, count } of children.filter((c) => c.parent_id === i.id)) {
      subIssues.total += Number(count);
      if (phase === "done") subIssues.done += Number(count);
    }
    const labelIds = new Set(labelRows.filter((l) => l.issue_id === i.id).map((l) => l.label_id));
    byId.set(i.id, {
      id: i.id,
      identifier: `${i.project_key}-${i.number}`,
      title: i.title,
      phase: i.phase,
      projectId: i.project_id,
      projectKey: i.project_key,
      status: { id: i.status_id, name: i.status_name, phase: i.phase },
      priority: i.priority,
      estimate: i.estimate,
      labels: labels.filter((l) => labelIds.has(l.id)),
      creator: required(members, i.creator_id),
      assignee: i.assignee_id ? required(members, i.assignee_id) : null,
      parentId: i.parent_id,
      subIssues,
      dueDate: i.due_date,
      milestone: i.milestone_id ? { id: i.milestone_id, name: i.milestone_name ?? "" } : null,
      cycle: i.cycle_id
        ? {
            id: i.cycle_id,
            number: i.cycle_number ?? 0,
            name: i.cycle_name,
            teamKey: i.team_key ?? "",
          }
        : null,
      blocked: i.blocked === 1,
      blockedBy: blockers.get(i.id) ?? [],
      claimable: i.claimable === 1,
      unattendedSince: since.get(i.id) ?? null,
      stalled:
        claim !== undefined &&
        i.open_blocking_questions === 0 &&
        now.getTime() - Date.parse(claim.last_write_at) > i.stall_minutes * 60_000,
      openQuestions: i.open_questions,
      reports: Number(i.reports) || null,
      awaitingAnswerFrom: questions.flatMap((q) =>
        q.issue_id === i.id && q.addressee_id ? [required(members, q.addressee_id)] : [],
      ),
      claim: claim ? toClaim(claim, sessions) : null,
      endedAt: i.ended_at,
      archivedAt: i.archived_at,
      deletedAt: i.deleted_at,
      version: i.version,
      createdAt: i.created_at,
      updatedAt: i.updated_at,
    });
  }
  return ids.map((id) => required(byId, id));
}

export async function loadIssue(db: Db, id: string, now: Date): Promise<Issue> {
  const [issue] = await loadIssues(db, [id], now);
  if (!issue) throw new Error(`Issue 不存在：${id}`);
  return issue;
}

export const issueReaders: Readers<"issue.list" | "claim.mine"> = {
  "issue.list": async ({ db, me, now }, args) => {
    const { ids, total, nextCursor } = await pageIssues(db, args, { memberId: me.id, now });
    return { items: await loadIssues(db, ids, now), total, nextCursor };
  },

  "claim.mine": async ({ db, me, sessionKey: key, now }, args) => {
    const rows = await db
      .selectFrom("claim")
      .innerJoin("session", "session.id", "claim.session_id")
      .select(["claim.id", "claim.issue_id"])
      .where("claim.ended_at", "is", null)
      .where("session.member_id", "=", me.id)
      .$if(args.scope === "session", (q) => q.where("session.key", "=", key))
      .orderBy("claim.started_at")
      .execute();
    const result = [];
    for (const row of rows) {
      result.push({
        claim: await loadClaim(db, row.id),
        issue: await loadIssue(db, row.issue_id, now),
      });
    }
    return result;
  },
};
