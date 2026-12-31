import { type RawBuilder, type SqlBool, sql } from "kysely";
import { SignalError } from "../contract/index.ts";
import { tr } from "../contract/locale.ts";

export const encodeCursor = (values: unknown[]) =>
  Buffer.from(JSON.stringify(values)).toString("base64url");
export function decodeCursor(cursor: string, types: string[]): (string | number)[] {
  try {
    const values = JSON.parse(Buffer.from(cursor, "base64url").toString());
    if (types.length === values.length && types.every((type, i) => typeof values[i] === type)) {
      return values;
    }
  } catch {
    // 落到下方的统一错误。
  }
  throw new SignalError("invalid_input", tr("游标无效", "Invalid cursor"));
}

/** 从近到远分页时的下一页。游标是上一页末条的时间和 ID。 */
export function olderThan(column: string, cursor: string): RawBuilder<SqlBool> {
  const [at, id] = decodeCursor(cursor, ["string", "string"]);
  const time = sql.ref(column);
  return sql`(${time} < ${at} or (${time} = ${at} and id < ${id}))`;
}
