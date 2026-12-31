import type { Expression, SqlBool } from "kysely";
import type { Completion } from "../../contract/index.ts";
import type { Db } from "../../db/open.ts";
import { required } from "../lookup.ts";

/** 按所在的里程碑或周期统计完成数，不只数叶子。 */
export async function countMembers(
  db: Db,
  column: "milestone_id" | "cycle_id",
  ids: string[],
): Promise<Map<string, Completion>> {
  const counts = new Map(ids.map((id) => [id, { done: 0, total: 0 }]));
  if (!ids.length) return counts;
  const rows = await db
    .selectFrom("issue")
    .innerJoin("issue_fact", "issue_fact.issue_id", "issue.id")
    .select((eb) => [
      `issue.${column} as id`,
      "issue_fact.phase",
      eb.fn.countAll<number>().as("count"),
    ])
    .where(`issue.${column}`, "in", ids)
    .where("issue_fact.counted", "=", 1)
    .groupBy([`issue.${column}`, "issue_fact.phase"])
    .execute();
  for (const row of rows) {
    const count = required(counts, row.id ?? "");
    count.total += Number(row.count);
    if (row.phase === "done") count.done += Number(row.count);
  }
  return counts;
}

/** 有效叶子的完成数。叶子身份按整个项目判断，再与命中结果取交集。 */
export async function countCompletion(db: Db, where: Expression<SqlBool>): Promise<Completion> {
  const rows = await db
    .selectFrom("issue")
    .innerJoin("issue_fact", "issue_fact.issue_id", "issue.id")
    .select((eb) => ["issue_fact.phase", eb.fn.countAll<number>().as("count")])
    .where(where)
    .where("issue_fact.counted", "=", 1)
    .where("issue_fact.leaf", "=", 1)
    .groupBy("issue_fact.phase")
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
