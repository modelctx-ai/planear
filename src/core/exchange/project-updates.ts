import {
  type ProjectUpdate,
  type projectUpdateQueries,
  SignalError,
} from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import type { Db } from "../../db/open.ts";
import { decodeCursor, encodeCursor } from "../cursor.ts";
import { sessionsById } from "../read.ts";
import type { Readers } from "../readers.ts";
import { findProject } from "../refs.ts";
import type { Row } from "../tx.ts";
import { loadReactions } from "./reactions.ts";

export async function findProjectUpdate(db: Db, id: string): Promise<Row<"project_update">> {
  const row = await db
    .selectFrom("project_update")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirst();
  if (!row)
    throw new SignalError(
      "not_found",
      tr(`项目动态不存在：${id}`, `Project update not found: ${id}`),
      { ref: id },
    );
  return row;
}

async function toProjectUpdates(db: Db, rows: Row<"project_update">[]): Promise<ProjectUpdate[]> {
  const sessions = await sessionsById(
    db,
    rows.map((row) => row.session_id),
  );
  const reactions = await loadReactions(
    db,
    rows.map((row) => row.id),
  );
  return rows.map((row) => {
    const by = sessions.get(row.session_id);
    if (!by) throw new Error(`缺少引用的记录：${row.session_id}`);
    return {
      id: row.id,
      projectId: row.project_id,
      health: row.health,
      progress: row.progress,
      body: row.body,
      by,
      reactions: reactions.get(row.id) ?? [],
      createdAt: row.created_at,
      editedAt: row.edited_at,
    };
  });
}

export async function loadProjectUpdate(db: Db, id: string): Promise<ProjectUpdate> {
  const [update] = await toProjectUpdates(db, [await findProjectUpdate(db, id)]);
  if (!update) throw new Error(tr(`项目动态不存在：${id}`, `Project update not found: ${id}`));
  return update;
}

export const projectUpdateReaders: Readers<keyof typeof projectUpdateQueries> = {
  "project_update.list": async ({ db }, args) => {
    const project = await findProject(db, args.project);
    let query = db
      .selectFrom("project_update")
      .selectAll()
      .where("project_id", "=", project.id)
      .orderBy("created_at", "desc")
      .orderBy("id", "desc")
      .limit(args.limit + 1);
    if (args.cursor) {
      const [at = "", id = ""] = decodeCursor(args.cursor, ["string", "string"]).map(String);
      query = query.where((eb) =>
        eb.or([eb("created_at", "<", at), eb.and([eb("created_at", "=", at), eb("id", "<", id)])]),
      );
    }
    const rows = await query.execute();
    const items = await toProjectUpdates(db, rows.slice(0, args.limit));
    const last = rows.length > args.limit ? items.at(-1) : undefined;
    return { items, nextCursor: last ? encodeCursor([last.createdAt, last.id]) : null };
  },
};
