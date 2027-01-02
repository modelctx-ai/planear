import { type Kysely, sql } from "kysely";

/** 经网址写入图谱的许可，见 docs/design/graph.md。 */
const statements = [
  `create table graph_upload (
    token_hash text primary key,
    graph_id text not null references graph (id),
    member_id text not null references member (id),
    credential_id text references credential (id),
    session_key text not null,
    expires_at text not null
  )`,
];

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const statement of statements) await sql.raw(statement).execute(db);
}
