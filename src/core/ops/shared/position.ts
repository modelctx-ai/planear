import type { IssueRow } from "../../refs.ts";
import type { Tx } from "../../tx.ts";

/** 新任务排在最后。 */
export async function lastPosition(tx: Tx): Promise<number> {
  const row = await tx.db
    .selectFrom("issue")
    .select((eb) => eb.fn.max("position").as("position"))
    .executeTakeFirst();
  return Number(row?.position ?? 0) + 1;
}

export async function neighborOf(
  tx: Tx,
  anchor: IssueRow,
  side: "before" | "after",
  movingId: string,
) {
  const [operator, direction] =
    side === "before" ? (["<", "desc"] as const) : ([">", "asc"] as const);
  const row = await tx.db
    .selectFrom("issue")
    .select("position")
    .where("position", operator, anchor.position)
    .where("id", "<>", movingId)
    .orderBy("position", direction)
    .limit(1)
    .executeTakeFirst();
  return row?.position ?? anchor.position + (side === "before" ? -2 : 2);
}

/** 相邻两条之间已容不下新的浮点数时，全部重新编号。 */
export async function spreadPositions(tx: Tx) {
  const rows = await tx.db.selectFrom("issue").select("id").orderBy("position").execute();
  for (const [index, { id }] of rows.entries()) {
    await tx.db
      .updateTable("issue")
      .set({ position: index + 1 })
      .where("id", "=", id)
      .execute();
  }
}
