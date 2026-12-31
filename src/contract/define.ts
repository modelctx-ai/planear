import { z } from "zod";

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
export const Body = text.describe("Markdown。写 @handle 会提醒对方");
export const IssueKey = text.describe("Issue 的 ID 或编号，如 WEB-42");
export const ProjectKey = text.describe("项目的 ID 或短码，如 WEB");
export const MemberKey = text.describe('成员的 ID、@handle，或 "me"');
export const StatusKey = text.describe("状态 ID，或该项目内的状态名称");
export const TeamKey = text.describe("团队的 ID 或短码，如 FE");
export const MilestoneKey = text.describe("里程碑 ID，或该项目内的里程碑名称");
export const CycleKey = text.describe('周期 ID、团队内的编号，或 "current" 表示当前周期');
export const DraftKey = text.optional().describe("由哪份草稿发出，成功后一并删除它");

export const page = {
  limit: z.number().int().min(1).max(200).default(50),
  cursor: z.string().optional(),
};
