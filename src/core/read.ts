import type { SelectQueryBuilder } from "kysely";
import type {
  Blocker,
  Claim,
  Comment,
  CommentState,
  Completion,
  Delivery,
  DependencyCondition,
  EventPayloads,
  HistoryEntry,
  Issue,
  IssueDetail,
  IssueRef,
  Label,
  LabelRef,
  Member,
  MemberRef,
  Milestone,
  Notices,
  Project,
  ProjectBrief,
  Question,
  Reaction,
  ResultValue,
  ReviewMode,
  SessionRef,
  UnseenInput,
  ViewChange,
} from "../contract/index.ts";
import type { Db } from "../db/open.ts";
import type { Database } from "../db/schema.ts";
import { loadReactions } from "./exchange/reactions.ts";
import type { IssueRow } from "./refs.ts";
import { findIssue } from "./refs.ts";
import type { Row } from "./tx.ts";

const unique = (values: (string | null | undefined)[]) => [
  ...new Set(values.filter((v): v is string => Boolean(v))),
];
const groupBy = <T>(rows: T[], key: (row: T) => string) => Map.groupBy(rows, key);
const get = <T>(map: Map<string, T>, id: string): T => {
  const value = map.get(id);
  if (value === undefined) throw new Error(`缺少引用的记录：${id}`);
  return value;
};

export const toMember = (m: Row<"member">): MemberRef => ({
  id: m.id,
  handle: m.handle,
  name: m.name,
  kind: m.kind,
});

export const toMemberProfile = (m: Row<"member">): Member => ({
  ...toMember(m),
  scope: m.scope,
  disabled: m.disabled_at !== null,
});

export async function membersById(db: Db, ids: (string | null)[]): Promise<Map<string, MemberRef>> {
  const wanted = unique(ids);
  if (!wanted.length) return new Map();
  const rows = await db.selectFrom("member").selectAll().where("id", "in", wanted).execute();
  return new Map(rows.map((m) => [m.id, toMember(m)]));
}

export async function sessionsById(
  db: Db,
  ids: (string | null)[],
): Promise<Map<string, SessionRef>> {
  const wanted = unique(ids);
  if (!wanted.length) return new Map();
  const rows = await db.selectFrom("session").selectAll().where("id", "in", wanted).execute();
  const members = await membersById(
    db,
    rows.map((s) => s.member_id),
  );
  return new Map(
    rows.map((s) => [
      s.id,
      { id: s.id, key: s.key, name: s.name, member: get(members, s.member_id) },
    ]),
  );
}

const toClaim = (c: Row<"claim">, sessions: Map<string, SessionRef>): Claim => ({
  id: c.id,
  issueId: c.issue_id,
  session: get(sessions, c.session_id),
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

export async function loadLabels(db: Db, ids?: string[]): Promise<LabelRef[]> {
  if (ids && !ids.length) return [];
  const rows = await db
    .selectFrom("label")
    .leftJoin("label_group", "label_group.id", "label.group_id")
    .select(["label.id", "label.name", "label.color", "label.disabled", "label.group_id"])
    .select(["label_group.name as group_name", "label_group.exclusive"])
    .$if(ids !== undefined, (q) => q.where("label.id", "in", ids ?? []))
    .orderBy("label_group.name")
    .orderBy("label.name")
    .execute();
  return rows.map((l) => ({
    id: l.id,
    name: l.name,
    color: l.color,
    disabled: l.disabled === 1,
    group: l.group_id
      ? { id: l.group_id, name: l.group_name ?? "", exclusive: l.exclusive === 1 }
      : null,
  }));
}

/** 标签词表，含说明。 */
export async function loadVocabulary(db: Db, id?: string): Promise<Label[]> {
  const rows = await db
    .selectFrom("label")
    .select(["id", "description"])
    .$if(id !== undefined, (q) => q.where("id", "=", id ?? ""))
    .execute();
  const descriptions = new Map(rows.map((l) => [l.id, l.description]));
  const labels = await loadLabels(db, [...descriptions.keys()]);
  return labels.map((l) => ({ ...l, description: get(descriptions, l.id) }));
}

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
        ? ["phase", "archived", "dependencies"].some((field) => field in p.changes)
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
    .select("issue_fact.open_blocking_questions")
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
    .innerJoin("status", "status.id", "issue.status_id")
    .select((eb) => ["issue.parent_id", "status.phase", eb.fn.countAll<number>().as("count")])
    .where("issue.parent_id", "in", ids)
    .where("issue.archived_at", "is", null)
    .where("status.phase", "!=", "canceled")
    .groupBy(["issue.parent_id", "status.phase"])
    .execute();
  const labelRows = await db
    .selectFrom("issue_label")
    .selectAll()
    .where("issue_id", "in", ids)
    .execute();
  const labels = await loadLabels(db, unique(labelRows.map((l) => l.label_id)));
  const claims = await db
    .selectFrom("claim")
    .innerJoin("session", "session.id", "claim.session_id")
    .selectAll("claim")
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
      labels: labels.filter((l) => labelIds.has(l.id)),
      creator: get(members, i.creator_id),
      assignee: i.assignee_id ? get(members, i.assignee_id) : null,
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
      awaitingAnswerFrom: questions.flatMap((q) =>
        q.issue_id === i.id && q.addressee_id ? [get(members, q.addressee_id)] : [],
      ),
      claim: claim ? toClaim(claim, sessions) : null,
      endedAt: i.ended_at,
      archivedAt: i.archived_at,
      version: i.version,
      createdAt: i.created_at,
      updatedAt: i.updated_at,
    });
  }
  return ids.map((id) => get(byId, id));
}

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
        ...get(refs, upstream_id),
        reason,
        assignee: assignee_id ? get(members, assignee_id) : null,
        session: session_id ? get(sessions, session_id) : null,
      },
    ]);
  }
  return blockers;
}

export async function loadIssue(db: Db, id: string, now: Date): Promise<Issue> {
  const [issue] = await loadIssues(db, [id], now);
  if (!issue) throw new Error(`Issue 不存在：${id}`);
  return issue;
}

export async function loadIssueRefs(db: Db, ids: (string | null)[]): Promise<IssueRef[]> {
  const wanted = unique(ids);
  if (!wanted.length) return [];
  const rows = await db
    .selectFrom("issue")
    .innerJoin("status", "status.id", "issue.status_id")
    .innerJoin("project", "project.id", "issue.project_id")
    .select(["issue.id", "issue.number", "issue.title", "project.key", "status.phase"])
    .where("issue.id", "in", wanted)
    .orderBy("project.key")
    .orderBy("issue.number")
    .execute();
  return rows.map((i) => ({
    id: i.id,
    identifier: `${i.key}-${i.number}`,
    title: i.title,
    phase: i.phase,
  }));
}

/** 从直接父项向上走到顶层，返回时最上层在前。 */
async function loadAncestors(db: Db, parentId: string | null): Promise<IssueRef[]> {
  const path: IssueRef[] = [];
  for (let id = parentId; id; ) {
    path.unshift(...(await loadIssueRefs(db, [id])));
    const row = await db
      .selectFrom("issue")
      .select("parent_id")
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
    id = row.parent_id;
  }
  return path;
}

async function loadFollowers(db: Db, issueId: string): Promise<MemberRef[]> {
  const rows = await db
    .selectFrom("follow")
    .innerJoin("member", "member.id", "follow.member_id")
    .selectAll("member")
    .where("follow.issue_id", "=", issueId)
    .where("follow.following", "=", 1)
    .orderBy("member.handle")
    .execute();
  return rows.map(toMember);
}

export async function loadConditions(db: Db, issueId: string): Promise<DependencyCondition[]> {
  const rows = await db
    .selectFrom("dependency_fact")
    .selectAll()
    .where("issue_id", "=", issueId)
    .orderBy("position")
    .execute();
  const refs = await loadIssueRefs(
    db,
    rows.map((d) => d.upstream_id),
  );
  const upstreams = new Map(refs.map((r) => [r.id, r]));
  const parse = (value: string | null): ResultValue | null =>
    value === null ? null : JSON.parse(value);
  return rows.map((d) => ({
    upstream: get(upstreams, d.upstream_id),
    field: d.field || null,
    equals: parse(d.expected),
    actual: parse(d.actual),
    satisfied: d.reason === null,
    reason: d.reason,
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

export async function loadQuestions(
  db: Db,
  by: { issueId: string } | { questionId: string },
): Promise<Question[]> {
  const rows = await db
    .selectFrom("question")
    .selectAll()
    .where((eb) =>
      "issueId" in by ? eb("issue_id", "=", by.issueId) : eb("id", "=", by.questionId),
    )
    .orderBy("seq")
    .execute();
  if (!rows.length) return [];
  const answers = await db
    .selectFrom("question_answer")
    .selectAll()
    .where(
      "question_id",
      "in",
      rows.map((q) => q.id),
    )
    .orderBy("version")
    .execute();
  const members = await membersById(db, [
    ...rows.map((q) => q.addressee_id),
    ...answers.map((a) => a.member_id),
  ]);
  const sessions = await sessionsById(
    db,
    rows.map((q) => q.session_id),
  );
  const byQuestion = groupBy(answers, (a) => a.question_id);
  return rows.map((q) => ({
    id: q.id,
    issueId: q.issue_id,
    body: q.body,
    options: JSON.parse(q.options),
    recommended: q.recommended,
    blocking: q.blocking === 1,
    addressee: q.addressee_id ? get(members, q.addressee_id) : null,
    askedBy: get(sessions, q.session_id),
    state: q.state,
    answers: (byQuestion.get(q.id) ?? []).map((a) => ({
      version: a.version,
      option: a.option,
      text: a.text,
      by: get(members, a.member_id),
      at: a.created_at,
    })),
    createdAt: q.created_at,
  }));
}

export async function loadDeliveries(
  db: Db,
  by: { issueId: string } | { deliveryId: string },
): Promise<Delivery[]> {
  const rows = await db
    .selectFrom("delivery")
    .selectAll()
    .where((eb) =>
      "issueId" in by ? eb("issue_id", "=", by.issueId) : eb("id", "=", by.deliveryId),
    )
    .orderBy("number")
    .execute();
  if (!rows.length) return [];
  const ids = rows.map((d) => d.id);
  const fields = groupBy(
    await db.selectFrom("result_field").selectAll().where("delivery_id", "in", ids).execute(),
    (f) => f.delivery_id,
  );
  const reviews = await db
    .selectFrom("review")
    .selectAll()
    .where("delivery_id", "in", ids)
    .execute();
  const sessions = await sessionsById(db, [
    ...rows.map((d) => d.session_id),
    ...reviews.map((r) => r.session_id),
  ]);
  const issueIds = unique(rows.map((d) => d.issue_id));
  const lastAnswer = await db
    .selectFrom("event")
    .select((eb) => ["issue_id", eb.fn.max("seq").as("seq")])
    .where("issue_id", "in", issueIds)
    .where("type", "=", "question.answered")
    .groupBy("issue_id")
    .execute();
  return rows.map((d) => {
    const review = reviews.find((r) => r.delivery_id === d.id);
    const answeredAt = Number(lastAnswer.find((a) => a.issue_id === d.issue_id)?.seq ?? 0);
    return {
      id: d.id,
      issueId: d.issue_id,
      number: d.number,
      by: get(sessions, d.session_id),
      note: d.note,
      evidence: JSON.parse(d.evidence),
      result: Object.fromEntries(
        (fields.get(d.id) ?? []).map((f) => [f.name, JSON.parse(f.value)]),
      ),
      state: d.state,
      review: review
        ? {
            verdict: review.verdict,
            by: review.session_id ? get(sessions, review.session_id) : null,
            exempt: review.exempt === 1,
            note: review.note,
            at: review.created_at,
          }
        : null,
      answersChangedSince: answeredAt > d.seq,
      createdAt: d.created_at,
    };
  });
}

/** 任务评论与讨论回复共有的部分。 */
export function commentState(
  c: Row<"comment"> | Row<"discussion_comment">,
  sessions: Map<string, SessionRef>,
  reactions: Map<string, Reaction[]>,
): CommentState {
  return {
    reactions: reactions.get(c.id) ?? [],
    resolved:
      c.resolved_at && c.resolved_by
        ? { by: get(sessions, c.resolved_by), at: c.resolved_at, replyId: c.resolution_id }
        : null,
    deleted: c.deleted_at !== null,
  };
}

export async function loadComments(
  db: Db,
  by: { issueId: string; humanOnly?: boolean; after?: number } | { commentIds: string[] },
): Promise<Comment[]> {
  if ("commentIds" in by && !by.commentIds.length) return [];
  let query = db.selectFrom("comment").selectAll("comment").orderBy("comment.seq");
  if ("commentIds" in by) query = query.where("comment.id", "in", by.commentIds);
  else {
    query = query
      .where("comment.issue_id", "=", by.issueId)
      .where("comment.seq", ">", by.after ?? -1);
  }
  const rows = await query.execute();
  const sessions = await sessionsById(
    db,
    rows.flatMap((c) => [c.session_id, c.resolved_by]),
  );
  const reactions = await loadReactions(
    db,
    rows.map((c) => c.id),
  );
  const comments = rows.map((c) => ({
    ...commentState(c, sessions, reactions),
    id: c.id,
    issueId: c.issue_id,
    parentId: c.parent_id,
    by: get(sessions, c.session_id),
    body: c.body,
    seq: c.seq,
    createdAt: c.created_at,
    editedAt: c.edited_at,
  }));
  return "humanOnly" in by && by.humanOnly
    ? comments.filter((c) => c.by.member.kind === "human" && !c.deleted)
    : comments;
}

const strictness: Record<ReviewMode, number> = { none: 0, peer: 1, human: 2 };
export const isLooser = (a: ReviewMode, b: ReviewMode) => strictness[a] < strictness[b];

/** Agent 设置的覆盖值只能更严格，即使项目默认值后来收紧也不会低于它。 */
export function effectiveReviewMode(issue: {
  review_mode: ReviewMode | null;
  review_mode_by_human: number;
  default_review_mode: ReviewMode;
}): ReviewMode {
  const { review_mode: override, default_review_mode: fallback } = issue;
  if (!override) return fallback;
  return !issue.review_mode_by_human && isLooser(override, fallback) ? fallback : override;
}

export async function loadIssueDetail(db: Db, id: string, now: Date): Promise<IssueDetail> {
  const row: IssueRow = await findIssue(db, id);
  const issue = await loadIssue(db, id, now);
  const conditions = await loadConditions(db, id);
  const fact = await db
    .selectFrom("issue_fact")
    .select("dependencies_satisfied")
    .where("issue_id", "=", id)
    .executeTakeFirstOrThrow();
  const children = await db.selectFrom("issue").select("id").where("parent_id", "=", id).execute();
  const dependents = await db
    .selectFrom("dependency")
    .select(["issue_id", "field", "expected"])
    .where("upstream_id", "=", id)
    .orderBy("position")
    .execute();
  const relations = await db
    .selectFrom("issue_relation")
    .selectAll()
    .where((eb) => eb.or([eb("issue_id", "=", id), eb("related_id", "=", id)]))
    .execute();
  const progress = await db
    .selectFrom("progress")
    .selectAll()
    .where("issue_id", "=", id)
    .orderBy("seq", "desc")
    .limit(1)
    .executeTakeFirst();
  const claims = await db
    .selectFrom("claim")
    .selectAll()
    .where("issue_id", "=", id)
    .where("ended_at", "is not", null)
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
    .execute();

  return {
    ...issue,
    description: row.description,
    acceptance: row.acceptance,
    reviewMode: { override: row.review_mode, effective: effectiveReviewMode(row) },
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
      ? { text: progress.text, by: get(sessions, progress.session_id), at: progress.created_at }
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
    followers: await loadFollowers(db, id),
    pastClaims: claims.map((c) => toClaim(c, sessions)),
  };
}

/** 按所在的里程碑或周期统计完成数，数全部未取消、未归档的任务。 */
export async function countMembers(
  db: Db,
  column: "milestone_id" | "cycle_id",
  ids: string[],
): Promise<Map<string, Completion>> {
  const counts = new Map(ids.map((id) => [id, { done: 0, total: 0 }]));
  if (!ids.length) return counts;
  const rows = await db
    .selectFrom("issue")
    .innerJoin("status", "status.id", "issue.status_id")
    .select((eb) => [`issue.${column} as id`, "status.phase", eb.fn.countAll<number>().as("count")])
    .where(`issue.${column}`, "in", ids)
    .where("issue.archived_at", "is", null)
    .where("status.phase", "!=", "canceled")
    .groupBy([`issue.${column}`, "status.phase"])
    .execute();
  for (const row of rows) {
    const count = get(counts, row.id ?? "");
    count.total += Number(row.count);
    if (row.phase === "done") count.done += Number(row.count);
  }
  return counts;
}

/** 按项目分组，各组按次序。 */
export async function loadMilestones(
  db: Db,
  projectId?: string,
): Promise<Map<string, Milestone[]>> {
  const rows = await db
    .selectFrom("milestone")
    .selectAll()
    .$if(projectId !== undefined, (q) => q.where("project_id", "=", projectId ?? ""))
    .orderBy("position")
    .execute();
  const counts = await countMembers(
    db,
    "milestone_id",
    rows.map((m) => m.id),
  );
  const byProject = new Map<string, Milestone[]>();
  for (const m of rows) {
    const own = byProject.get(m.project_id) ?? [];
    byProject.set(m.project_id, own);
    own.push({
      id: m.id,
      name: m.name,
      description: m.description,
      targetDate: m.target_date,
      completion: get(counts, m.id),
    });
  }
  return byProject;
}

export async function loadProjectBrief(db: Db, id: string): Promise<ProjectBrief> {
  const { links, ...brief } = await db
    .selectFrom("project")
    .select(["key", "name", "goal", "description", "links"])
    .where("id", "=", id)
    .executeTakeFirstOrThrow();
  return { ...brief, links: JSON.parse(links) };
}

export async function loadProjects(db: Db, id?: string): Promise<Project[]> {
  const rows = await db
    .selectFrom("project")
    .selectAll()
    .$if(id !== undefined, (q) => q.where("id", "=", id ?? ""))
    .orderBy("key")
    .execute();
  const statuses = groupBy(
    await db.selectFrom("status").selectAll().orderBy("position").execute(),
    (s) => s.project_id,
  );
  const leads = await membersById(
    db,
    rows.map((p) => p.lead_id),
  );
  // 完成率只数有效叶子：未归档、未取消、没有有效子项。
  const counts = await db
    .selectFrom("issue_fact")
    .innerJoin("issue", "issue.id", "issue_fact.issue_id")
    .select((eb) => ["issue.project_id", "issue_fact.phase", eb.fn.countAll().as("count")])
    .where("issue_fact.leaf", "=", 1)
    .where("issue_fact.archived_at", "is", null)
    .where("issue_fact.phase", "<>", "canceled")
    .groupBy(["issue.project_id", "issue_fact.phase"])
    .execute();
  const teams = new Map((await db.selectFrom("team").selectAll().execute()).map((t) => [t.id, t]));
  const labelled = await db
    .selectFrom("project_label")
    .selectAll()
    .$if(id !== undefined, (q) => q.where("project_id", "=", id ?? ""))
    .execute();
  const labels = await loadLabels(db, unique(labelled.map((l) => l.label_id)));
  const milestones = await loadMilestones(db, id);
  const updates = await db
    .selectFrom("project_update")
    .select((eb) => ["project_id", eb.fn.max("created_at").as("at")])
    .groupBy("project_id")
    .execute();
  return rows.map((p) => {
    const team = p.team_id ? get(teams, p.team_id) : null;
    const mine = counts.filter((c) => c.project_id === p.id);
    const sum = (list: typeof mine) => list.reduce((n, c) => n + Number(c.count), 0);
    return {
      id: p.id,
      key: p.key,
      name: p.name,
      goal: p.goal,
      description: p.description,
      links: JSON.parse(p.links),
      state: p.state,
      priority: p.priority,
      health: p.health,
      startDate: p.start_date,
      targetDate: p.target_date,
      lead: p.lead_id ? get(leads, p.lead_id) : null,
      reviewMode: p.review_mode,
      stallMinutes: p.stall_minutes,
      progress: p.progress,
      statuses: (statuses.get(p.id) ?? []).map((s) => ({
        id: s.id,
        name: s.name,
        phase: s.phase,
      })),
      team: team && { id: team.id, key: team.key, name: team.name },
      labels: labels.filter((l) =>
        labelled.some((row) => row.project_id === p.id && row.label_id === l.id),
      ),
      milestones: milestones.get(p.id) ?? [],
      completion: { done: sum(mine.filter((c) => c.phase === "done")), total: sum(mine) },
      lastUpdateAt: updates.find((u) => u.project_id === p.id)?.at ?? null,
      version: p.version,
      createdAt: p.created_at,
      updatedAt: p.updated_at,
      endedAt: p.ended_at,
    };
  });
}

/** after 之后、来自其他会话的人的评论、答复，以及对描述和验收项的修改。 */
export async function loadUnseen(
  db: Db,
  issueId: string,
  after: number,
  readerSessionId: string,
): Promise<UnseenInput[]> {
  const events = await db
    .selectFrom("event")
    .innerJoin("session", "session.id", "event.session_id")
    .innerJoin("member", "member.id", "session.member_id")
    .select(["event.seq", "event.type", "event.payload", "event.created_at", "event.session_id"])
    .select("member.kind")
    .where("event.issue_id", "=", issueId)
    .where("event.seq", ">", after)
    .where("event.session_id", "<>", readerSessionId)
    .where("event.type", "in", [
      "comment.created",
      "comment.updated",
      "comment.deleted",
      "question.answered",
      "issue.updated",
    ])
    .orderBy("event.seq")
    .execute();
  const sessions = await sessionsById(
    db,
    events.map((e) => e.session_id),
  );
  const comments = new Map(
    (
      await loadComments(db, {
        commentIds: events
          .filter((e) => e.type === "comment.created" || e.type === "comment.updated")
          .map((e) => JSON.parse(e.payload).commentId),
      })
    ).map((c) => [c.id, c]),
  );
  const unseen: UnseenInput[] = [];
  for (const event of events) {
    const base = {
      seq: event.seq,
      by: get(sessions, event.session_id ?? ""),
      at: event.created_at,
    };
    const payload = JSON.parse(event.payload);
    if (event.type === "comment.created" || event.type === "comment.updated") {
      if (event.kind !== "human") continue;
      const { commentId } = payload as EventPayloads["comment.created"];
      const comment = comments.get(commentId);
      if (!comment || comment.deleted) continue;
      unseen.push({ ...base, type: "comment", content: { commentId, body: comment.body } });
    } else if (event.type === "comment.deleted") {
      // 读过之后才删除的等于撤回要求；没读过的不必再提。
      const { commentId, commentSeq } = payload as EventPayloads["comment.deleted"];
      if (event.kind !== "human" || commentSeq > after) continue;
      unseen.push({ ...base, type: "comment", content: { commentId, deleted: true } });
    } else if (event.type === "question.answered") {
      const { questionId, version, option, text } = payload as EventPayloads["question.answered"];
      unseen.push({ ...base, type: "answer", content: { questionId, version, option, text } });
    } else {
      const { changes } = payload as EventPayloads["issue.updated"];
      const edited = ["description", "acceptance"].filter((field) => field in changes);
      if (!edited.length) continue;
      const content = Object.fromEntries(edited.map((field) => [field, changes[field]?.[1]]));
      unseen.push({ ...base, type: "edit", content });
    }
  }
  return unseen;
}

/**
 * 响应可交给调用者确认的位置。本会话领取的任务有人的新输入、而响应没有带出时，停在它之前，
 * 否则把 position 填进 readUpTo 会把没看过的内容记为已读。shown 是响应已完整带出的任务或提问。
 */
export async function readablePosition(
  db: Db,
  reader: { memberId: string; sessionKey: string },
  latest: number,
  shown: { issueId?: string | undefined; questionId?: string | undefined } = {},
): Promise<number> {
  const claims = await db
    .selectFrom("claim")
    .innerJoin("session", "session.id", "claim.session_id")
    .selectAll("claim")
    .where("claim.ended_at", "is", null)
    .where("session.member_id", "=", reader.memberId)
    .where("session.key", "=", reader.sessionKey)
    .execute();
  let position = latest;
  for (const claim of claims) {
    if (claim.issue_id === shown.issueId) continue;
    const unseen = await loadUnseen(db, claim.issue_id, claim.read_up_to, claim.session_id);
    const first = unseen.find(
      (u) => u.type !== "answer" || u.content.questionId !== shown.questionId,
    );
    if (first) position = Math.min(position, first.seq - 1);
  }
  return position;
}

export async function loadNotices(db: Db, claim: Row<"claim">): Promise<Notices> {
  return {
    unseen: await loadUnseen(db, claim.issue_id, claim.read_up_to, claim.session_id),
    unmetDependencies: await loadUnmet(db, claim.issue_id),
  };
}

export async function loadHistory(
  db: Db,
  issueId: string,
  after: number,
  limit: number,
): Promise<HistoryEntry[]> {
  const rows = await db
    .selectFrom("event")
    .selectAll()
    .where("issue_id", "=", issueId)
    .where("seq", ">", after)
    .orderBy("seq")
    .limit(limit)
    .execute();
  return toHistory(db, rows);
}

/** 调用方按查询条件说明读到的是操作事件还是视图事件。 */
export async function toHistory<E extends HistoryEntry | ViewChange = HistoryEntry>(
  db: Db,
  rows: Row<"event">[],
): Promise<E[]> {
  const sessions = await sessionsById(
    db,
    rows.map((e) => e.session_id),
  );
  const issues = await loadIssueRefs(db, [...new Set(rows.flatMap((e) => e.issue_id ?? []))]);
  const identifiers = new Map(issues.map((issue) => [issue.id, issue.identifier]));
  const entries = rows.map((e) => ({
    seq: e.seq,
    id: e.id,
    commitId: e.commit_id,
    type: e.type,
    projectId: e.project_id,
    issueId: e.issue_id,
    identifier: identifiers.get(e.issue_id ?? "") ?? null,
    by: e.session_id ? get(sessions, e.session_id) : null,
    causeId: e.cause_id,
    payload: JSON.parse(e.payload),
    at: e.created_at,
  }));
  return entries as unknown as E[];
}
