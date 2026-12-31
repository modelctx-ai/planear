import { z } from "zod";
import { CycleKey, type Definition, define, ProjectKey } from "./define.ts";
import { tr } from "./locale.ts";
import { Completion, LabelRef, MemberRef } from "./types.ts";

export const ProgressUnit = z.enum(["issues", "points"]);
export type ProgressUnit = z.infer<typeof ProgressUnit>;

export const ProgressDay = z.object({
  day: z.string(),
  total: z.number().int(),
  started: z
    .number()
    .int()
    .describe(tr("已开始的，含已完成", "Started, including the ones already done")),
  done: z.number().int(),
});
export type ProgressDay = z.infer<typeof ProgressDay>;

export const ProgressChart = z.object({
  unit: ProgressUnit,
  startsOn: z.string(),
  endsOn: z
    .string()
    .nullable()
    .describe(
      tr("项目的目标日期或周期的结束日期", "The project's target date or the cycle's end date"),
    ),
  days: z
    .array(ProgressDay)
    .describe(
      tr(
        "每日结束时的数目，到今天或结束为止。跨度很长时隔几天取一次",
        "Numbers at the end of each day, up to today or the end. Long ranges are sampled every few days",
      ),
    ),
  assignees: z.array(z.object({ member: MemberRef.nullable(), completion: Completion })),
  labels: z.array(z.object({ label: LabelRef, completion: Completion })),
});
export type ProgressChart = z.infer<typeof ProgressChart>;

export const progressQueries = {
  "progress.chart": define(
    tr(
      "项目或周期每天的总量、已开始和已完成，以及各经办人、标签的完成数。口径与完成率一致：项目只数叶子任务",
      "Daily total, started and done for a project or cycle, plus completion by assignee and label. Counted the same way as completion: a project counts leaf issues only",
    ),
    z
      .object({
        project: ProjectKey.optional(),
        cycle: CycleKey.optional().describe(
          tr("周期的 ID。与 project 只给一个", "Cycle ID. Give either this or project"),
        ),
        unit: ProgressUnit.optional().describe(
          tr(
            "默认在所属团队使用预估时为点数，否则为任务数",
            "By default points when the team uses estimates, otherwise issues",
          ),
        ),
      })
      .refine(({ project, cycle }) => (project === undefined) !== (cycle === undefined), {
        message: tr("project 与 cycle 须给出其中一个", "Give either project or cycle"),
      }),
    ProgressChart,
  ),
} as const satisfies Record<string, Definition>;
