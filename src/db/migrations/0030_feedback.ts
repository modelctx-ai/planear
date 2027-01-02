import { type Kysely, sql } from "kysely";

/** 对 Signal 本身的反馈，见 docs/design/feedback.md。 */
const statements = [
  `create table feedback (
    id text primary key,
    issue_id text not null references issue (id),
    session_id text not null references session (id),
    problem text not null,
    suggestion text not null,
    match_key text not null,
    client text,
    trace_id text,
    calls text not null,
    created_at text not null
  )`,
  `create index feedback_issue on feedback (issue_id, created_at)`,
  `create index feedback_match on feedback (match_key)`,
  `alter table workspace add column feedback_project_id text references project (id)`,
];

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const statement of statements) await sql.raw(statement).execute(db);
}
