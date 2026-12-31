import { z } from "zod";
import { type Definition, define, text } from "./define.ts";
import { Filter } from "./filter.ts";
import { tr } from "./locale.ts";

export const GroupField = z.enum([
  "project",
  "phase",
  "status",
  "assignee",
  "priority",
  "label",
  "label_group",
  "milestone",
  "cycle",
  "team",
]);
export const GroupBy = z
  .object({
    field: GroupField,
    labelGroup: text.optional().describe(tr("标签组的 ID 或名称", "Label group ID or name")),
  })
  .refine((g) => (g.field === "label_group") === (g.labelGroup !== undefined), {
    error: () =>
      tr(
        "按标签组分组时须给出 labelGroup，其他情况不能给出",
        "labelGroup is required when grouping by label group and not allowed otherwise",
      ),
  });
export type GroupBy = z.infer<typeof GroupBy>;

export const IssueGroup = z.object({
  key: z
    .string()
    .nullable()
    .describe(tr("分组值，未指派或无标签时为空", "Group value. Null when unassigned or unlabeled")),
  name: z.string(),
  count: z.number().int(),
  points: z
    .number()
    .int()
    .describe(
      tr(
        "预估点数之和，只计所属团队使用预估的",
        "Sum of estimates, counting only issues whose team uses them",
      ),
    ),
});
export type IssueGroup = z.infer<typeof IssueGroup>;

export const issueGroupQueries = {
  "issue.groups": define(
    tr(
      "按条件分组计数。多值标签可使同一 Issue 计入多组。points 只计开启预估的团队",
      "Count issues by group. An issue with several labels can count in several groups. points covers only teams that use estimates",
    ),
    z.object({ filter: Filter.optional(), groupBy: GroupBy }),
    z.object({
      groups: z.array(IssueGroup),
      total: z.number().int().describe(tr("唯一 Issue 数", "Number of unique issues")),
    }),
  ),
} as const satisfies Record<string, Definition>;
