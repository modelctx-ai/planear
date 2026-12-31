import { SignalError, type TextSource } from "../../contract/index.ts";
import type { ReactionTarget } from "../../db/schema.ts";
import { loadReactions } from "../read/reaction.ts";
import { type Topic, topicOf, toTextSource } from "../read/topic.ts";
import { findIssue } from "../refs.ts";
import type { Tx } from "../tx.ts";
import { findComment, placeOf } from "./comment.ts";
import type { Handlers } from "./shared/handlers.ts";
import { target } from "./shared/issue.ts";

interface ReactionPlace {
  kind: ReactionTarget;
  id: string;
  target: { projectId: string | null; issue?: { id: string; version: number } };
  source: TextSource;
}

/** 可以加表情的对象。编号和任务 ID 指任务描述，其余按 ID 查找。 */
export async function findReactionTarget(tx: Tx, ref: string): Promise<ReactionPlace> {
  const place = (
    kind: ReactionTarget,
    id: string,
    at: ReactionPlace["target"],
    topic: Partial<Topic>,
  ): ReactionPlace => ({
    kind,
    id,
    target: at,
    source: toTextSource(kind, id, topicOf(topic)),
  });
  const discussion = await tx.db
    .selectFrom("discussion")
    .select(["id", "project_id"])
    .where("id", "=", ref)
    .executeTakeFirst();
  if (discussion) {
    const topic = { discussion_id: discussion.id };
    return place("discussion", discussion.id, { projectId: discussion.project_id }, topic);
  }
  const update = await tx.db
    .selectFrom("project_update")
    .select(["id", "project_id"])
    .where("id", "=", ref)
    .executeTakeFirst();
  if (update) {
    const topic = { project_update_id: update.id };
    return place("project_update", update.id, { projectId: update.project_id }, topic);
  }
  const comment = await findComment(tx, ref).catch((error) => {
    if (error instanceof SignalError && error.code === "not_found") return null;
    throw error;
  });
  if (comment) {
    const topic =
      comment.table === "comment"
        ? { issue_id: comment.issue.id }
        : { discussion_id: comment.discussion.id };
    return place(comment.table, comment.row.id, placeOf(comment).target, topic);
  }
  const issue = await findIssue(tx.db, ref);
  return place("issue", issue.id, target(issue), { issue_id: issue.id });
}

export const reactionOps: Handlers<"reaction.set"> = {
  async "reaction.set"(tx, args) {
    const place = await findReactionTarget(tx, args.target);
    const key = { target_id: place.id, member_id: tx.member.id, emoji: args.emoji };
    const changed = args.on
      ? await tx.db
          .insertInto("reaction")
          .values({ ...key, target_kind: place.kind, created_at: tx.at })
          .onConflict((c) => c.doNothing())
          .returning("target_id")
          .execute()
      : await tx.db
          .deleteFrom("reaction")
          .where("target_id", "=", key.target_id)
          .where("member_id", "=", key.member_id)
          .where("emoji", "=", key.emoji)
          .returning("target_id")
          .execute();
    if (changed.length) {
      const payload = { source: place.source, emoji: args.emoji, on: args.on };
      await tx.emit("reaction.updated", place.target, payload);
    }
    return {
      data: async () => ({
        reactions: (await loadReactions(tx.db, [place.id])).get(place.id) ?? [],
      }),
    };
  },
};
