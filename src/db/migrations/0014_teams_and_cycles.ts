import { type Kysely, sql } from "kysely";

const statements = [
  `create table team (
    id text primary key,
    key text not null unique,
    name text not null,
    description text not null,
    created_at text not null
  )`,
  `create table team_member (
    team_id text not null references team (id),
    member_id text not null references member (id),
    primary key (team_id, member_id)
  )`,
  `alter table project add column team_id text references team (id)`,

  // done 与 total 只在结束时写入，记下移走未完成任务之前的数目。
  `create table cycle (
    id text primary key,
    team_id text not null references team (id),
    number integer not null,
    name text,
    starts_on text not null,
    ends_on text not null,
    closed_at text,
    done integer,
    total integer,
    created_at text not null,
    unique (team_id, number),
    check (starts_on <= ends_on),
    check ((closed_at is null) = (total is null) and (closed_at is null) = (done is null))
  )`,
  `create table milestone (
    id text primary key,
    project_id text not null references project (id),
    name text not null,
    description text not null,
    target_date text,
    position integer not null,
    unique (project_id, name)
  )`,
  `alter table issue add column cycle_id text references cycle (id)`,
  `alter table issue add column milestone_id text references milestone (id)`,
  `create index issue_cycle on issue (cycle_id)`,
  `create index issue_milestone on issue (milestone_id)`,

  `create table project_label (
    project_id text not null references project (id),
    label_id text not null references label (id),
    primary key (project_id, label_id)
  )`,

  `create table project_view (
    id text primary key,
    name text not null,
    visibility text not null check (visibility in ('private', 'shared')),
    owner_id text not null references member (id),
    filter text not null,
    display text not null,
    version integer not null,
    created_at text not null,
    updated_at text not null
  )`,
  `create table project_view_favorite (
    member_id text not null references member (id),
    view_id text not null references project_view (id),
    primary key (member_id, view_id)
  )`,

  `alter table member add column disabled_at text`,
];

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const statement of statements) await sql.raw(statement).execute(db);
}
