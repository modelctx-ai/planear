import { type SqlBool, sql } from "kysely";
import {
  type Document,
  type DocumentSummary,
  type Draft,
  type documentQueries,
  SignalError,
} from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import type { Db } from "../../db/open.ts";
import { decodeCursor, encodeCursor } from "../cursor.ts";
import { loadIssueRefs, sessionsById } from "../read.ts";
import type { Readers } from "../readers.ts";
import { findIssue, findProject } from "../refs.ts";
import type { Row } from "../tx.ts";

export async function findDocument(db: Db, id: string): Promise<Row<"document">> {
  const row = await db.selectFrom("document").selectAll().where("id", "=", id).executeTakeFirst();
  if (!row)
    throw new SignalError("not_found", tr(`文档不存在：${id}`, `Document not found: ${id}`), {
      ref: id,
    });
  return row;
}

async function toSummaries(
  db: Db,
  rows: Omit<Row<"document">, "body">[],
): Promise<DocumentSummary[]> {
  const sessions = await sessionsById(
    db,
    rows.flatMap((d) => [d.session_id, d.edited_by]),
  );
  const session = (id: string) => {
    const found = sessions.get(id);
    if (!found) throw new Error(`缺少引用的记录：${id}`);
    return found;
  };
  return rows.map((d) => ({
    id: d.id,
    projectId: d.project_id,
    title: d.title,
    by: session(d.session_id),
    editedBy: session(d.edited_by),
    version: d.version,
    createdAt: d.created_at,
    updatedAt: d.updated_at,
    archivedAt: d.archived_at,
  }));
}

export async function loadDocument(db: Db, id: string): Promise<Document> {
  const row = await findDocument(db, id);
  const [summary] = await toSummaries(db, [row]);
  if (!summary) throw new Error(tr(`文档不存在：${id}`, `Document not found: ${id}`));
  return { ...summary, body: row.body };
}

/** 他人的草稿与不存在的一样处理。 */
export async function findDraft(db: Db, memberId: string, id: string): Promise<Row<"draft">> {
  const row = await db
    .selectFrom("draft")
    .selectAll()
    .where("id", "=", id)
    .where("member_id", "=", memberId)
    .executeTakeFirst();
  if (!row)
    throw new SignalError("not_found", tr(`草稿不存在：${id}`, `Draft not found: ${id}`), {
      ref: id,
    });
  return row;
}

export async function loadDrafts(
  db: Db,
  memberId: string,
  by: { id?: string | undefined; targetId?: string | undefined } = {},
): Promise<Draft[]> {
  let query = db.selectFrom("draft").selectAll().where("member_id", "=", memberId);
  if (by.id) query = query.where("id", "=", by.id);
  if (by.targetId) query = query.where("target_id", "=", by.targetId);
  const rows = await query.orderBy("updated_at", "desc").orderBy("id").execute();
  const targets = (kind: Draft["kind"]) =>
    rows.flatMap((d) => (d.kind === kind && d.target_id ? [d.target_id] : []));
  const issues = await loadIssueRefs(db, targets("comment"));
  const replied = targets("reply");
  const discussions = replied.length
    ? await db.selectFrom("discussion").selectAll().where("id", "in", replied).execute()
    : [];
  return rows.map((d) => {
    const discussion = discussions.find((item) => item.id === d.target_id);
    return {
      id: d.id,
      kind: d.kind,
      title: d.title,
      body: d.body,
      projectId: d.project_id,
      issue: issues.find((issue) => issue.id === d.target_id) ?? null,
      discussion: discussion
        ? { id: discussion.id, projectId: discussion.project_id, title: discussion.title }
        : null,
      fields: JSON.parse(d.fields),
      updatedAt: d.updated_at,
    };
  });
}

export const documentReaders: Readers<keyof typeof documentQueries> = {
  "document.list": async ({ db }, args) => {
    let query = db
      .selectFrom("document")
      .select(["id", "project_id", "title", "session_id", "edited_by", "version"])
      .select(["created_at", "updated_at", "archived_at"])
      .where("archived_at", args.archived ? "is not" : "is", null)
      .orderBy("updated_at", "desc")
      .orderBy("id", "desc")
      .limit(args.limit + 1);
    if (args.project) {
      query = query.where("project_id", "=", (await findProject(db, args.project)).id);
    }
    for (const word of args.search?.toLowerCase().split(/\s+/) ?? []) {
      const pattern = `%${word.replace(/[\\%_]/g, "\\$&")}%`;
      query = query.where(
        sql<SqlBool>`(lower(title) like ${pattern} escape '\\' or lower(body) like ${pattern} escape '\\')`,
      );
    }
    if (args.cursor) {
      const [at = "", id = ""] = decodeCursor(args.cursor, ["string", "string"]).map(String);
      query = query.where((eb) =>
        eb.or([eb("updated_at", "<", at), eb.and([eb("updated_at", "=", at), eb("id", "<", id)])]),
      );
    }
    const rows = await query.execute();
    const items = await toSummaries(db, rows.slice(0, args.limit));
    const last = rows.length > args.limit ? items.at(-1) : undefined;
    return { items, nextCursor: last ? encodeCursor([last.updatedAt, last.id]) : null };
  },
  "document.get": ({ db }, args) => loadDocument(db, args.document),
  "draft.list": async ({ db, me }, args) => {
    const targetId = args.issue ? (await findIssue(db, args.issue)).id : args.discussion;
    return loadDrafts(db, me.id, { targetId });
  },
};
