import { z } from "zod";
import { type Definition, DiscussionKey, define, IssueKey, MemberKey } from "./define.ts";
import { DiscussionRef } from "./discussion.ts";
import { tr } from "./locale.ts";
import { IssueRef } from "./types.ts";

const topic = { issue: IssueKey.optional(), discussion: DiscussionKey.optional() };
const oneTopic = (t: { issue?: string | undefined; discussion?: string | undefined }) =>
  (t.issue === undefined) !== (t.discussion === undefined);
const topicMessage = {
  error: () =>
    tr("issue 与 discussion 须且只能给出一个", "Give exactly one of issue and discussion"),
};

export const followOperations = {
  "follow.set": define(
    tr("关注或取消关注 Issue、讨论", "Follow or unfollow an issue or discussion"),
    z
      .object({
        ...topic,
        member: MemberKey.optional().describe(
          tr("替谁设置，不填时为本人", "Whom to set it for; yourself when omitted"),
        ),
        follow: z.boolean(),
      })
      .refine(oneTopic, topicMessage),
    z.object({ follow: z.boolean() }),
  ),
} as const satisfies Record<string, Definition>;

export const followQueries = {
  "follow.list": define(
    tr("本人关注的 Issue 和讨论", "List the issues and discussions you follow"),
    z.object({}),
    z.object({ issues: z.array(IssueRef), discussions: z.array(DiscussionRef) }),
  ),
} as const satisfies Record<string, Definition>;
