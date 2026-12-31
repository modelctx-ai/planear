import {
  type Actor,
  type QueryArgs,
  type QueryOutput,
  SignalError,
  type ViewChange,
} from "../contract/index.ts";
import { tr } from "../contract/locale.ts";
import {
  changesWithoutEvents,
  compileFilter,
  conditions,
  findView,
  latestSeq,
  loadIssues,
  newId,
  type Row,
  readView,
  type SavedView,
  toHistory,
} from "../core/index.ts";
import { type Db, readOnly } from "../db/open.ts";
import type { Database } from "../db/schema.ts";

type EventRow = Row<"event">;
type ViewEventType = Database["view_event"]["type"];

/** 含「我」的视图各人成员不同。 */
const isPersonal = (view: SavedView): boolean =>
  [...conditions(view.filter)].some(
    ([, condition]) => "values" in condition && (condition.values as string[]).includes("me"),
  );

/** 命中视图的 Issue ID。给出 issueIds 时只判断这些。 */
async function matchView(db: Db, view: SavedView, memberId: string, issueIds?: string[]) {
  const where = await compileFilter(db, view.filter, { memberId, now: new Date() });
  let query = db.selectFrom("issue").select("issue.id").where(where);
  if (issueIds) query = query.where("issue.id", "in", issueIds);
  return (await query.execute()).map((row) => row.id);
}

interface Commit {
  commitId: string;
  events: EventRow[];
}

interface Watch {
  view_id: string;
  viewer_id: string;
}

/** 只是通知，任务本身没有变。 */
const NOTIFICATIONS = new Set(["issue.due", "issue.reminded"]);

/** 在写事务提交前调用，把本次提交造成的视图进出追加到同一事务。 */
export async function projectViews(tx: Db, commit: Commit): Promise<void> {
  const touched = new Set(
    commit.events.flatMap((e) => (NOTIFICATIONS.has(e.type) ? [] : (e.issue_id ?? []))),
  );
  if (!touched.size && !commit.events.some((e) => isScopeEvent(e.type))) return;
  const watches = await tx.selectFrom("view_watch").selectAll().execute();
  if (watches.length === 0) return;

  const affected = await affectedIssues(tx, touched, commit.events);
  if (affected.length === 0) return;
  let seq = await latestSeq(tx);
  for (const watch of watches) {
    const view = await findView(tx, watch.view_id);
    if (!view) {
      await dropWatch(tx, watch);
      continue;
    }
    // 条件已变的名单由下一次读取重建。
    if (view.queryVersion !== watch.query_version) continue;

    let matched: Set<string>;
    try {
      matched = new Set(await matchView(tx, view, watch.viewer_id, affected));
    } catch (error) {
      // 失效的视图不能挡住业务写入。订阅者下次读取时得到具体原因。
      if (!(error instanceof SignalError)) throw error;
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
}

/** 每条 Issue 在同一视图中最多一种变化。 */
function transition(before: boolean, after: boolean, touched: boolean): ViewEventType | undefined {
  if (before !== after) return after ? "view.entered" : "view.left";
  return after && touched ? "view.changed" : undefined;
}

const isScopeEvent = (type: string) =>
  type === "cycle.updated" || type === "project.updated" || type === "settings.updated";

/** 涉及的 Issue、它们的新旧父项（叶子身份会变）和下游（依赖会变）。 */
async function affectedIssues(tx: Db, touched: Set<string>, events: EventRow[]): Promise<string[]> {
  const ids = [...touched];
  // PG 不接受空的 in 列表。
  const own = [...ids, ""];
  const parents = await tx
    .selectFrom("issue")
    .select("parent_id as id")
    .where("id", "in", own)
    .where("parent_id", "is not", null)
    .execute();
  const dependents = await tx
    .selectFrom("dependency")
    .select("issue_id as id")
    .where("upstream_id", "in", own)
    .execute();
  // 任务自身没有事件，但它是否命中视图会随项目的团队、标签或当前周期改变。
  const scoped = [];
  for (const event of events) {
    const payload = JSON.parse(event.payload);
    if (event.type === "cycle.updated") {
      const rows = await tx
        .selectFrom("issue")
        .innerJoin("cycle", "cycle.id", "issue.cycle_id")
        .select("issue.id")
        .where("cycle.team_id", "=", payload.teamId)
        .where("cycle.closed_at", "is", null)
        .execute();
      scoped.push(...rows);
    }
    // 标签换组后，按「某组为空」筛选的结果会变。
    if (event.type === "settings.updated" && payload.object === "label" && payload.changes.group) {
      const rows = await tx
        .selectFrom("issue_label")
        .select("issue_id as id")
        .where("label_id", "=", payload.id)
        .execute();
      scoped.push(...rows);
    }
    if (event.type === "project.updated" && (payload.changes.team || payload.changes.labels)) {
      const rows = await tx
        .selectFrom("issue")
        .select("id")
        .where("project_id", "=", event.project_id)
        .execute();
      scoped.push(...rows);
    }
  }
  const formerParents = events.flatMap((event) => {
    const before = JSON.parse(event.payload).changes?.parent?.[0];
    return typeof before === "string" ? [before] : [];
  });
  const all = new Set([...ids, ...formerParents]);
  for (const { id } of [...parents, ...dependents, ...scoped]) if (id !== null) all.add(id);
  return [...all].sort();
}

async function record(
  tx: Db,
  change: {
    watch: Watch;
    view: SavedView;
    type: ViewEventType;
    issueId: string;
    seq: number;
    commit: Commit;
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
      id: newId("evt"),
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
  actor: Actor,
  input: QueryArgs<"view.snapshot">,
): Promise<{ data: QueryOutput<"view.snapshot">; position: number }> {
  return withWatch(db, actor, input.view, async (tx, watch) => {
    const version = watch.query_version;
    const position = await latestSeq(tx);
    let cursor = formatCursor(version, position);
    let after = "";
    if (input.page !== undefined) {
      const [start = "", lastId = ""] = input.page.split("~");
      const parsed = parseCursor(start);
      if (!parsed || parsed.seq > position) {
        throw new SignalError("invalid_input", tr("页码无效", "Invalid page"));
      }
      if (parsed.version !== version || parsed.seq < watch.since_seq) {
        throw new SignalError(
          "version_conflict",
          tr(
            "视图条件已变，请从头读取快照",
            "The view's conditions changed. Read the snapshot again from the start",
          ),
          {
            version,
            current: null,
          },
        );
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
    return { data: { items: await loadIssues(tx, ids, new Date()), cursor, nextPage }, position };
  });
}

/** 游标之后的进出。不给游标时从现在开始。 */
export async function viewChanges(
  db: Db,
  actor: Actor,
  input: QueryArgs<"view.changes">,
): Promise<{ data: QueryOutput<"view.changes">; position: number }> {
  return withWatch(db, actor, input.view, async (tx, watch) => {
    const version = watch.query_version;
    const position = await latestSeq(tx);
    const now = formatCursor(version, position);
    if (input.cursor === undefined) {
      return { data: { events: [], cursor: now, hasMore: false, resync: false }, position };
    }
    const from = parseCursor(input.cursor);
    if (!from) throw new SignalError("invalid_input", tr("游标无效", "Invalid cursor"));
    if (from.version !== version || from.seq < watch.since_seq || from.seq > position) {
      return { data: { events: [], cursor: now, hasMore: false, resync: true }, position };
    }
    const rows = await tx
      .selectFrom("view_event as v")
      .innerJoin("event as e", "e.seq", "v.seq")
      .selectAll("e")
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
    const page = rows.slice(0, input.limit).map((row) => ({ ...row, issue_id: row.subject_id }));
    const events = await toHistory<ViewChange>(tx, page);
    const hasMore = rows.length > input.limit;
    const last = events.at(-1);
    const cursor = hasMore && last ? formatCursor(version, last.seq) : now;
    return { data: { events, cursor, hasMore, resync: false }, position };
  });
}

/** 名单存在且与当前条件一致时只读，否则在写事务里建立。 */
async function withWatch<T>(
  db: Db,
  actor: Actor,
  ref: string,
  read: (tx: Db, watch: Row<"view_watch">) => Promise<T>,
): Promise<T> {
  const find = async (tx: Db) => {
    const view = await readView(tx, ref, actor.memberId);
    if (changesWithoutEvents(view.filter)) {
      throw new SignalError(
        "invalid_input",
        tr(
          "含「停滞」「关注者」或相对日期条件的视图不能订阅",
          "A view with stalled, follower or relative date conditions cannot be subscribed to",
        ),
      );
    }
    const key = { view_id: view.id, viewer_id: isPersonal(view) ? actor.memberId : "" };
    const watch = await tx
      .selectFrom("view_watch")
      .selectAll()
      .where("view_id", "=", key.view_id)
      .where("viewer_id", "=", key.viewer_id)
      .where("query_version", "=", view.queryVersion)
      .executeTakeFirst();
    return { view, key, watch };
  };

  const existing = await readOnly(db, async (tx) => {
    const { watch } = await find(tx);
    return watch && { result: await read(tx, watch) };
  });
  if (existing) return existing.result;

  return db.transaction().execute(async (tx) => {
    const found = await find(tx);
    return read(tx, found.watch ?? (await createWatch(tx, found.view, found.key)));
  });
}

async function createWatch(tx: Db, view: SavedView, key: Watch) {
  await dropWatch(tx, key);
  const watch = { ...key, query_version: view.queryVersion, since_seq: await latestSeq(tx) };
  await tx.insertInto("view_watch").values(watch).execute();
  for (const issue_id of await matchView(tx, view, key.viewer_id)) {
    await tx
      .insertInto("view_watch_issue")
      .values({ ...key, issue_id })
      .execute();
  }
  return watch;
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
