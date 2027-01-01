import { z } from "zod";
import { tr } from "./locale.ts";

export const after = z
  .number()
  .int()
  .default(0)
  .describe(tr("只返回此位置之后的内容", "Only return content after this position"));

export interface Definition<I extends z.ZodType = z.ZodType, O extends z.ZodType = z.ZodType> {
  summary: string;
  input: I;
  output: O;
}

export const define = <I extends z.ZodType, O extends z.ZodType>(
  summary: string,
  input: I,
  output: O,
): Definition<I, O> => ({ summary, input, output });

export const text = z.string().trim().min(1);
export const Body = text.describe(
  tr("Markdown。写 @handle 会提醒对方", "Markdown. Write @handle to notify someone"),
);
export const IssueKey = text.describe(
  tr("Issue 的 ID 或编号，如 WEB-42", "Issue ID or identifier, e.g. WEB-42"),
);
export const ProjectKey = text.describe(
  tr(
    "项目的 ID、短码（如 WEB），或它绑定的代码仓库的远端地址",
    "Project ID, key (e.g. WEB), or the remote URL of a repository linked to it",
  ),
);
export const MemberKey = text.describe(
  tr('成员的 ID、@handle，或 "me"', 'Member ID, @handle, or "me"'),
);
export const StatusKey = text.describe(
  tr("状态 ID，或该项目内的状态名称", "Status ID, or a status name in the project"),
);
export const LabelKey = text.describe(
  tr(
    "标签 ID，或「组/名称」，如 模块/前端。没有组的只写名称",
    "Label ID, or group/name, e.g. Area/Frontend. Just the name when it has no group",
  ),
);
export const TeamKey = text.describe(tr("团队的 ID 或短码，如 FE", "Team ID or key, e.g. FE"));
export const MilestoneKey = text.describe(
  tr("里程碑 ID，或该项目内的里程碑名称", "Milestone ID, or a milestone name in the project"),
);
export const CycleKey = text.describe(
  tr(
    '周期 ID、团队内的编号，或 "current" 表示当前周期',
    'Cycle ID, number within the team, or "current" for the current cycle',
  ),
);
export const ClaimKey = text.describe(
  tr(
    "领取 ID，即领取响应或 claim.mine 中的 claim.id",
    "Claim ID: claim.id from the claim response or claim.mine",
  ),
);
export const DraftKey = text
  .optional()
  .describe(
    tr("由哪份草稿发出，成功后一并删除它", "The draft this is sent from. It is deleted on success"),
  );

export const DiscussionKey = text.describe(tr("讨论 ID", "Discussion ID"));

/** 成员的登录名，不带 @。 */
export const Handle = text
  .regex(/^[a-z][a-z0-9_-]*$/, {
    error: () =>
      tr(
        "handle 须以小写字母开头，只含小写字母、数字、- 和 _",
        "A handle must start with a lowercase letter and contain only lowercase letters, digits, - and _",
      ),
  })
  .refine((handle) => handle !== "me", {
    error: () => tr("handle 不能是 me", "A handle cannot be me"),
  });

export const date = z.iso.date();
/** 项目与团队的短码。 */
export const ShortKey = z.string().regex(/^[A-Z][A-Z0-9]{0,9}$/, {
  error: () =>
    tr(
      "短码为 1–10 位大写字母或数字，以字母开头",
      "A key is 1–10 uppercase letters or digits, starting with a letter",
    ),
});
/** 结果字段名。 */
export const FieldName = text.max(64);
export const deleted = z.object({ id: z.string() });

export const page = {
  limit: z.number().int().min(1).max(200).default(50),
  cursor: z.string().optional(),
};
