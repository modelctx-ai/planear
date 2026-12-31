import { type Kysely, sql } from "kysely";
import { tr } from "../../contract/locale.ts";

const statements = [
  // projects、filter、display 为 JSON 文本，其中的引用都是稳定 ID。owner_id 为空表示内置视图。
  `create table saved_view (
    id text primary key,
    name text not null,
    visibility text not null check (visibility in ('private', 'shared')),
    owner_id text references member (id),
    projects text not null,
    filter text not null,
    display text not null,
    query_version integer not null,
    version integer not null,
    created_at text not null,
    updated_at text not null,
    deleted_at text
  )`,
  `create table view_favorite (
    member_id text not null references member (id),
    view_id text not null references saved_view (id),
    primary key (member_id, view_id)
  )`,

  `create table discussion (
    id text primary key,
    project_id text not null references project (id),
    title text not null,
    body text not null,
    session_id text not null references session (id),
    version integer not null,
    created_at text not null,
    updated_at text not null,
    edited_at text
  )`,
  `create index discussion_project on discussion (project_id, updated_at)`,
  `create table discussion_comment (
    id text primary key,
    discussion_id text not null references discussion (id),
    parent_id text references discussion_comment (id),
    session_id text not null references session (id),
    body text not null,
    seq integer not null,
    created_at text not null,
    edited_at text
  )`,
  `create index discussion_comment_discussion on discussion_comment (discussion_id, seq)`,
  `alter table comment add column edited_at text`,
  // 编辑前的原文。target_id 为评论、讨论或讨论回复的 ID。
  `create table text_revision (
    target_id text not null,
    number integer not null,
    title text,
    body text not null,
    replaced_at text not null,
    primary key (target_id, number)
  )`,

  // following 为 0 表示明确取消，不再自动关注。
  `create table follow (
    member_id text not null references member (id),
    issue_id text references issue (id),
    discussion_id text references discussion (id),
    following integer not null,
    check ((issue_id is null) <> (discussion_id is null))
  )`,
  `create unique index follow_issue on follow (issue_id, member_id) where issue_id is not null`,
  `create unique index follow_discussion on follow (discussion_id, member_id)
    where discussion_id is not null`,
  `create table issue_reference (
    source_kind text not null
      check (source_kind in ('issue', 'comment', 'question', 'discussion', 'discussion_comment')),
    source_id text not null,
    issue_id text not null references issue (id),
    primary key (source_kind, source_id, issue_id)
  )`,
  `create index issue_reference_issue on issue_reference (issue_id)`,
  `create table inbox_item (
    id text primary key,
    member_id text not null references member (id),
    event_id text not null references event (id),
    seq integer not null,
    reason text not null check (reason in ('mention', 'reply', 'question', 'follow')),
    issue_id text references issue (id),
    discussion_id text references discussion (id),
    source_kind text not null,
    source_id text not null,
    excerpt text not null,
    read_at text,
    unique (member_id, event_id),
    check ((issue_id is null) <> (discussion_id is null))
  )`,
  `create index inbox_item_member on inbox_item (member_id, seq)`,
];

const is = (field: string) => ({ field, op: "is", value: true });
const BUILT_IN: [id: string, name: string, filter: object][] = [
  ["claimable", "可领取", is("claimable")],
  ["unattended", tr("未接手", "Unattended"), is("unattended")],
  [
    "awaiting-answer",
    tr("等你答复", "Awaiting your answer"),
    {
      any: [
        { field: "question_addressee", op: "in", values: ["me"] },
        { field: "question_addressee", op: "empty" },
      ],
    },
  ],
  ["pending-review", tr("待验收", "Awaiting review"), is("pending_review")],
  ["stalled", tr("停滞", "Stalled"), is("stalled")],
  [
    "blocked-high",
    "高优阻塞",
    { all: [{ field: "priority", op: "in", values: ["urgent", "high"] }, is("blocked")] },
  ],
];

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const statement of statements) await sql.raw(statement).execute(db);
  const display = JSON.stringify({ layout: "list", groupBy: null, sort: [], columns: [] });
  const now = new Date().toISOString();
  for (const [id, name, filter] of BUILT_IN) {
    await sql`insert into saved_view (id, name, visibility, projects, filter, display,
        query_version, version, created_at, updated_at)
      values (${id}, ${name}, 'shared', '[]', ${JSON.stringify(filter)}, ${display},
        1, 1, ${now}, ${now})`.execute(db);
  }
}
