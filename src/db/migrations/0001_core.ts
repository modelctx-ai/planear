import { type Kysely, sql } from "kysely";

/**
 * 核心表。只用 SQLite 与 PostgreSQL 都支持的写法：
 * 时间为 ISO 8601 文本，布尔为 0/1，JSON 为文本，序号由写事务分配。
 */
const statements = [
  `create table member (
    id text primary key,
    handle text not null unique,
    name text not null,
    kind text not null check (kind in ('human', 'agent')),
    scope text not null default '',
    created_at text not null
  )`,
  `create table credential (
    id text primary key,
    member_id text not null references member (id),
    name text not null,
    token_hash text not null unique,
    created_at text not null,
    revoked_at text
  )`,
  `create table session (
    id text primary key,
    member_id text not null references member (id),
    key text not null,
    name text,
    created_at text not null,
    last_write_at text not null,
    unique (member_id, key)
  )`,
  `create table project (
    id text primary key,
    key text not null unique,
    name text not null,
    goal text not null,
    description text not null,
    links text not null,
    state text not null check (state in ('planned', 'active', 'paused', 'completed')),
    target_date text,
    lead_id text references member (id),
    review_mode text not null check (review_mode in ('peer', 'human', 'none')),
    stall_minutes integer not null,
    progress text,
    last_number integer not null,
    version integer not null,
    created_at text not null,
    updated_at text not null
  )`,
  `create table status (
    id text primary key,
    project_id text not null references project (id),
    name text not null,
    phase text not null
      check (phase in ('backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled')),
    position integer not null,
    unique (project_id, name)
  )`,
  `create table label_group (
    id text primary key,
    name text not null unique,
    exclusive integer not null
  )`,
  `create table label (
    id text primary key,
    group_id text references label_group (id),
    name text not null,
    color text,
    description text not null,
    disabled integer not null default 0
  )`,
  `create unique index label_name on label (coalesce(group_id, ''), name)`,
  `create table issue (
    id text primary key,
    project_id text not null references project (id),
    number integer not null,
    title text not null,
    description text not null,
    acceptance text not null,
    status_id text not null references status (id),
    priority text not null check (priority in ('urgent', 'high', 'normal', 'low', 'none')),
    due_date text,
    creator_id text not null references member (id),
    assignee_id text references member (id),
    parent_id text references issue (id),
    discovered_from_id text references issue (id),
    dependency_mode text not null check (dependency_mode in ('all', 'any')),
    review_mode text check (review_mode in ('peer', 'human', 'none')),
    review_mode_by_human integer not null default 0,
    accepted_delivery_id text,
    archived_at text,
    version integer not null,
    created_at text not null,
    updated_at text not null,
    unique (project_id, number)
  )`,
  `create index issue_status on issue (status_id)`,
  `create index issue_parent on issue (parent_id)`,
  `create index issue_assignee on issue (assignee_id)`,
  `create table issue_label (
    issue_id text not null references issue (id),
    label_id text not null references label (id),
    primary key (issue_id, label_id)
  )`,
  `create index issue_label_label on issue_label (label_id)`,
  // 关联是双向的，每对只存一行，issue_id 较小。
  `create table issue_relation (
    issue_id text not null references issue (id),
    related_id text not null references issue (id),
    primary key (issue_id, related_id),
    check (issue_id < related_id)
  )`,
  // field 为空字符串表示只要求完成；expected 与 result_field.value 都是 JSON 标量，按文本比较即严格区分类型。
  `create table dependency (
    issue_id text not null references issue (id),
    upstream_id text not null references issue (id),
    field text not null default '',
    expected text,
    position integer not null,
    primary key (issue_id, upstream_id, field),
    check (issue_id <> upstream_id)
  )`,
  `create index dependency_upstream on dependency (upstream_id)`,
  `create table claim (
    id text primary key,
    issue_id text not null references issue (id),
    session_id text not null references session (id),
    blocked_reason text,
    read_up_to integer not null,
    started_at text not null,
    ended_at text,
    end_reason text check (end_reason in
      ('released', 'revoked', 'taken_over', 'reassigned', 'delivered', 'canceled')),
    end_note text,
    check ((ended_at is null) = (end_reason is null))
  )`,
  `create unique index claim_active on claim (issue_id) where ended_at is null`,
  `create index claim_issue on claim (issue_id)`,
  `create index claim_session on claim (session_id)`,
  `create table progress (
    id text primary key,
    issue_id text not null references issue (id),
    session_id text not null references session (id),
    text text not null,
    seq integer not null,
    created_at text not null
  )`,
  `create index progress_issue on progress (issue_id, seq)`,
  `create table question (
    id text primary key,
    issue_id text not null references issue (id),
    session_id text not null references session (id),
    body text not null,
    options text not null,
    recommended integer,
    blocking integer not null,
    addressee_id text references member (id),
    state text not null check (state in ('open', 'answered', 'withdrawn')),
    seq integer not null,
    created_at text not null
  )`,
  `create index question_issue on question (issue_id, state)`,
  `create table question_answer (
    question_id text not null references question (id),
    version integer not null,
    member_id text not null references member (id),
    option integer,
    text text,
    created_at text not null,
    primary key (question_id, version)
  )`,
  `create table delivery (
    id text primary key,
    issue_id text not null references issue (id),
    number integer not null,
    session_id text not null references session (id),
    note text not null,
    evidence text not null,
    state text not null check (state in ('pending', 'accepted', 'rejected', 'withdrawn')),
    seq integer not null,
    created_at text not null,
    unique (issue_id, number)
  )`,
  `create unique index delivery_pending on delivery (issue_id) where state = 'pending'`,
  `create table result_field (
    delivery_id text not null references delivery (id),
    name text not null,
    value text not null,
    by_reviewer integer not null default 0,
    primary key (delivery_id, name)
  )`,
  `create table review (
    delivery_id text primary key references delivery (id),
    verdict text not null check (verdict in ('accepted', 'rejected')),
    session_id text references session (id),
    exempt integer not null,
    note text,
    created_at text not null
  )`,
  `create table comment (
    id text primary key,
    issue_id text not null references issue (id),
    parent_id text references comment (id),
    session_id text not null references session (id),
    body text not null,
    seq integer not null,
    created_at text not null
  )`,
  `create index comment_issue on comment (issue_id, seq)`,
  // 只追加。seq 在写事务内连续分配，与提交顺序一致，可直接作为增量读取的游标。
  `create table event (
    seq integer primary key,
    id text not null unique,
    commit_id text not null,
    type text not null,
    project_id text references project (id),
    issue_id text references issue (id),
    session_id text references session (id),
    cause_id text references event (id),
    payload text not null,
    created_at text not null
  )`,
  `create index event_issue on event (issue_id, seq)`,
  `create index event_commit on event (commit_id)`,
  `create table idempotency (
    member_id text not null references member (id),
    key text not null,
    request_hash text not null,
    response text not null,
    created_at text not null,
    primary key (member_id, key)
  )`,

  // 依赖判断的唯一来源：reason 为空即该条件已满足。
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
    join issue u on u.id = d.upstream_id
    join status s on s.id = u.status_id
    left join result_field r on r.delivery_id = u.accepted_delivery_id and r.name = d.field`,
  // 筛选、计数和领取共用的事实。停滞随时间变化，由查询层计算。
  `create view issue_fact as
    select base.*,
      case when phase not in ('done', 'canceled') and dependencies_satisfied = 0
        then 1 else 0 end as blocked,
      case when phase = 'todo' and archived_at is null and dependencies_satisfied = 1
        and open_blocking_questions = 0 then 1 else 0 end as claimable
    from (
      select i.id as issue_id, s.phase, i.archived_at,
        case
          when not exists (select 1 from dependency d where d.issue_id = i.id) then 1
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
          where c.parent_id = i.id and c.archived_at is null
          and cs.phase <> 'canceled') then 0 else 1 end as leaf
      from issue i join status s on s.id = i.status_id
    ) base`,
];

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const statement of statements) await sql.raw(statement).execute(db);
}
