import { randomUUID } from "node:crypto";
import {
  type Actor,
  type Issue,
  PlanearError,
  type QueryArgs,
  type QueryOutput,
} from "../contract/index.ts";
import type { Db } from "../db/open.ts";
import type { Database } from "../db/schema.ts";
import { headPosition, historyRows, toHistoryEntry } from "./rows.ts";

type EventRow = Database["event"];
type ViewEventType = Database["view_event"]["type"];

/** 订阅所需的视图事实。 */
export interface WatchedView {
  id: string;
  /** 只在范围、筛选或归档条件变化时增加。 */
  queryVersion: number;
  /** 筛选含「我」，各人成员不同。 */
  personal: boolean;
  /** 筛选含「停滞」，随时间变化。 */
  timeDependent: boolean;
}

export interface ViewSource {
  /** 校验可见性，不可见或已删除时抛出 not_found。 */
  find(db: Db, memberId: string, view: string): Promise<WatchedView>;
  /** 供写事务使用，不校验可见性。已删除返回 undefined。 */
  load(db: Db, viewId: string): Promise<WatchedView | undefined>;
  /** 命中视图的 Issue ID。给出 issueIds 时只判断这些。条件失效时抛出 PlanearError。 */
  match(db: Db, view: WatchedView, memberId: string, issueIds?: string[]): Promise<string[]>;
  issues(db: Db, issueIds: string[]): Promise<Issue[]>;
}

interface Watch {
  view_id: string;
  viewer_id: string;
}

/** 在写事务提交前调用，把本次提交造成的视图进出追加到同一事务。 */
export function viewProjector(source: ViewSource) {
  return async (tx: Db, commit: { commitId: string; events: EventRow[] }): Promise<void> => {
    const touched = new Set(commit.events.flatMap((e) => e.issue_id ?? []));
    if (touched.size === 0) return;
    const watches = await tx.selectFrom("view_watch").selectAll().execute();
    if (watches.length === 0) return;

    const affected = await affectedIssues(tx, touched, commit.events);
    let seq = await headPosition(tx);
    for (const watch of watches) {
      const view = await source.load(tx, watch.view_id);
      if (!view) {
        await dropWatch(tx, watch);
        continue;
      }
      // 条件已变的名单由下一次读取重建。
      if (view.queryVersion !== watch.query_version) continue;

      let matched: Set<string>;
      try {
        matched = new Set(await source.match(tx, view, watch.viewer_id, affected));
      } catch (error) {
        // 失效的视图不能挡住业务写入。订阅者下次读取时得到具体原因。
        if (!(error instanceof PlanearError)) throw error;
        await dropWatch(tx, watch);
        continue;
      }
      const before = new Set(await members(tx, watch, affected));
      for (const issueId of affected) {
        const type = transition(before.has(issueId), matched.has(issueId), touched.has(issueId));
        if (!type) continue;
        seq += 1;
        await record(tx, { watch, view, type, issueId, seq, commit });
      }
    }
  };
}

/** 每条 Issue 在同一视图中最多一种变化。 */
export function transition(
  before: boolean,
  after: boolean,
  touched: boolean,
): ViewEventType | undefined {
  if (before !== after) return after ? "view.entered" : "view.left";
  return after && touched ? "view.changed" : undefined;
}

/** 涉及的 Issue、它们的新旧父项（叶子身份会变）和下游（依赖会变）。 */
async function affectedIssues(tx: Db, touched: Set<string>, events: EventRow[]): Promise<string[]> {
  const ids = [...touched];
  const parents = await tx
    .selectFrom("issue")
    .select("parent_id as id")
    .where("id", "in", ids)
    .where("parent_id", "is not", null)
    .execute();
  const dependents = await tx
    .selectFrom("dependency")
    .select("issue_id as id")
    .where("upstream_id", "in", ids)
    .execute();
  const formerParents = events.flatMap((event) => {
    const before = JSON.parse(event.payload).changes?.parent?.[0];
    return typeof before === "string" ? [before] : [];
  });
  const all = new Set([...ids, ...formerParents]);
  for (const { id } of [...parents, ...dependents]) if (id !== null) all.add(id);
  return [...all].sort();
}

async function record(
  tx: Db,
  change: {
    watch: Watch;
    view: WatchedView;
    type: ViewEventType;
    issueId: string;
    seq: number;
    commit: { commitId: string; events: EventRow[] };
  },
): Promise<void> {
  const { watch, view, type, issueId, seq, commit } = change;
  const cause = causeOf(commit.events, issueId);
  const issue = await tx
    .selectFrom("issue as i")
    .innerJoin("project as p", "p.id", "i.project_id")
    .select(["i.project_id", "i.number", "i.version", "p.key"])
    .where("i.id", "=", issueId)
    .executeTakeFirstOrThrow();
  await tx
    .insertInto("event")
    .values({
      seq,
      id: randomUUID(),
      commit_id: commit.commitId,
      type,
      project_id: issue.project_id,
      issue_id: null,
      session_id: null,
      cause_id: cause.id,
      payload: JSON.stringify({
        viewId: view.id,
        queryVersion: view.queryVersion,
        issueId,
        identifier: `${issue.key}-${issue.number}`,
        issueVersion: issue.version,
      }),
      created_at: cause.created_at,
    })
    .execute();
  await tx
    .insertInto("view_event")
    .values({ seq, ...key(watch), issue_id: issueId, type })
    .execute();
  if (type === "view.entered") {
    await tx
      .insertInto("view_watch_issue")
      .values({ ...key(watch), issue_id: issueId })
      .execute();
  } else if (type === "view.left") {
    await tx
      .deleteFrom("view_watch_issue")
      .where("view_id", "=", watch.view_id)
      .where("viewer_id", "=", watch.viewer_id)
      .where("issue_id", "=", issueId)
      .execute();
  }
}

/** 起因取 Issue 自身的操作；因上游而变时取上游的操作。 */
function causeOf(events: EventRow[], issueId: string): EventRow {
  const own = events.filter((e) => e.issue_id === issueId);
  const direct = own.find((e) => e.type !== "issue.dependencies_changed");
  const upstream = events.find((e) => own.some((o) => o.cause_id === e.id));
  const cause = direct ?? upstream ?? own[0] ?? events[0];
  if (!cause) throw new Error("提交中没有事件");
  return cause;
}

/** 当前成员与游标。首次读取或条件变化后重建名单。 */
export async function viewSnapshot(
  db: Db,
  source: ViewSource,
  actor: Actor,
  input: QueryArgs<"view.snapshot">,
): Promise<{ data: QueryOutput<"view.snapshot">; position: number }> {
  return db.transaction().execute(async (tx) => {
    const { watch, version } = await ensureWatch(tx, source, actor, input.view);
    const position = await headPosition(tx);
    let cursor = formatCursor(version, position);
    let after = "";
    if (input.page !== undefined) {
      const [start = "", lastId = ""] = input.page.split("~");
      const parsed = parseCursor(start);
      if (!parsed || parsed.seq > position) {
        throw new PlanearError("invalid_input", "页码无效", { page: input.page });
      }
      if (parsed.version !== version || parsed.seq < watch.since_seq) {
        throw new PlanearError("version_conflict", "视图条件已变，请从头读取快照", {
          view: watch.view_id,
        });
      }
      cursor = start;
      after = lastId;
    }
    const rows = await tx
      .selectFrom("view_watch_issue")
      .select("issue_id")
      .where("view_id", "=", watch.view_id)
      .where("viewer_id", "=", watch.viewer_id)
      .where("issue_id", ">", after)
      .orderBy("issue_id")
      .limit(input.limit + 1)
      .execute();
    const ids = rows.slice(0, input.limit).map((row) => row.issue_id);
    const nextPage = rows.length > input.limit ? `${cursor}~${ids.at(-1)}` : null;
    return { data: { items: await source.issues(tx, ids), cursor, nextPage }, position };
  });
}

/** 游标之后的进出。不给游标时从现在开始。 */
export async function viewChanges(
  db: Db,
  source: ViewSource,
  actor: Actor,
  input: QueryArgs<"view.changes">,
): Promise<{ data: QueryOutput<"view.changes">; position: number }> {
  return db.transaction().execute(async (tx) => {
    const { watch, version } = await ensureWatch(tx, source, actor, input.view);
    const position = await headPosition(tx);
    const now = formatCursor(version, position);
    if (input.cursor === undefined) {
      return { data: { events: [], cursor: now, hasMore: false, resync: false }, position };
    }
    const from = parseCursor(input.cursor);
    if (!from) throw new PlanearError("invalid_input", "游标无效", { cursor: input.cursor });
    if (from.version !== version || from.seq < watch.since_seq || from.seq > position) {
      return { data: { events: [], cursor: now, hasMore: false, resync: true }, position };
    }
    const rows = await historyRows(tx)
      .innerJoin("view_event as v", "v.seq", "e.seq")
      .select("v.issue_id as subject_id")
      .where("v.view_id", "=", watch.view_id)
      .where("v.viewer_id", "=", watch.viewer_id)
      .where("v.seq", ">", from.seq)
      .where(
        "v.type",
        "in",
        input.types.map((type) => `view.${type}` as const),
      )
      .orderBy("v.seq")
      .limit(input.limit + 1)
      .execute();
    const events = rows
      .slice(0, input.limit)
      .map((row) => ({ ...toHistoryEntry(row), issueId: row.subject_id }));
    const hasMore = rows.length > input.limit;
    const last = events.at(-1);
    const cursor = hasMore && last ? formatCursor(version, last.seq) : now;
    return { data: { events, cursor, hasMore, resync: false }, position };
  });
}

/** 保证名单存在且与当前条件一致。 */
async function ensureWatch(tx: Db, source: ViewSource, actor: Actor, ref: string) {
  const view = await source.find(tx, actor.memberId, ref);
  if (view.timeDependent) {
    throw new PlanearError("invalid_input", "含「停滞」条件的视图不能订阅", { view: view.id });
  }
  const watch = { view_id: view.id, viewer_id: view.personal ? actor.memberId : "" };
  const existing = await tx
    .selectFrom("view_watch")
    .selectAll()
    .where("view_id", "=", watch.view_id)
    .where("viewer_id", "=", watch.viewer_id)
    .executeTakeFirst();
  if (existing?.query_version === view.queryVersion) {
    return { watch: existing, version: view.queryVersion };
  }

  await dropWatch(tx, watch);
  const created = {
    ...watch,
    query_version: view.queryVersion,
    since_seq: await headPosition(tx),
  };
  await tx.insertInto("view_watch").values(created).execute();
  for (const issue_id of await source.match(tx, view, watch.viewer_id)) {
    await tx
      .insertInto("view_watch_issue")
      .values({ ...watch, issue_id })
      .execute();
  }
  return { watch: created, version: view.queryVersion };
}

async function members(tx: Db, watch: Watch, issueIds: string[]): Promise<string[]> {
  const rows = await tx
    .selectFrom("view_watch_issue")
    .select("issue_id")
    .where("view_id", "=", watch.view_id)
    .where("viewer_id", "=", watch.viewer_id)
    .where("issue_id", "in", issueIds)
    .execute();
  return rows.map((row) => row.issue_id);
}

async function dropWatch(tx: Db, watch: Watch): Promise<void> {
  for (const table of ["view_watch_issue", "view_watch"] as const) {
    await tx
      .deleteFrom(table)
      .where("view_id", "=", watch.view_id)
      .where("viewer_id", "=", watch.viewer_id)
      .execute();
  }
}

function key(watch: Watch): Watch {
  return { view_id: watch.view_id, viewer_id: watch.viewer_id };
}

function formatCursor(version: number, seq: number): string {
  return `${version}.${seq}`;
}

function parseCursor(cursor: string): { version: number; seq: number } | undefined {
  const [, version, seq] = /^(\d+)\.(\d+)$/.exec(cursor) ?? [];
  return version === undefined ? undefined : { version: Number(version), seq: Number(seq) };
}
