import { type Kysely, sql } from "kysely";

const statements = [
  `alter table issue add column links text not null default '[]'`,
  `alter table issue add column duplicate_of_id text references issue (id)`,
  `create index issue_duplicate_of on issue (duplicate_of_id)`,

  // 手动排序的次序，全空间共用。已有的任务按创建顺序排列。
  `alter table issue add column position double precision not null default 0`,
  `update issue set position = ordered.place
    from (select id, row_number() over (order by created_at, number, id) as place from issue) as ordered
    where ordered.id = issue.id`,
  `create index issue_position on issue (position)`,

  // 移到其他项目后，原编号继续指向该任务。
  `create table issue_alias (
    project_id text not null references project (id),
    number integer not null,
    issue_id text not null references issue (id),
    primary key (project_id, number)
  )`,
  `create index issue_alias_issue on issue_alias (issue_id)`,

  `create table issue_template (
    id text primary key,
    project_id text references project (id),
    name text not null,
    title text not null,
    description text not null,
    acceptance text not null,
    priority text not null check (priority in ('urgent', 'high', 'normal', 'low', 'none')),
    labels text not null,
    assignee_id text references member (id),
    version integer not null,
    created_at text not null,
    updated_at text not null
  )`,
  `create unique index issue_template_name on issue_template (coalesce(project_id, ''), name)`,
];

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const statement of statements) await sql.raw(statement).execute(db);
}
