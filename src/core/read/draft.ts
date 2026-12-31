import { type Draft, SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import type { Db } from "../../db/open.ts";
import { findIssue } from "../refs.ts";
import type { Row } from "../tx.ts";
import type { Readers } from "./context.ts";
import { loadIssueRefs } from "./issue-ref.ts";

/** 他人的草稿与不存在的一样处理。 */
export async function findDraft(db: Db, memberId: string, id: string): Promise<Row<"draft">> {
  const row = await db
    .selectFrom("draft")
    .selectAll()
    .where("id", "=", id)
    .where("member_id", "=", memberId)
    .executeTakeFirst();
  if (!row)
    throw new SignalError("not_found", tr(`草稿不存在：${id}`, `Draft not found: ${id}`), {
      ref: id,
    });
  return row;
}

export async function loadDrafts(
  db: Db,
  memberId: string,
  by: { id?: string | undefined; targetId?: string | undefined } = {},
): Promise<Draft[]> {
  let query = db.selectFrom("draft").selectAll().where("member_id", "=", memberId);
  if (by.id) query = query.where("id", "=", by.id);
  if (by.targetId) query = query.where("target_id", "=", by.targetId);
  const rows = await query.orderBy("updated_at", "desc").orderBy("id").execute();
  const targets = (kind: Draft["kind"]) =>
    rows.flatMap((d) => (d.kind === kind && d.target_id ? [d.target_id] : []));
  const issues = await loadIssueRefs(db, targets("comment"));
  const replied = targets("reply");
  const discussions = replied.length
    ? await db.selectFrom("discussion").selectAll().where("id", "in", replied).execute()
    : [];
  return rows.map((d) => {
    const discussion = discussions.find((item) => item.id === d.target_id);
    return {
      id: d.id,
      kind: d.kind,
      title: d.title,
      body: d.body,
      projectId: d.project_id,
      issue: issues.find((issue) => issue.id === d.target_id) ?? null,
      discussion: discussion
        ? { id: discussion.id, projectId: discussion.project_id, title: discussion.title }
        : null,
      fields: JSON.parse(d.fields),
      updatedAt: d.updated_at,
    };
  });
}

export const draftReaders: Readers<"draft.list"> = {
  "draft.list": async ({ db, me }, args) => {
    const targetId = args.issue ? (await findIssue(db, args.issue)).id : args.discussion;
    return loadDrafts(db, me.id, { targetId });
  },
};
