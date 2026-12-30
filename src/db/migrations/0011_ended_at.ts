import type { Kysely } from "kysely";
import type { Database } from "../schema.ts";

/** Issue 的结束时间。已有数据取最近一次进入已完成或已取消的事件。 */
export async function up(db: Kysely<Database>): Promise<void> {
  await db.schema.alterTable("issue").addColumn("ended_at", "text").execute();
  const ended = await db
    .selectFrom("issue")
    .innerJoin("status", "status.id", "issue.status_id")
    .select(["issue.id", "issue.updated_at"])
    .where("status.phase", "in", ["done", "canceled"])
    .execute();
  for (const { id, updated_at } of ended) {
    const events = await db
      .selectFrom("event")
      .select(["payload", "created_at"])
      .where("issue_id", "=", id)
      .orderBy("seq", "desc")
      .execute();
    const last = events.find((event) => JSON.parse(event.payload).changes?.phase);
    await db
      .updateTable("issue")
      .set({ ended_at: last?.created_at ?? updated_at })
      .where("id", "=", id)
      .execute();
  }
}
