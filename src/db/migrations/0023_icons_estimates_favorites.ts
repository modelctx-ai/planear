import { type Kysely, sql } from "kysely";

const statements = [
  // 为空时网页用该类对象的默认图标和灰色。
  ...["project", "team", "saved_view", "project_view"].flatMap((table) => [
    `alter table ${table} add column icon text`,
    `alter table ${table} add column color text`,
  ]),

  `alter table issue add column estimate integer check (estimate in (1, 2, 3, 5, 8))`,
  `alter table recurrence add column estimate integer check (estimate in (1, 2, 3, 5, 8))`,
  `alter table team add column estimates integer not null default 0`,

  // 视图、项目视图各自的收藏表合成一张，任何对象都能收藏。
  `create table favorite (
    member_id text not null references member (id),
    kind text not null check (kind in
      ('issue', 'project', 'view', 'project_view', 'document', 'cycle', 'team')),
    target_id text not null,
    position integer not null,
    primary key (member_id, kind, target_id)
  )`,
  `insert into favorite (member_id, kind, target_id, position)
    select member_id, kind, target_id,
      row_number() over (partition by member_id order by kind desc, created_at, target_id)
    from (
      select f.member_id, 'view' as kind, f.view_id as target_id, v.created_at
        from view_favorite f join saved_view v on v.id = f.view_id
      union all
      select f.member_id, 'project_view', f.view_id, v.created_at
        from project_view_favorite f join project_view v on v.id = f.view_id
    )`,
  `drop table view_favorite`,
  `drop table project_view_favorite`,
];

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const statement of statements) await sql.raw(statement).execute(db);
}
