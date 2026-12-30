import type { QueryArgs, QueryOutput, ReadResult } from "../contract/index.ts";
import { PlanearError } from "../contract/index.ts";
import type { Db } from "../db/open.ts";
import { headPosition, historyRows, toHistoryEntry } from "./rows.ts";

/** 操作事件的增量读取。视图事件因查看者而异，只能经 view.changes 读取。 */
export async function listEvents(
  db: Db,
  input: QueryArgs<"event.list">,
): Promise<ReadResult<QueryOutput<"event.list">>> {
  const issueId = input.issue === undefined ? undefined : await issueIdOf(db, input.issue);
  const projectId = input.project === undefined ? undefined : await projectIdOf(db, input.project);
  // 先定下终点，读取期间提交的事件留给下一次。
  const head = await headPosition(db);
  if (input.after === undefined) {
    return { data: { events: [], position: head, hasMore: false }, position: head };
  }
  if (input.after > head) {
    throw new PlanearError("invalid_input", "位置晚于最新事件", { position: head });
  }

  let query = historyRows(db)
    .where("e.seq", ">", input.after)
    .where("e.seq", "<=", head)
    .where("e.type", "not like", "view.%");
  if (issueId !== undefined) query = query.where("e.issue_id", "=", issueId);
  if (projectId !== undefined) query = query.where("e.project_id", "=", projectId);
  if (input.types) query = query.where("e.type", "in", input.types);
  const rows = await query
    .orderBy("e.seq")
    .limit(input.limit + 1)
    .execute();

  const events = rows.slice(0, input.limit).map(toHistoryEntry);
  const hasMore = rows.length > input.limit;
  const next = hasMore ? (events.at(-1)?.seq ?? head) : head;
  return { data: { events, position: next, hasMore }, position: head };
}

async function issueIdOf(db: Db, key: string): Promise<string> {
  const [, prefix, number] = /^([A-Z][A-Z0-9]*)-(\d+)$/.exec(key) ?? [];
  const row = await db
    .selectFrom("issue as i")
    .innerJoin("project as p", "p.id", "i.project_id")
    .select("i.id")
    .where((eb) =>
      prefix === undefined
        ? eb("i.id", "=", key)
        : eb.and([eb("p.key", "=", prefix), eb("i.number", "=", Number(number))]),
    )
    .executeTakeFirst();
  if (!row) throw new PlanearError("not_found", `Issue 不存在：${key}`, { issue: key });
  return row.id;
}

async function projectIdOf(db: Db, key: string): Promise<string> {
  const row = await db
    .selectFrom("project")
    .select("id")
    .where((eb) => eb.or([eb("id", "=", key), eb("key", "=", key)]))
    .executeTakeFirst();
  if (!row) throw new PlanearError("not_found", `项目不存在：${key}`, { project: key });
  return row.id;
}
