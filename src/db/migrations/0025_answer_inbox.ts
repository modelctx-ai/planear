import { type Kysely, sql } from "kysely";

const statements = [
  // 收件箱加上答复有变。SQLite 不能修改 check 约束，因此重建表。
  `create table inbox_item_next (
    id text primary key,
    member_id text not null references member (id),
    event_id text not null references event (id),
    seq integer not null,
    reason text not null check (reason in
      ('mention', 'reply', 'question', 'follow', 'assignment', 'update', 'due', 'reminder', 'answer')),
    issue_id text references issue (id),
    discussion_id text references discussion (id),
    document_id text references document (id),
    project_update_id text references project_update (id),
    source_kind text not null,
    source_id text not null,
    excerpt text not null,
    read_at text,
    snoozed_until text,
    removed_at text,
    unique (member_id, event_id),
    check ((case when issue_id is null then 0 else 1 end)
      + (case when discussion_id is null then 0 else 1 end)
      + (case when document_id is null then 0 else 1 end)
      + (case when project_update_id is null then 0 else 1 end) = 1)
  )`,
  `insert into inbox_item_next (id, member_id, event_id, seq, reason, issue_id, discussion_id,
      document_id, project_update_id, source_kind, source_id, excerpt, read_at, snoozed_until,
      removed_at)
    select id, member_id, event_id, seq, reason, issue_id, discussion_id,
      document_id, project_update_id, source_kind, source_id, excerpt, read_at, snoozed_until,
      removed_at from inbox_item`,
  `drop table inbox_item`,
  `alter table inbox_item_next rename to inbox_item`,
  `create index inbox_item_member on inbox_item (member_id, seq)`,
  `create index inbox_item_unread on inbox_item (member_id) where read_at is null`,
];

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const statement of statements) await sql.raw(statement).execute(db);
}
