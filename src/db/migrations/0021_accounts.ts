import { type Kysely, sql } from "kysely";

const statements = [
  // 此前人人都能管理成员，已有的人因此都是管理员。
  `alter table member add column admin integer not null default 0`,
  `update member set admin = 1 where kind = 'human'`,

  `alter table credential add column login integer not null default 0`,
  `alter table credential add column expires_at text`,

  `create table password (
    member_id text primary key references member (id),
    hash text not null,
    updated_at text not null
  )`,
  `create table invite (
    id text primary key,
    token_hash text not null unique,
    created_by text not null references member (id),
    created_at text not null,
    expires_at text not null,
    revoked_at text
  )`,
  `create table invite_team (
    invite_id text not null references invite (id),
    team_id text not null references team (id),
    primary key (invite_id, team_id)
  )`,
  `create table password_reset (
    member_id text primary key references member (id),
    token_hash text not null unique,
    created_by text not null references member (id),
    expires_at text not null
  )`,
];

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const statement of statements) await sql.raw(statement).execute(db);
}
