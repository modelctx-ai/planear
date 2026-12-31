import { type Kysely, sql } from "kysely";

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`create table file (
    id text primary key,
    name text not null,
    type text not null,
    size integer not null,
    data bytea not null,
    session_id text not null references session (id),
    created_at text not null
  )`.execute(db);
}
