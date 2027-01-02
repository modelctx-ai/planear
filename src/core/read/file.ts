import { type File, type fileQueries, SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import type { Db } from "../../db/open.ts";
import { required } from "../lookup.ts";
import type { Readers } from "./context.ts";
import { sessionsById } from "./member.ts";

export async function findFile(db: Db, id: string) {
  const row = await db
    .selectFrom("file")
    .select(["id", "name", "type", "size", "session_id", "created_at", "store"])
    .where("id", "=", id)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
  if (!row)
    throw new SignalError("not_found", tr(`文件不存在：${id}`, `File not found: ${id}`), {
      ref: id,
    });
  return row;
}

export async function loadFile(db: Db, id: string): Promise<File> {
  const row = await findFile(db, id);
  const sessions = await sessionsById(db, [row.session_id]);
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    size: row.size,
    url: `/files/${row.id}`,
    by: required(sessions, row.session_id),
    createdAt: row.created_at,
  };
}

export const fileReaders: Readers<keyof typeof fileQueries> = {
  "file.get": async ({ db }, args) => {
    const file = await loadFile(db, args.file);
    if (args.content === false) return { file, data: null };
    const { data, store } = await db
      .selectFrom("file")
      .select(["data", "store"])
      .where("id", "=", file.id)
      .executeTakeFirstOrThrow();
    // 已搬到存储中的内容由 src/files 在读事务之外补上，以免读取 S3 时占住数据库连接。
    return { file, data: store ? null : Buffer.from(data).toString("base64") };
  },
};
