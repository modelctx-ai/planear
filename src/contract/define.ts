import { z } from "zod";
import { tr } from "./locale.ts";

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
  tr("项目的 ID 或短码，如 WEB", "Project ID or key, e.g. WEB"),
);
export const MemberKey = text.describe(
  tr('成员的 ID、@handle，或 "me"', 'Member ID, @handle, or "me"'),
);
export const StatusKey = text.describe(
  tr("状态 ID，或该项目内的状态名称", "Status ID, or a status name in the project"),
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
export const DraftKey = text
  .optional()
  .describe(
    tr("由哪份草稿发出，成功后一并删除它", "The draft this is sent from. It is deleted on success"),
  );

export const page = {
  limit: z.number().int().min(1).max(200).default(50),
  cursor: z.string().optional(),
};
