import type { Reaction } from "../../contract/index.ts";
import type { Db } from "../../db/open.ts";
import { toMember } from "./member.ts";

/** 各对象的表情，先加的在前。没有表情的对象不在其中。 */
export async function loadReactions(db: Db, targetIds: string[]): Promise<Map<string, Reaction[]>> {
  const byTarget = new Map<string, Reaction[]>();
  if (!targetIds.length) return byTarget;
  const rows = await db
    .selectFrom("reaction")
    .innerJoin("member", "member.id", "reaction.member_id")
    .selectAll("member")
    .select(["reaction.target_id", "reaction.emoji"])
    .where("reaction.target_id", "in", targetIds)
    .orderBy("reaction.created_at")
    .orderBy("member.handle")
    .execute();
  for (const row of rows) {
    const reactions = byTarget.get(row.target_id) ?? [];
    byTarget.set(row.target_id, reactions);
    const same = reactions.find((reaction) => reaction.emoji === row.emoji);
    if (same) same.members.push(toMember(row));
    else reactions.push({ emoji: row.emoji, members: [toMember(row)] });
  }
  return byTarget;
}
