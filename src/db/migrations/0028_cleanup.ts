import { type Kysely, sql } from "kysely";

const statements = [
  `alter table workspace add column cleanup_since text`,
  `alter table project add column deleted_at text`,

  // 清除时按这些列找引用，没有索引时删每一行都要扫描整张表。
  `create index event_cause on event (cause_id)`,
  `create index event_project on event (project_id, created_at)`,
  `create index inbox_item_event on inbox_item (event_id)`,
  `create index view_event_issue on view_event (issue_id)`,
  `create index comment_parent on comment (parent_id)`,
  `create index comment_resolution on comment (resolution_id)`,
  `create index discussion_comment_parent on discussion_comment (parent_id)`,
  `create index discussion_comment_resolution on discussion_comment (resolution_id)`,
  `create index issue_discovered_from on issue (discovered_from_id)`,
];

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const statement of statements) await sql.raw(statement).execute(db);
}
