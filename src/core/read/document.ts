import { type SqlBool, sql } from "kysely";
import { type Document, type DocumentSummary, SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import type { Db } from "../../db/open.ts";
import { encodeCursor, olderThan } from "../cursor.ts";
import { required } from "../lookup.ts";
import { findProject } from "../refs.ts";
import type { Row } from "../tx.ts";
import type { Readers } from "./context.ts";
import { sessionsById } from "./member.ts";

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
  return rows.map((d) => ({
    id: d.id,
    projectId: d.project_id,
    title: d.title,
    by: required(sessions, d.session_id),
    editedBy: required(sessions, d.edited_by),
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

export const documentReaders: Readers<"document.list" | "document.get"> = {
  "document.list": async ({ db }, args) => {
    let query = db
      .selectFrom("document")
      .select(["id", "project_id", "title", "session_id", "edited_by", "version"])
      .select(["created_at", "updated_at", "archived_at"])
      .where("archived_at", args.archived ? "is not" : "is", null)
      // 随项目删除的不列，恢复项目后照旧。
      .where((eb) =>
        eb.or([
          eb("project_id", "is", null),
          eb(
            "project_id",
            "not in",
            eb.selectFrom("project").select("id").where("deleted_at", "is not", null),
          ),
        ]),
      )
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
    if (args.cursor) query = query.where(olderThan("updated_at", args.cursor));
    const rows = await query.execute();
    const items = await toSummaries(db, rows.slice(0, args.limit));
    const last = rows.length > args.limit ? items.at(-1) : undefined;
    return { items, nextCursor: last ? encodeCursor([last.updatedAt, last.id]) : null };
  },

  "document.get": ({ db }, args) => loadDocument(db, args.document),
};
