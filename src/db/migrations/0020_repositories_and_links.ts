import { type Kysely, sql } from "kysely";

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`alter table project add column repositories text not null default '[]'`.execute(db);
  await sql`create table link_title (
    source text primary key,
    title text not null,
    fetched_at text not null
  )`.execute(db);
}
