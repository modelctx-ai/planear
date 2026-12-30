import { type Kysely, sql } from "kysely";

/** 工作空间只有一行。时区用于解释筛选中的自然日。 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`create table workspace (
    id text primary key check (id = 'default'),
    name text not null,
    time_zone text not null
  )`.execute(db);
  await sql`insert into workspace (id, name, time_zone) values ('default', 'Planear', 'UTC')`.execute(
    db,
  );
}
