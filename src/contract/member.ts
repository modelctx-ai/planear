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
  createdBy: z
    .string()
    .nullable()
    .describe(
      tr(
        "签发令牌的成员 ID。密码登录和命令行签发的为空",
        "ID of the member who issued the token. Null for password logins and tokens issued on the command line",
      ),
    ),
  lastUsedAt: Timestamp.nullable().describe(
    tr("最近一次使用，精确到 5 分钟", "When it was last used, to within 5 minutes"),
  ),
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
      "修改显示名或工作范围，停用或重新启用。停用时撤销全部凭据，正在做的任务退回待办，等其答复的提问改为人人可答",
      "Change a member's display name or scope, or disable or re-enable them. Disabling revokes all credentials, returns issues in progress to todo and opens questions addressed to them to everyone",
    ),
    z.object({
      member: MemberKey,
      name: text.optional(),
      scope: z.string().optional(),
      disabled: z.boolean().optional(),
      revokeIssued: z
        .boolean()
        .default(false)
        .describe(
          tr(
            "停用时一并撤销由其签发、仍在使用的 Agent 令牌",
            "When disabling, also revoke the agent tokens this member issued",
          ),
        ),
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
