import { type File, type fileQueries, MAX_FILE_BYTES, SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import type { Db } from "../../db/open.ts";
import { sessionsById } from "../read.ts";
import type { Readers } from "../readers.ts";
import { newId, type Tx } from "../tx.ts";
import { type Handlers, requireAuthor } from "./shared.ts";

async function findFile(db: Db, id: string) {
  const row = await db
    .selectFrom("file")
    .select(["id", "name", "type", "size", "session_id", "created_at"])
    .where("id", "=", id)
    .executeTakeFirst();
  if (!row)
    throw new SignalError("not_found", tr(`文件不存在：${id}`, `File not found: ${id}`), {
      ref: id,
    });
  return row;
}

async function loadFile(db: Db, id: string): Promise<File> {
  const row = await findFile(db, id);
  const by = (await sessionsById(db, [row.session_id])).get(row.session_id);
  if (!by) throw new Error(`缺少引用的记录：${row.session_id}`);
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    size: row.size,
    url: `/files/${row.id}`,
    by,
    createdAt: row.created_at,
  };
}

export const fileOps: Handlers<"file.create" | "file.delete"> = {
  async "file.create"(tx: Tx, args) {
    const data = Buffer.from(args.data, "base64");
    if (!data.length)
      throw new SignalError(
        "invalid_input",
        tr("文件为空，或内容不是 base64", "The file is empty, or its content is not base64"),
      );
    if (data.length > MAX_FILE_BYTES)
      throw new SignalError("invalid_input", tr("文件超过 20 MB", "The file is larger than 20 MB"));
    const id = newId("fil");
    await tx.db
      .insertInto("file")
      .values({
        id,
        name: args.name,
        type: args.type.toLowerCase(),
        size: data.length,
        data,
        session_id: tx.session.id,
        created_at: tx.at,
      })
      .execute();
    return { data: async () => ({ file: await loadFile(tx.db, id) }) };
  },

  async "file.delete"(tx, args) {
    const file = await findFile(tx.db, args.file);
    await requireAuthor(tx, file.session_id);
    await tx.db.deleteFrom("file").where("id", "=", file.id).execute();
    return { data: async () => ({ id: file.id }) };
  },
};

export const fileReaders: Readers<keyof typeof fileQueries> = {
  "file.get": async ({ db }, args) => {
    const file = await loadFile(db, args.file);
    const { data } = await db
      .selectFrom("file")
      .select("data")
      .where("id", "=", file.id)
      .executeTakeFirstOrThrow();
    return { file, data: Buffer.from(data).toString("base64") };
  },
};
