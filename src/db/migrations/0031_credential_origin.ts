import { type Kysely, sql } from "kysely";

const statements = [
  `alter table credential add column created_by text references member (id)`,
  `alter table credential add column last_used_at text`,
  `create index credential_created_by on credential (created_by)`,

  // 以往由谁签发，从操作记录找回。命令行签发的没有记录，留空。
  `update credential set created_by = (
    select session.member_id from event join session on session.id = event.session_id
    where event.type = 'settings.updated'
      and json_extract(event.payload, '$.object') = 'credential'
      and json_extract(event.payload, '$.action') = 'created'
      and json_extract(event.payload, '$.id') = credential.id
  ) where login = 0`,
  // 随成员一起签发的首份令牌，只有新建成员的记录，时间与它相同。
  `update credential set created_by = (
    select session.member_id from event join session on session.id = event.session_id
    where event.type = 'settings.updated'
      and json_extract(event.payload, '$.object') = 'member'
      and json_extract(event.payload, '$.action') = 'created'
      and json_extract(event.payload, '$.id') = credential.member_id
      and event.created_at = credential.created_at
  ) where login = 0 and created_by is null`,
];

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const statement of statements) await sql.raw(statement).execute(db);
}
