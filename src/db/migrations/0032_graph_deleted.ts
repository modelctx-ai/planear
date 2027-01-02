import { type Kysely, sql } from "kysely";

/** 已删除的节点很少，单独成索引后，排除它们的关系不必逐条核对两端。 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`create index graph_node_deleted on graph_node (id) where deleted_at is not null`.execute(
    db,
  );
}
