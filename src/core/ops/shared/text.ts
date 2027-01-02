import { SignalError } from "../../../contract/index.ts";
import { tr } from "../../../contract/locale.ts";
import type { Tx } from "../../tx.ts";

/** 编辑前保留原文，供 text.revisions 读取。 */
export async function keepRevision(tx: Tx, targetId: string, title: string | null, body: string) {
  const last = await tx.db
    .selectFrom("text_revision")
    .select((eb) => eb.fn.max("number").as("number"))
    .where("target_id", "=", targetId)
    .executeTakeFirst();
  await tx.db
    .insertInto("text_revision")
    .values({
      target_id: targetId,
      number: Number(last?.number ?? 0) + 1,
      title,
      body,
      replaced_at: tx.at,
    })
    .execute();
}

export async function requireAuthor(tx: Tx, sessionId: string) {
  const author = await tx.db
    .selectFrom("session")
    .select("member_id")
    .where("id", "=", sessionId)
    .executeTakeFirstOrThrow();
  if (author.member_id !== tx.member.id) {
    throw new SignalError(
      "not_allowed",
      tr("只有作者能编辑或删除", "Only the author can edit or delete this"),
      { ownerId: author.member_id },
    );
  }
}

/** 删除一处正文时，一并删去它的旧文、表情、引用和送达他人的消息。 */
export async function eraseText(tx: Tx, id: string) {
  await tx.db.deleteFrom("text_revision").where("target_id", "=", id).execute();
  await tx.db.deleteFrom("reaction").where("target_id", "=", id).execute();
  await tx.db.deleteFrom("issue_reference").where("source_id", "=", id).execute();
  await tx.db.deleteFrom("node_reference").where("source_id", "=", id).execute();
  await tx.db.deleteFrom("inbox_item").where("source_id", "=", id).execute();
}

/** 内容发出后删除它的草稿。草稿可能已在别处删掉，不算错误。 */
export async function spendDraft(tx: Tx, id: string | undefined) {
  if (!id) return;
  await tx.db
    .deleteFrom("draft")
    .where("id", "=", id)
    .where("member_id", "=", tx.member.id)
    .execute();
}
