import { type Kysely, sql } from "kysely";

const resolvable = (table: string) => [
  `alter table ${table} add column resolved_at text`,
  `alter table ${table} add column resolved_by text references session (id)`,
  // 解决话题的那条回复。
  `alter table ${table} add column resolution_id text references ${table} (id)`,
  // 仍有回复的评论删除后留空位；没有回复的直接删行。
  `alter table ${table} add column deleted_at text`,
];

const statements = [
  ...resolvable("comment"),
  ...resolvable("discussion_comment"),

  `create table project_update (
    id text primary key,
    project_id text not null references project (id),
    health text not null check (health in ('on_track', 'at_risk', 'off_track')),
    progress text,
    body text not null,
    session_id text not null references session (id),
    created_at text not null,
    edited_at text
  )`,
  `create index project_update_project on project_update (project_id, created_at)`,

  `create table reaction (
    target_kind text not null check (target_kind in
      ('issue', 'comment', 'discussion', 'discussion_comment', 'project_update')),
    target_id text not null,
    member_id text not null references member (id),
    emoji text not null,
    created_at text not null,
    primary key (target_id, emoji, member_id)
  )`,

  // 引用与收件箱加上项目动态。SQLite 不能修改 check 约束，因此重建表。
  `create table issue_reference_next (
    source_kind text not null check (source_kind in ('issue', 'comment', 'question', 'discussion',
      'discussion_comment', 'document', 'project_update')),
    source_id text not null,
    issue_id text not null references issue (id),
    primary key (source_kind, source_id, issue_id)
  )`,
  `insert into issue_reference_next select source_kind, source_id, issue_id from issue_reference`,
  `drop table issue_reference`,
  `alter table issue_reference_next rename to issue_reference`,
  `create index issue_reference_issue on issue_reference (issue_id)`,
  `create table inbox_item_next (
    id text primary key,
    member_id text not null references member (id),
    event_id text not null references event (id),
    seq integer not null,
    reason text not null
      check (reason in ('mention', 'reply', 'question', 'follow', 'assignment', 'update')),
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
      document_id, source_kind, source_id, excerpt, read_at)
    select id, member_id, event_id, seq, reason, issue_id, discussion_id,
      document_id, source_kind, source_id, excerpt, read_at from inbox_item`,
  `drop table inbox_item`,
  `alter table inbox_item_next rename to inbox_item`,
  `create index inbox_item_member on inbox_item (member_id, seq)`,
  `create index inbox_item_unread on inbox_item (member_id) where read_at is null`,
];

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const statement of statements) await sql.raw(statement).execute(db);
}
