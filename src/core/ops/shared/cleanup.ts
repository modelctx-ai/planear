import { type Expression, type SqlBool, sql } from "kysely";
import { ARCHIVED_MONTHS, purgeLimit } from "../../../contract/cleanup.ts";
import type { Db } from "../../../db/open.ts";
import type { Database } from "../../../db/schema.ts";
import { loadIssueRefs } from "../../read/issue-ref.ts";
import { findView } from "../../read/view.ts";
import { readWorkspace } from "../../read/workspace.ts";
import { findIssue, findProject } from "../../refs.ts";
import type { Row, Tx } from "../../tx.ts";
import { monthsBefore, setDeleted } from "./archive.ts";
import { dropFavorites } from "./favorite.ts";
import { dropFile, mentionedFiles } from "./file.ts";
import { UNFINISHED } from "./issue.ts";
import { emitView } from "./settings.ts";

/** 每次最多清除的任务数。其余留给下一次，不让一个事务太长。 */
const BATCH = 200;
/** 一条语句里最多列出的事件数。 */
const CHUNK = 500;

/** 仍被未完成任务依赖、关联或在正文里引用的任务。 */
const REFERENCED = sql<string>`(
  with live as (select issue.id from issue join status on status.id = issue.status_id
    where issue.archived_at is null and status.phase in (${sql.join(UNFINISHED)}))
  select upstream_id from dependency where issue_id in (select id from live)
  union select related_id from issue_relation where issue_id in (select id from live)
  union select issue_id from issue_relation where related_id in (select id from live)
  union select discovered_from_id from issue
    where discovered_from_id is not null and id in (select id from live)
  union select issue_id from issue_reference where source_id in (
    select id from live
    union select id from comment where issue_id in (select id from live)
    union select id from question where issue_id in (select id from live)))`;

/** 没有人在用的项目：其中没有这一类任务和未归档的文档，since 之后也没有动静。 */
function idleProjects(db: Db, busy: "archived_at" | "deleted_at", since: string) {
  return db
    .selectFrom("project")
    .select("project.id")
    .where(
      sql<SqlBool>`not exists (select 1 from issue where issue.project_id = project.id
        and (${sql.ref(`issue.${busy}`)} is null or issue.id in ${REFERENCED}))`,
    )
    .where(
      sql<SqlBool>`not exists (select 1 from document
        where document.project_id = project.id and document.archived_at is null)`,
    )
    .where(
      sql<SqlBool>`not exists (select 1 from event
        where event.project_id = project.id and event.created_at >= ${since})`,
    );
}

/** 归档已久、可以删除的项目。 */
export async function projectsToDelete(db: Db, now: Date): Promise<string[]> {
  if (!(await readWorkspace(db)).cleanupSince) return [];
  const before = monthsBefore(now, ARCHIVED_MONTHS);
  const rows = await idleProjects(db, "archived_at", before)
    .where("project.archived_at", "<", before)
    .where("project.deleted_at", "is", null)
    .orderBy("project.archived_at")
    .execute();
  return rows.map((row) => row.id);
}

/** 开启不满期限时为空，开启前删除的因此也有同样长的时间恢复。 */
async function limitOf(db: Db, now: Date): Promise<string | null> {
  const { cleanupSince } = await readWorkspace(db);
  const limit = purgeLimit(now);
  return cleanupSince && cleanupSince < limit ? limit : null;
}

/** 删除已久、可以彻底清除的项目。 */
export async function projectsToPurge(db: Db, now: Date): Promise<string[]> {
  const limit = await limitOf(db, now);
  if (!limit) return [];
  const rows = await idleProjects(db, "deleted_at", limit)
    .where("project.deleted_at", "<", limit)
    .orderBy("project.deleted_at")
    .execute();
  return rows.map((row) => row.id);
}

/** 项目连同其中的任务移到「已删除」。已单独删除的任务保留原来的删除时间。 */
export async function deleteProject(tx: Tx, id: string) {
  // 列出之后可能刚被恢复。
  if (!(await projectsToDelete(tx.db, tx.now)).includes(id)) return;
  for (const issue of await issuesIn(tx, id, null)) await setDeleted(tx, issue, true, {});
  await patchProject(tx, id, { deleted_at: tx.at }, true);
}

/** 恢复项目和当时一起删除的任务，任务仍为归档。项目不再归档，否则随即又会被清理。 */
export async function restoreProject(tx: Tx, project: Row<"project">) {
  await patchProject(tx, project.id, { deleted_at: null, archived_at: null }, false);
  for (const issue of await issuesIn(tx, project.id, project.deleted_at))
    await setDeleted(tx, issue, false, {});
}

async function issuesIn(tx: Tx, projectId: string, deletedAt: string | null) {
  const rows = await tx.db
    .selectFrom("issue")
    .select("id")
    .where("project_id", "=", projectId)
    .where("deleted_at", deletedAt ? "=" : "is", deletedAt)
    .orderBy("number")
    .execute();
  return Promise.all(rows.map((row) => findIssue(tx.db, row.id)));
}

async function patchProject(
  tx: Tx,
  id: string,
  patch: Partial<Pick<Row<"project">, "deleted_at" | "archived_at">>,
  deleted: boolean,
) {
  await tx.db
    .updateTable("project")
    .set((eb) => ({ ...patch, version: eb("version", "+", 1), updated_at: tx.at }))
    .where("id", "=", id)
    .execute();
  await tx.emit(
    "project.updated",
    { projectId: id },
    { changes: { deleted: [!deleted, deleted] } },
  );
}

/** 彻底清除单独删除的任务。随项目删除的等项目一起，否则恢复项目时会缺少任务。 */
export async function purgeIssues(tx: Tx) {
  const limit = await limitOf(tx.db, tx.now);
  if (!limit) return;
  const due = await tx.db
    .selectFrom("issue")
    .innerJoin("project", "project.id", "issue.project_id")
    .leftJoin("issue as parent", "parent.id", "issue.parent_id")
    .select(["issue.id", "issue.project_id", "parent.id as parent", "parent.deleted_at as waits"])
    .where("project.deleted_at", "is", null)
    .where("issue.deleted_at", "<", limit)
    .where("issue.updated_at", "<", limit)
    .where(sql<SqlBool>`issue.id not in ${REFERENCED}`)
    .orderBy("issue.deleted_at")
    .execute();
  // 上级还留着时下级也留着，否则恢复上级会缺少下级。
  const going = new Map(due.map((row) => [row.id, row]));
  for (let size = -1; size !== going.size; ) {
    size = going.size;
    for (const { id, parent, waits } of going.values())
      if (parent && waits && !going.has(parent)) going.delete(id);
  }
  const rows = [...going.values()].slice(0, BATCH);
  if (!rows.length) return;
  const ids = rows.map((row) => row.id);
  const refs = new Map((await loadIssueRefs(tx.db, ids)).map((ref) => [ref.id, ref.identifier]));
  await dropUnusedFiles(tx, () => eraseIssues(tx, ids));
  for (const { id, project_id } of rows)
    await tx.emit("issue.purged", { projectId: project_id }, { identifier: refs.get(id) ?? id });
}

/** 彻底清除项目和其中的一切。 */
export async function purgeProject(tx: Tx, id: string) {
  if (!(await projectsToPurge(tx.db, tx.now)).includes(id)) return;
  const { key, name } = await findProject(tx.db, id);
  const rows = await tx.db.selectFrom("issue").select("id").where("project_id", "=", id).execute();
  await dropUnusedFiles(tx, async () => {
    const ids = rows.map((row) => row.id);
    if (ids.length) await eraseIssues(tx, ids);
    await eraseProject(tx, id);
  });
  await tx.emit("project.purged", { projectId: null }, { key, name });
}

/** erase 清除最后一处引用的附件一并删除。从未被引用过的不动，可能正要写进正文。 */
async function dropUnusedFiles(tx: Tx, erase: () => Promise<void>) {
  const before = await mentionedFiles(tx.db);
  await erase();
  // 存有当时返回的正文，早已不会再重试。
  await tx.db.deleteFrom("idempotency").where("created_at", "<", purgeLimit(tx.now)).execute();
  const after = await mentionedFiles(tx.db);
  for (const id of before) {
    if (after.has(id)) continue;
    const file = await tx.db
      .selectFrom("file")
      .select(["id", "store"])
      .where("id", "=", id)
      .where("deleted_at", "is", null)
      .executeTakeFirst();
    if (file) await dropFile(tx, file);
  }
}

type Table = keyof Database;
/** 删去 table 中 column 属于 ids 的行。 */
async function erase<T extends Table>(
  tx: Tx,
  table: T,
  column: keyof Database[T] & string,
  ids: string[],
) {
  if (!ids.length) return;
  await sql`delete from ${sql.table(table)}
    where ${sql.ref(column)} in (${sql.join(ids)})`.execute(tx.db);
}

/** 其他行不再指向这些对象。 */
async function unlink<T extends Table>(
  tx: Tx,
  table: T,
  columns: (keyof Database[T] & string)[],
  ids: string[],
) {
  if (!ids.length) return;
  for (const column of columns)
    await sql`update ${sql.table(table)} set ${sql.ref(column)} = null
      where ${sql.ref(column)} in (${sql.join(ids)})`.execute(tx.db);
}

const idsOf = async (
  tx: Tx,
  table:
    | "comment"
    | "question"
    | "delivery"
    | "discussion"
    | "discussion_comment"
    | "document"
    | "project_update",
  column: string,
  owners: string[],
) => {
  if (!owners.length) return [];
  const { rows } = await sql<{ id: string }>`select id from ${sql.table(table)}
    where ${sql.ref(column)} in (${sql.join(owners)})`.execute(tx.db);
  return rows.map((row) => row.id);
};

/** 各处正文共有的附属内容，owners 为正文所在对象。 */
async function eraseTexts(tx: Tx, owners: string[]) {
  await erase(tx, "text_revision", "target_id", owners);
  await erase(tx, "reaction", "target_id", owners);
  await erase(tx, "issue_reference", "source_id", owners);
  await erase(tx, "node_reference", "source_id", owners);
  await erase(tx, "inbox_item", "source_id", owners);
  await erase(tx, "draft", "target_id", owners);
  await erase(tx, "favorite", "target_id", owners);
}

/** 删去事件，以及由它们产生的视图进出和收件箱消息。别处因它们而起的事件保留，不再写明起因。 */
async function eraseEvents(tx: Tx, which: Expression<SqlBool>) {
  const events = await tx.db.selectFrom("event").select(["seq", "id"]).where(which).execute();
  for (let start = 0; start < events.length; start += CHUNK) {
    const chunk = events.slice(start, start + CHUNK);
    const ids = chunk.map((event) => event.id);
    const seqs = chunk.map((event) => event.seq);
    await erase(tx, "inbox_item", "event_id", ids);
    await unlink(tx, "event", ["cause_id"], ids);
    await tx.db.deleteFrom("view_event").where("seq", "in", seqs).execute();
    await tx.db.deleteFrom("event").where("seq", "in", seqs).execute();
  }
}

async function eraseIssues(tx: Tx, ids: string[]) {
  const comments = await idsOf(tx, "comment", "issue_id", ids);
  const questions = await idsOf(tx, "question", "issue_id", ids);
  const deliveries = await idsOf(tx, "delivery", "issue_id", ids);
  await eraseTexts(tx, [...ids, ...comments, ...questions]);
  await erase(tx, "inbox_item", "issue_id", ids);
  const own = sql.join(ids);
  await eraseEvents(
    tx,
    sql<SqlBool>`(issue_id in (${own})
      or seq in (select seq from view_event where issue_id in (${own})))`,
  );

  await erase(tx, "question_answer", "question_id", questions);
  await erase(tx, "result_field", "delivery_id", deliveries);
  await erase(tx, "review", "delivery_id", deliveries);
  await unlink(tx, "comment", ["parent_id", "resolution_id"], comments);
  await erase(tx, "dependency", "upstream_id", ids);
  await erase(tx, "issue_relation", "related_id", ids);
  for (const table of [
    "comment",
    "feedback",
    "question",
    "delivery",
    "claim",
    "progress",
    "issue_label",
    "issue_relation",
    "dependency",
    "issue_reference",
    "follow",
    "reminder",
    "issue_alias",
    "view_watch_issue",
  ] as const)
    await erase(tx, table, "issue_id", ids);
  await unlink(tx, "issue", ["parent_id", "discovered_from_id", "duplicate_of_id"], ids);
  await erase(tx, "issue", "id", ids);
}

/** 项目自身的内容。其中的任务须已清除。 */
async function eraseProject(tx: Tx, id: string) {
  const discussions = await idsOf(tx, "discussion", "project_id", [id]);
  const replies = await idsOf(tx, "discussion_comment", "discussion_id", discussions);
  const documents = await idsOf(tx, "document", "project_id", [id]);
  const updates = await idsOf(tx, "project_update", "project_id", [id]);
  await eraseTexts(tx, [id, ...discussions, ...replies, ...documents, ...updates]);

  // 移到其他项目的任务还在，它们留在这里的事件也还在。
  await tx.db
    .updateTable("event")
    .set({ project_id: null })
    .where("project_id", "=", id)
    .where((eb) =>
      eb.or([
        eb("issue_id", "is not", null),
        eb("seq", "in", eb.selectFrom("view_event").select("seq")),
      ]),
    )
    .execute();
  await eraseEvents(tx, sql<SqlBool>`project_id = ${id}`);

  await unlink(tx, "discussion_comment", ["parent_id", "resolution_id"], replies);
  await erase(tx, "discussion_comment", "discussion_id", discussions);
  await erase(tx, "follow", "discussion_id", discussions);
  // 还没发出的草稿是本人的，留下。
  await unlink(tx, "draft", ["project_id"], [id]);
  for (const table of [
    "discussion",
    "document",
    "project_update",
    "milestone",
    "status",
    "project_label",
    "issue_template",
    "recurrence",
    "issue_alias",
  ] as const)
    await erase(tx, table, "project_id", [id]);
  await tx.db
    .updateTable("workspace")
    .set({ feedback_project_id: null })
    .where("feedback_project_id", "=", id)
    .execute();
  await leaveViews(tx, id);
  await erase(tx, "project", "id", [id]);
}

/** 视图的范围里去掉项目。只看它的视图一起删除，范围变空会成为查看全部项目。 */
async function leaveViews(tx: Tx, projectId: string) {
  const rows = await tx.db
    .selectFrom("saved_view")
    .select("id")
    .where("deleted_at", "is", null)
    .where("projects", "like", `%"${projectId}"%`)
    .execute();
  for (const { id } of rows) {
    const view = await findView(tx.db, id);
    if (!view) continue;
    const projects = view.projects.filter((each) => each !== projectId);
    await tx.db
      .updateTable("saved_view")
      .set(
        projects.length
          ? {
              projects: JSON.stringify(projects),
              query_version: view.queryVersion + 1,
              version: view.version + 1,
              updated_at: tx.at,
            }
          : { deleted_at: tx.at },
      )
      .where("id", "=", id)
      .execute();
    if (!projects.length) await dropFavorites(tx, "view", id);
    await emitView(tx, "view", id, { ...view }, projects.length ? { ...view, projects } : null);
  }
}
