import { MAX_FILE_BYTES, SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import { findFile, loadFile } from "../read/file.ts";
import { newId, type Tx } from "../tx.ts";
import { dropFile } from "./shared/file.ts";
import type { Handlers } from "./shared/handlers.ts";
import { requireAuthor } from "./shared/text.ts";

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
    await dropFile(tx, file);
    return { data: async () => ({ id: file.id }) };
  },
};
