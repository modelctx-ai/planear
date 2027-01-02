import type { Db } from "../../../db/open.ts";
import type { Database } from "../../../db/schema.ts";
import type { Row, Tx } from "../../tx.ts";

export async function dropFile(tx: Tx, file: Pick<Row<"file">, "id" | "store">) {
  if (file.store) {
    // 存储中的内容在提交后由 src/files 清除，届时删除整行。
    await tx.db.updateTable("file").set({ deleted_at: tx.at }).where("id", "=", file.id).execute();
  } else {
    await tx.db.deleteFrom("file").where("id", "=", file.id).execute();
  }
}

/** 能写进附件地址的列。新增存放正文的列时加到这里，否则其中的附件会被当作没有人用。 */
const TEXTS = {
  workspace: ["guidance"],
  project: ["goal", "description", "links", "guidance", "progress"],
  issue: ["description", "acceptance", "links"],
  issue_template: ["description", "acceptance"],
  recurrence: ["description", "acceptance"],
  comment: ["body"],
  claim: ["blocked_reason", "end_note"],
  progress: ["text"],
  question: ["body", "options"],
  question_answer: ["text"],
  delivery: ["note", "evidence"],
  result_field: ["value"],
  review: ["note"],
  discussion: ["body"],
  discussion_comment: ["body"],
  project_update: ["body", "progress"],
  document: ["body"],
  milestone: ["description"],
  draft: ["body", "fields"],
  text_revision: ["body"],
  graph: ["description"],
  graph_type: ["description", "fields"],
  graph_relation: ["description"],
  graph_node: ["body"],
  graph_node_field: ["value"],
  graph_link: ["fields"],
  graph_change: ["changes"],
  // 描述改动前后的全文在事件里，历史版本由此读出。
  event: ["payload"],
} satisfies { [T in keyof Database]?: (keyof Database[T])[] };

/** 正文中引用到的附件 ID，只写了 ID 的也算。 */
export async function mentionedFiles(db: Db): Promise<Set<string>> {
  const found = new Set<string>();
  for (const [table, columns] of Object.entries(TEXTS)) {
    for (const column of columns) {
      const rows = await db
        .selectFrom(table as "comment")
        .select(`${column as "body"} as text`)
        .where(column as "body", "like", "%fil_%")
        .execute();
      for (const { text } of rows)
        for (const [id] of text.matchAll(/fil_[0-9a-f]{32}/g)) found.add(id);
    }
  }
  return found;
}
