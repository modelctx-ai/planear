import type { Expression, SqlBool } from "kysely";
import type { Completion, Filter, QueryOutput } from "../../contract/index.ts";
import type { Db } from "../../db/open.ts";
import { compileFilter, type Viewer } from "../filter/index.ts";
import { countByProject } from "./completion.ts";
import { type Readers, viewer } from "./context.ts";
import { loadBlockers } from "./dependency.ts";
import { loadIssueRefs } from "./issue-ref.ts";
import { loadProjects } from "./project.ts";

type Overview = QueryOutput<"overview">;
type Attention = Exclude<keyof Overview, "projects" | "completion" | "blockers">;

/** 每个数字与它的明细使用同一个条件。 */
const FILTERS: Record<Attention, Filter> = {
  awaitingAnswer: {
    any: [
      { field: "question_addressee", op: "in", values: ["me"] },
      { field: "question_addressee", op: "empty" },
    ],
  },
  // 还有提问没答复时不能通过，先算在等答复里。
  pendingReview: {
    all: [
      { field: "pending_review", op: "is", value: true },
      { field: "open_question", op: "is", value: false },
    ],
  },
  unattended: { field: "unattended", op: "is", value: true },
  stalled: { field: "stalled", op: "is", value: true },
  blocked: { field: "blocked", op: "is", value: true },
};
const ATTENTION = Object.keys(FILTERS) as Attention[];

async function loadOverview(db: Db, viewer: Viewer, since?: string): Promise<Overview> {
  const counts = new Map<Attention, Map<string, number>>();
  for (const name of ATTENTION) {
    counts.set(name, await countByProject(db, await compileFilter(db, FILTERS[name], viewer)));
  }
  const summarize = (count: (name: Attention) => number, scope: (filter: Filter) => Filter) =>
    Object.fromEntries(
      ATTENTION.map((name) => [name, { count: count(name), filter: scope(FILTERS[name]) }]),
    ) as Pick<Overview, Attention>;

  const changes = since === undefined ? null : await changesSince(db, since);
  const open = (await loadProjects(db)).filter((project) => !project.archivedAt);
  const projects = open.map((project) => ({
    project,
    ...summarize(
      (name) => counts.get(name)?.get(project.id) ?? 0,
      (filter) => ({ all: [{ field: "project", op: "in", values: [project.id] }, filter] }),
    ),
    changes: changes && {
      completed: changes.completed.get(project.id)?.size ?? 0,
      added: changes.added.get(project.id)?.size ?? 0,
      canceled: changes.canceled.get(project.id)?.size ?? 0,
    },
  }));
  const total = (count: (completion: Completion) => number) =>
    projects.reduce((sum, { project }) => sum + count(project.completion), 0);
  return {
    completion: { done: total((c) => c.done), total: total((c) => c.total) },
    ...summarize(
      (name) => [...(counts.get(name)?.values() ?? [])].reduce((sum, n) => sum + n, 0),
      (filter) => filter,
    ),
    blockers: await blockersOf(db, await compileFilter(db, FILTERS.blocked, viewer)),
    projects,
  };
}

/** 按上游归并，卡住最多的在前。 */
async function blockersOf(db: Db, blocked: Expression<SqlBool>): Promise<Overview["blockers"]> {
  const byIssue = await loadBlockers(db, db.selectFrom("issue").select("id").where(blocked));
  const byUpstream = new Map<string, Overview["blockers"][number]>();
  for (const issue of await loadIssueRefs(db, [...byIssue.keys()])) {
    for (const { reason: _, ...blocker } of byIssue.get(issue.id) ?? []) {
      const found = byUpstream.get(blocker.id) ?? { ...blocker, blocks: [] };
      byUpstream.set(blocker.id, { ...found, blocks: [...found.blocks, issue] });
    }
  }
  return [...byUpstream.values()].sort((a, b) => b.blocks.length - a.blocks.length);
}

/** since 之后完成、新增和取消，且现在仍是有效叶子（或仍为已取消）的 Issue。 */
async function changesSince(db: Db, since: string) {
  const after = new Date(since).toISOString();
  const rows = await db
    .selectFrom("event")
    .innerJoin("issue", "issue.id", "event.issue_id")
    .innerJoin("issue_fact", "issue_fact.issue_id", "issue.id")
    .select(["event.type", "event.payload", "issue.id", "issue.project_id", "issue_fact.phase"])
    .where("event.created_at", ">", after)
    .where("event.type", "in", ["issue.created", "issue.updated", "delivery.accepted"])
    .where("issue_fact.leaf", "=", 1)
    .where("issue.archived_at", "is", null)
    .execute();
  const changes = {
    completed: new Map<string, Set<string>>(),
    added: new Map<string, Set<string>>(),
    canceled: new Map<string, Set<string>>(),
  };
  const add = (kind: keyof typeof changes, row: (typeof rows)[number]) => {
    const issues = changes[kind].get(row.project_id) ?? new Set();
    changes[kind].set(row.project_id, issues.add(row.id));
  };
  for (const row of rows) {
    if (row.type === "issue.created") add("added", row);
    if (row.type === "delivery.accepted" && row.phase === "done") add("completed", row);
    if (row.type === "issue.updated" && row.phase === "canceled") {
      if (JSON.parse(row.payload).changes.phase?.[1] === "canceled") add("canceled", row);
    }
  }
  return changes;
}

export const overviewReaders: Readers<"overview"> = {
  overview: (context, args) => loadOverview(context.db, viewer(context), args.since),
};
