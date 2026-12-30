import { z } from "zod";
import { type Definition, define, MemberKey, text } from "./define.ts";
import { Member, MemberKind, Timestamp } from "./types.ts";

/** 成员与凭据，只有人能管理。规则见 docs/design/teams-and-cycles.md。 */

export const Credential = z.object({
  id: z.string(),
  memberId: z.string(),
  name: z.string(),
  createdAt: Timestamp,
  revokedAt: Timestamp.nullable(),
});
export type Credential = z.infer<typeof Credential>;

const Issued = z.object({
  credential: Credential,
  token: z.string().nullable().describe("只在此时返回。以相同幂等键重试时为空"),
});

export const peopleOperations = {
  "member.create": define(
    "新建成员并签发首份凭据",
    z.object({
      handle: text
        .regex(/^[a-z][a-z0-9_-]*$/, "handle 须以小写字母开头，只含小写字母、数字、- 和 _")
        .refine((handle) => handle !== "me", { message: "handle 不能是 me" }),
      kind: MemberKind,
      name: text.optional().describe("默认同 handle"),
      scope: z.string().default("").describe("工作范围说明"),
    }),
    Issued.extend({ member: Member }),
  ),
  "member.update": define(
    "修改显示名或工作范围，停用或重新启用。停用时撤销全部凭据，已有任务和领取不变",
    z.object({
      member: MemberKey,
      name: text.optional(),
      scope: z.string().optional(),
      disabled: z.boolean().optional(),
    }),
    z.object({ member: Member }),
  ),
  "credential.create": define(
    "为成员增加一份凭据",
    z.object({ member: MemberKey, name: z.string().default("").describe("用途") }),
    Issued,
  ),
  "credential.revoke": define(
    "撤销凭据，下一次请求起失效",
    z.object({ credential: text }),
    z.object({ credential: Credential }),
  ),
} as const satisfies Record<string, Definition>;

export const peopleQueries = {
  "credential.list": define(
    "凭据，不含令牌",
    z.object({ member: MemberKey.optional() }),
    z.array(Credential),
  ),
} as const satisfies Record<string, Definition>;
