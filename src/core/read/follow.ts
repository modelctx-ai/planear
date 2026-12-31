import type { MemberRef } from "../../contract/index.ts";
import type { Db } from "../../db/open.ts";
import type { Readers } from "./context.ts";
import { toMember } from "./member.ts";
import { topicRefs } from "./topic.ts";

export async function loadFollowers(db: Db, issueId: string): Promise<MemberRef[]> {
  const rows = await db
    .selectFrom("follow")
    .innerJoin("member", "member.id", "follow.member_id")
    .selectAll("member")
    .where("follow.issue_id", "=", issueId)
    .where("follow.following", "=", 1)
    .orderBy("member.handle")
    .execute();
  return rows.map(toMember);
}

export const followReaders: Readers<"follow.list"> = {
  "follow.list": async ({ db, me }) => {
    const rows = await db
      .selectFrom("follow")
      .select(["issue_id", "discussion_id"])
      .where("member_id", "=", me.id)
      .where("following", "=", 1)
      .execute();
    const topics = rows.map(await topicRefs(db, rows));
    return {
      issues: topics.flatMap((t) => t.issue ?? []),
      discussions: topics.flatMap((t) => t.discussion ?? []),
    };
  },
};
