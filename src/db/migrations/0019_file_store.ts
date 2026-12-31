import { type Kysely, sql } from "kysely";

/** 已有附件的内容留在 data 中，由服务启动后逐个搬走，见 docs/design/files.md。 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`alter table file add column store text`.execute(db);
  await sql`alter table file add column placement integer not null default 0`.execute(db);
  await sql`alter table file add column deleted_at text`.execute(db);
}
