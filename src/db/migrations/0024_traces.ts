import { type Kysely, sql } from "kysely";

const statements = [
  // Agent 发来的调用，见 docs/design/traces.md。会话标识为空字符串表示没有说明。
  `create table trace (
    id text primary key,
    member_id text not null references member (id),
    session_key text not null,
    name text,
    client text,
    started_at text not null,
    last_at text not null,
    calls integer not null,
    failures integer not null,
    chars integer not null,
    unique (member_id, session_key)
  )`,
  `create index trace_last on trace (last_at, id)`,
  `create table trace_call (
    seq integer primary key,
    trace_id text not null references trace (id) on delete cascade,
    tool text not null,
    at text not null,
    ms integer not null,
    chars integer not null
  )`,
  `create index trace_call_trace on trace_call (trace_id, seq)`,
  `create index trace_call_at on trace_call (at)`,
  // input、selected 为 JSON。issue_id 不设外键：记录不应妨碍任务的去留。
  `create table trace_step (
    call_seq integer not null references trace_call (seq) on delete cascade,
    position integer not null,
    operation text not null,
    input text not null,
    selected text,
    error_code text,
    error_message text,
    skipped integer not null,
    ms integer,
    chars integer,
    issue_id text,
    primary key (call_seq, position)
  )`,
  `create index trace_step_issue on trace_step (issue_id)`,
];

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const statement of statements) await sql.raw(statement).execute(db);
}
