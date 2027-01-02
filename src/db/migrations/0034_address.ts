import { type Kysely, sql } from "kysely";

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql
    .raw(`create table address (origin text primary key, created_at text not null)`)
    .execute(db);
}
