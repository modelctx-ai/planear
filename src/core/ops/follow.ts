import { findDiscussion } from "../read/discussion.ts";
import { findActiveMember, findIssue, findMember } from "../refs.ts";
import type { Handlers } from "./shared/handlers.ts";

export const followOps: Handlers<"follow.set"> = {
  async "follow.set"(tx, args) {
    const topic = args.issue
      ? { issue_id: (await findIssue(tx.db, args.issue)).id, discussion_id: null }
      : {
          issue_id: null,
          discussion_id: (await findDiscussion(tx.db, args.discussion ?? "")).id,
        };
    const find = args.follow ? findActiveMember : findMember;
    const member = await find(tx.db, args.member ?? "me", tx.member);
    await tx.db
      .deleteFrom("follow")
      .where("member_id", "=", member.id)
      .where((eb) =>
        eb.or([eb("issue_id", "=", topic.issue_id), eb("discussion_id", "=", topic.discussion_id)]),
      )
      .execute();
    await tx.db
      .insertInto("follow")
      .values({ ...topic, member_id: member.id, following: args.follow ? 1 : 0 })
      .execute();
    return { data: async () => ({ follow: args.follow }) };
  },
};
