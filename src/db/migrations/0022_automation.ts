import { type Kysely, sql } from "kysely";

const statements = [
  // 删除的任务同时视为归档，因此默认排除归档的地方都看不到它。
  `alter table issue add column deleted_at text`,
  `alter table project add column archived_at text`,
  `drop view issue_fact`,
  `drop view dependency_fact`,
  // 上游删除后不再是依赖，恢复后照旧。
  `create view dependency_fact as
    select d.issue_id, d.upstream_id, d.field, d.expected, d.position, r.value as actual,
      case
        when s.phase = 'canceled' then 'canceled'
        when s.phase <> 'done' then 'not_done'
        when d.field = '' then null
        when r.value is null then 'result_missing'
        when r.value <> d.expected then 'result_mismatch'
      end as reason
    from dependency d
    join issue u on u.id = d.upstream_id and u.deleted_at is null
    join status s on s.id = u.status_id
    left join result_field r on r.delivery_id = u.accepted_delivery_id and r.name = d.field`,
  // counted：计入完成数。归档的已完成任务仍算，否则归档越多进度越低。
  `create view issue_fact as
    select base.*,
      case when phase not in ('done', 'canceled') and dependencies_satisfied = 0
        then 1 else 0 end as blocked,
      case when phase = 'todo' and archived_at is null and dependencies_satisfied = 1
        and open_blocking_questions = 0 then 1 else 0 end as claimable
    from (
      select i.id as issue_id, s.phase, i.archived_at,
        case when i.deleted_at is null and s.phase <> 'canceled'
          and (i.archived_at is null or s.phase = 'done') then 1 else 0 end as counted,
        case
          when not exists (select 1 from dependency_fact f where f.issue_id = i.id) then 1
          when i.dependency_mode = 'any' then
            case when exists (select 1 from dependency_fact f
              where f.issue_id = i.id and f.reason is null) then 1 else 0 end
          else
            case when exists (select 1 from dependency_fact f
              where f.issue_id = i.id and f.reason is not null) then 0 else 1 end
        end as dependencies_satisfied,
        (select count(*) from question q
          where q.issue_id = i.id and q.state = 'open') as open_questions,
        (select count(*) from question q
          where q.issue_id = i.id and q.state = 'open' and q.blocking = 1)
          as open_blocking_questions,
        (select count(*) from issue c join status cs on cs.id = c.status_id
          where c.parent_id = i.id and c.archived_at is null
          and cs.phase not in ('done', 'canceled')) as unfinished_children,
        case when exists (select 1 from issue c join status cs on cs.id = c.status_id
          where c.parent_id = i.id and c.deleted_at is null and cs.phase <> 'canceled'
          and (c.archived_at is null or cs.phase = 'done')) then 0 else 1 end as leaf
      from issue i join status s on s.id = i.status_id
    ) base`,

  // 定时任务。labels 为标签 ID 的 JSON 数组。
  `create table recurrence (
    id text primary key,
    project_id text not null references project (id),
    creator_id text not null references member (id),
    title text not null,
    description text not null,
    acceptance text not null,
    priority text not null check (priority in ('urgent', 'high', 'normal', 'low', 'none')),
    labels text not null,
    assignee_id text references member (id),
    review_mode text check (review_mode in ('peer', 'human', 'none')),
    unit text not null check (unit in ('day', 'week', 'month', 'year')),
    count integer not null check (count > 0),
    starts_on text not null,
    last_due text not null,
    next_due text not null,
    version integer not null,
    created_at text not null,
    updated_at text not null
  )`,
  `alter table issue add column recurrence_id text references recurrence (id) on delete set null`,

  // 周期自动排期。cycle_weeks 为空时不自动。
  `alter table team add column cycle_weeks integer`,
  `alter table team add column cycle_start_day integer not null default 1`,
  `alter table team add column cycle_cooldown_weeks integer not null default 0`,
  `alter table team add column cycle_upcoming integer not null default 2`,
  `alter table team add column cycle_collect integer not null default 0`,

  `alter table workspace add column archive_months integer`,

  // 已按哪个截止日通知过。升级前就逾期的不补发。
  `alter table issue add column due_notified text`,
  `update issue set due_notified = due_date where due_date < date('now')`,
  `create table reminder (
    member_id text not null references member (id),
    issue_id text not null references issue (id),
    remind_at text not null,
    primary key (member_id, issue_id)
  )`,

  // 收件箱加上到期与提醒。SQLite 不能修改 check 约束，因此重建表。
  `create table inbox_item_next (
    id text primary key,
    member_id text not null references member (id),
    event_id text not null references event (id),
    seq integer not null,
    reason text not null check (reason in
      ('mention', 'reply', 'question', 'follow', 'assignment', 'update', 'due', 'reminder')),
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
