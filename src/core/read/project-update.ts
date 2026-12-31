import {
  type ProjectUpdate,
  type projectUpdateQueries,
  SignalError,
} from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import type { Db } from "../../db/open.ts";
import { encodeCursor, olderThan } from "../cursor.ts";
import { required } from "../lookup.ts";
import { findProject } from "../refs.ts";
import type { Row } from "../tx.ts";
import type { Readers } from "./context.ts";
import { sessionsById } from "./member.ts";
import { loadReactions } from "./reaction.ts";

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
  return rows.map((row) => ({
    id: row.id,
    projectId: row.project_id,
    health: row.health,
    progress: row.progress,
    body: row.body,
    by: required(sessions, row.session_id),
    reactions: reactions.get(row.id) ?? [],
    createdAt: row.created_at,
    editedAt: row.edited_at,
  }));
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
    if (args.cursor) query = query.where(olderThan("created_at", args.cursor));
    const rows = await query.execute();
    const items = await toProjectUpdates(db, rows.slice(0, args.limit));
    const last = rows.length > args.limit ? items.at(-1) : undefined;
    return { items, nextCursor: last ? encodeCursor([last.createdAt, last.id]) : null };
  },
};
