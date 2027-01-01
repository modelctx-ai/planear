import { z } from "zod";
import { type Definition, define, Handle, MemberKey, text } from "./define.ts";
import { tr } from "./locale.ts";
import { OneTimePath } from "./results.ts";
import { Me, Member, MemberKind, Timestamp } from "./types.ts";

export const Credential = z.object({
  id: z.string(),
  memberId: z.string(),
  name: z.string(),
  createdAt: Timestamp,
  revokedAt: Timestamp.nullable(),
  login: z
    .boolean()
    .describe(tr("由密码登录产生，不是令牌", "Created by a password login rather than as a token")),
  expiresAt: Timestamp.nullable().describe(tr("令牌不过期", "Tokens do not expire")),
});
export type Credential = z.infer<typeof Credential>;

const Issued = z.object({
  credential: Credential,
  token: z
    .string()
    .nullable()
    .describe(
      tr(
        "只在此时返回。以相同幂等键重试时为空",
        "Returned only this time. Null when retrying with the same idempotency key",
      ),
    ),
});

export const memberOperations = {
  "member.create": define(
    tr("新建成员并签发首份凭据", "Create a member and issue their first credential"),
    z.object({
      handle: Handle,
      kind: MemberKind,
      name: text.optional().describe(tr("默认同 handle", "Same as handle by default")),
      scope: z
        .string()
        .default("")
        .describe(tr("工作范围说明", "Description of the member's scope of work")),
      credentialName: text
        .default("default")
        .describe(tr("首份凭据的用途", "Purpose of the first credential")),
    }),
    Issued.extend({ member: Member }),
  ),

  "member.update": define(
    tr(
      "修改显示名或工作范围，停用或重新启用。停用时撤销全部凭据，已有任务和领取不变",
      "Change a member's display name or scope, or disable or re-enable them. Disabling revokes all credentials and leaves issues and claims unchanged",
    ),
    z.object({
      member: MemberKey,
      name: text.optional(),
      scope: z.string().optional(),
      disabled: z.boolean().optional(),
      admin: z.boolean().optional().describe(tr("只能由管理员设置", "Can only be set by an admin")),
    }),
    z.object({ member: Member }),
  ),

  "member.reset_password": define(
    tr(
      "生成重设密码的链接，24 小时内可用一次。此前的链接作废",
      "Create a link for resetting a password, valid once within 24 hours. Replaces any earlier link",
    ),
    z.object({ member: MemberKey }),
    z.object({ path: OneTimePath, expiresAt: Timestamp }),
  ),

  "credential.create": define(
    tr("为成员增加一份凭据", "Add a credential for a member"),
    z.object({ member: MemberKey, name: z.string().default("").describe(tr("用途", "Purpose")) }),
    Issued,
  ),

  "credential.revoke": define(
    tr("撤销凭据，下一次请求起失效", "Revoke a credential, effective from the next request"),
    z.object({ credential: text }),
    z.object({ credential: Credential }),
  ),
} as const satisfies Record<string, Definition>;

export const memberQueries = {
  "member.me": define(tr("当前身份", "Get your own identity"), z.object({}), Me),

  "member.list": define(tr("空间成员", "List workspace members"), z.object({}), z.array(Member)),

  "credential.list": define(
    tr("凭据，不含令牌", "List credentials, without tokens"),
    z.object({ member: MemberKey.optional() }),
    z.array(Credential),
  ),
} as const satisfies Record<string, Definition>;
