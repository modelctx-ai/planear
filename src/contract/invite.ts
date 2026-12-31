import { z } from "zod";
import { type Definition, define, TeamKey, text } from "./define.ts";
import { tr } from "./locale.ts";
import { OneTimePath } from "./results.ts";
import { MemberRef, TeamRef, Timestamp } from "./types.ts";

export const Invite = z.object({
  id: z.string(),
  teams: z.array(TeamRef),
  createdBy: MemberRef,
  createdAt: Timestamp,
  expiresAt: Timestamp,
});
export type Invite = z.infer<typeof Invite>;

export const inviteOperations = {
  "invite.create": define(
    tr(
      "生成邀请链接。7 天内持有链接的人都能注册并加入这些团队",
      "Create an invite link. For 7 days, anyone with the link can sign up and join these teams",
    ),
    z.object({ teams: z.array(TeamKey).default([]) }),
    z.object({ invite: Invite, path: OneTimePath }),
  ),

  "invite.revoke": define(
    tr(
      "撤销邀请，链接立即失效。已加入的人不受影响",
      "Revoke an invite link. People who already joined are unaffected",
    ),
    z.object({ invite: text }),
    z.object({ id: z.string() }),
  ),

  "invite.accept": define(
    tr("以当前账号加入邀请中的团队", "Join the teams of an invite with your current account"),
    z.object({ token: text.describe(tr("链接中 # 之后的部分", "The part of the link after #")) }),
    z.object({ teams: z.array(TeamRef) }),
  ),
} as const satisfies Record<string, Definition>;

export const inviteQueries = {
  "invite.list": define(
    tr("仍有效的邀请，不含链接", "List active invites, without their links"),
    z.object({}),
    z.array(Invite),
  ),
} as const satisfies Record<string, Definition>;
