import { type Kysely, sql } from "kysely";

/** 被关注的视图、当前成员和进出索引。viewer_id 仅在筛选含「我」时非空。 */
const statements = [
  `create table view_watch (
    view_id text not null,
    viewer_id text not null default '',
    query_version integer not null,
    since_seq integer not null,
    primary key (view_id, viewer_id)
  )`,
  `create table view_watch_issue (
    view_id text not null,
    viewer_id text not null default '',
    issue_id text not null references issue (id),
    primary key (view_id, viewer_id, issue_id)
  )`,
  `create table view_event (
    seq integer primary key references event (seq),
    view_id text not null,
    viewer_id text not null default '',
    issue_id text not null references issue (id),
    type text not null check (type in ('view.entered', 'view.left', 'view.changed'))
  )`,
  `create index view_event_view on view_event (view_id, viewer_id, seq)`,
];

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const statement of statements) await sql.raw(statement).execute(db);
}
