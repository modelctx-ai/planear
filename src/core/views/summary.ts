import { type Expression, type RawBuilder, type SqlBool, sql } from "kysely";
import type { Completion, Filter, GroupBy, IssueGroup } from "../../contract/index.ts";
import type { Db } from "../../db/open.ts";
import { resolveFilter } from "../filter/index.ts";

const LEAF = sql<SqlBool>`(select f.leaf from issue_fact f where f.issue_id = issue.id) = 1`;
const PHASES = ["backlog", "todo", "in_progress", "in_review", "done", "canceled"];
const PRIORITIES = ["urgent", "high", "normal", "low", "none"];

/** 有效叶子的完成数。叶子身份按整个项目判断，再与命中结果取交集。 */
export async function countCompletion(db: Db, where: Expression<SqlBool>): Promise<Completion> {
  const rows = await db
    .selectFrom("issue")
    .innerJoin("status", "status.id", "issue.status_id")
    .select((eb) => ["status.phase", eb.fn.countAll<number>().as("count")])
    .where(where)
    .where("issue.archived_at", "is", null)
    .where("status.phase", "!=", "canceled")
    .where(LEAF)
    .groupBy("status.phase")
    .execute();
  const total = rows.reduce((sum, row) => sum + Number(row.count), 0);
  return { done: Number(rows.find((row) => row.phase === "done")?.count ?? 0), total };
}

/** 按项目统计命中数。 */
export async function countByProject(
  db: Db,
  where: Expression<SqlBool>,
): Promise<Map<string, number>> {
  const rows = await db
    .selectFrom("issue")
    .select((eb) => ["issue.project_id", eb.fn.countAll<number>().as("count")])
    .where(where)
    .groupBy("issue.project_id")
    .execute();
  return new Map(rows.map((row) => [row.project_id, Number(row.count)]));
}

/** 标签组可写名称，保存与分组前换成 ID。 */
export async function resolveGroupBy(db: Db, groupBy: GroupBy): Promise<GroupBy> {
  if (groupBy.labelGroup === undefined) return groupBy;
  const filter: Filter = { field: "label_group", op: "empty", value: groupBy.labelGroup };
  const resolved = await resolveFilter(db, filter);
  return { ...groupBy, labelGroup: (resolved as typeof filter & { value: string }).value };
}

/** 分组计数。空值组排在最后。 */
export async function groupIssues(
  db: Db,
  where: Expression<SqlBool>,
  groupBy: GroupBy,
): Promise<IssueGroup[]> {
  const { field, labelGroup } = await resolveGroupBy(db, groupBy);
  // position 决定组的次序，其后按名称。
  const sources: Record<
    GroupBy["field"],
    { join: RawBuilder<unknown>; key: string; name: string; position: string }
  > = {
    project: {
      join: sql`join project g on g.id = issue.project_id`,
      key: "g.id",
      name: "g.name",
      position: "g.key",
    },
    phase: {
      join: sql`join status g on g.id = issue.status_id`,
      key: "g.phase",
      name: "g.phase",
      position: "g.phase",
    },
    status: {
      join: sql`join status g on g.id = issue.status_id join project p on p.id = g.project_id`,
      key: "g.id",
      name: "p.key || '/' || g.name",
      position: "g.position",
    },
    assignee: {
      join: sql`left join member g on g.id = issue.assignee_id`,
      key: "g.id",
      name: "g.name",
      position: "g.handle",
    },
    priority: {
      join: sql``,
      key: "issue.priority",
      name: "issue.priority",
      position: "issue.priority",
    },
    team: {
      join: sql`join project p on p.id = issue.project_id left join team g on g.id = p.team_id`,
      key: "g.id",
      name: "g.name",
      position: "g.key",
    },
    milestone: {
      join: sql`left join milestone g on g.id = issue.milestone_id
        left join project p on p.id = g.project_id`,
      key: "g.id",
      name: "p.key || '/' || g.name",
      position: "g.position",
    },
    cycle: {
      join: sql`left join cycle g on g.id = issue.cycle_id left join team t on t.id = g.team_id`,
      key: "g.id",
      name: "t.key || '/' || g.number",
      position: "g.starts_on",
    },
    label_group: {
      join: sql`left join (select il.issue_id, l.id, l.name from issue_label il
        join label l on l.id = il.label_id where l.group_id = ${labelGroup}) g
        on g.issue_id = issue.id`,
      key: "g.id",
      name: "g.name",
      position: "g.name",
    },
  };
  const { join, key, name, position } = sources[field];
  const { rows } = await sql<{ key: string | null; name: string | null; count: number }>`
    select ${sql.raw(key)} as key, ${sql.raw(name)} as name, count(*) as count
    from issue ${join} where ${where}
    group by ${sql.raw(key)}, ${sql.raw(name)}, ${sql.raw(position)}
    order by case when ${sql.raw(key)} is null then 1 else 0 end,
      ${sql.raw(position)}, ${sql.raw(name)}`.execute(db);

  const groups = rows.map((row) => ({
    key: row.key,
    name: row.name ?? "",
    count: Number(row.count),
  }));
  const order = field === "phase" ? PHASES : field === "priority" ? PRIORITIES : undefined;
  if (order) groups.sort((a, b) => order.indexOf(a.key ?? "") - order.indexOf(b.key ?? ""));
  return groups;
}
