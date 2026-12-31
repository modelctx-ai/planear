import { SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import { findDiscussion } from "../read/discussion.ts";
import { findDraft, loadDrafts } from "../read/draft.ts";
import { findIssue, findProject } from "../refs.ts";
import { newId } from "../tx.ts";
import type { Handlers } from "./shared/handlers.ts";

export const draftOps: Handlers<"draft.save" | "draft.delete"> = {
  async "draft.save"(tx, args) {
    const project = args.project ? await findProject(tx.db, args.project) : null;
    const target = args.issue
      ? await findIssue(tx.db, args.issue)
      : args.discussion
        ? await findDiscussion(tx.db, args.discussion)
        : null;
    // 对同一对象只留一份，再次保存即更新它。
    const existing = args.draft
      ? await findDraft(tx.db, tx.member.id, args.draft)
      : target &&
        (await tx.db
          .selectFrom("draft")
          .selectAll()
          .where("member_id", "=", tx.member.id)
          .where("target_id", "=", target.id)
          .executeTakeFirst());
    if (existing && (existing.kind !== args.kind || existing.target_id !== (target?.id ?? null))) {
      throw new SignalError(
        "invalid_input",
        tr("不能改变草稿的类型或对象", "The kind or target of a draft cannot be changed"),
      );
    }
    const id = existing?.id ?? newId("drf");
    const content = {
      project_id: project?.id ?? null,
      title: args.title,
      body: args.body,
      fields: JSON.stringify(args.fields),
      updated_at: tx.at,
    };
    if (existing) await tx.db.updateTable("draft").set(content).where("id", "=", id).execute();
    else {
      await tx.db
        .insertInto("draft")
        .values({
          id,
          member_id: tx.member.id,
          kind: args.kind,
          target_id: target?.id ?? null,
          ...content,
        })
        .execute();
    }
    return {
      data: async () => {
        const [draft] = await loadDrafts(tx.db, tx.member.id, { id });
        if (!draft) throw new Error(tr(`草稿不存在：${id}`, `Draft not found: ${id}`));
        return { draft };
      },
    };
  },

  async "draft.delete"(tx, args) {
    const { id } = await findDraft(tx.db, tx.member.id, args.draft);
    await tx.db.deleteFrom("draft").where("id", "=", id).execute();
    return { data: async () => ({ id }) };
  },
};
