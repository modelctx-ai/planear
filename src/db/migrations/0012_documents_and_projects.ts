import { type Kysely, sql } from "kysely";

const statements = [
  // 替换整列以扩充取值：SQLite 不能修改已有的约束。
  `alter table project add column stage text not null default 'active'
    check (stage in ('planned', 'active', 'paused', 'completed', 'canceled'))`,
  `update project set stage = state`,
  `alter table project drop column state`,
  `alter table project rename column stage to state`,
  `alter table project add column priority text not null default 'none'
    check (priority in ('urgent', 'high', 'normal', 'low', 'none'))`,
  `alter table project add column health text
    check (health in ('on_track', 'at_risk', 'off_track'))`,
  `alter table project add column start_date text`,
  // 已完成或已取消的时间。此前没有记录，取最近修改时间。
  `alter table project add column ended_at text`,
  `update project set ended_at = updated_at where state = 'completed'`,

  // project_id 为空表示直接属于工作空间。
  `create table document (
    id text primary key,
    project_id text references project (id),
    title text not null,
    body text not null,
    session_id text not null references session (id),
    edited_by text not null references session (id),
    version integer not null,
    created_at text not null,
    updated_at text not null,
    archived_at text
  )`,
  `create index document_project on document (project_id, updated_at)`,

  // 只有本人可见。target_id 为被评论的 Issue 或被回复的讨论。
  `create table draft (
    id text primary key,
    member_id text not null references member (id),
    kind text not null check (kind in ('issue', 'comment', 'discussion', 'reply')),
    target_id text,
    project_id text references project (id),
    title text not null,
    body text not null,
    fields text not null,
    updated_at text not null,
    check ((kind in ('comment', 'reply')) = (target_id is not null))
  )`,
  `create index draft_member on draft (member_id, updated_at)`,
  `create unique index draft_target on draft (member_id, target_id) where target_id is not null`,

  // 引用与收件箱加上文档。
  `create table issue_reference_next (
    source_kind text not null check (source_kind in
      ('issue', 'comment', 'question', 'discussion', 'discussion_comment', 'document')),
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
    reason text not null check (reason in ('mention', 'reply', 'question', 'follow')),
    issue_id text references issue (id),
    discussion_id text references discussion (id),
    document_id text references document (id),
    source_kind text not null,
    source_id text not null,
    excerpt text not null,
    read_at text,
    unique (member_id, event_id),
    check ((case when issue_id is null then 0 else 1 end)
      + (case when discussion_id is null then 0 else 1 end)
      + (case when document_id is null then 0 else 1 end) = 1)
  )`,
  `insert into inbox_item_next (id, member_id, event_id, seq, reason, issue_id, discussion_id,
      source_kind, source_id, excerpt, read_at)
    select id, member_id, event_id, seq, reason, issue_id, discussion_id,
      source_kind, source_id, excerpt, read_at from inbox_item`,
  `drop table inbox_item`,
  `alter table inbox_item_next rename to inbox_item`,
  `create index inbox_item_member on inbox_item (member_id, seq)`,
];

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const statement of statements) await sql.raw(statement).execute(db);
}
