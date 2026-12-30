import { type Kysely, sql } from "kysely";

/** 产品改名为 Signal。工作空间名仍是原来的默认值时一起改，自己取的名字不动。 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`update workspace set name = 'Signal' where name = 'Planear'`.execute(db);
}
