import { z } from "zod";
import { type Definition, define } from "./define.ts";
import { Filter } from "./filter.ts";
import { tr } from "./locale.ts";
import { Blocker, Completion, IssueRef, Project } from "./types.ts";

export const Count = z.object({
  count: z.number().int(),
  filter: Filter.describe(
    tr(
      "用它查询 issue.list 即得到同一口径的明细",
      "Query issue.list with this to get the matching issues",
    ),
  ),
});
export type Count = z.infer<typeof Count>;

const attention = {
  awaitingAnswer: Count.describe(tr("等你答复", "Awaiting your answer")),
  pendingReview: Count.describe(
    tr("待验收，提问都已答复", "Awaiting review, with every question answered"),
  ),
  unattended: Count.describe(tr("未接手", "Unattended")),
  stalled: Count.describe(tr("停滞", "Stalled")),
  blocked: Count.describe(tr("被阻塞", "Blocked")),
};

export const ProjectOverview = z.object({
  project: Project,
  ...attention,
  changes: z
    .object({ completed: z.number().int(), added: z.number().int(), canceled: z.number().int() })
    .nullable()
    .describe(
      tr(
        "since 之后完成、新增和取消的叶子数，未给出 since 时为空",
        "Number of leaf issues done, added and canceled after since. Null when since is not given",
      ),
    ),
});
export type ProjectOverview = z.infer<typeof ProjectOverview>;

export const overviewQueries = {
  overview: define(
    tr(
      "总览：需要处理的事项与各项目进度",
      "Overview: what needs attention, and the progress of each project",
    ),
    z.object({
      since: z.iso.datetime().optional().describe(tr("上次查看的时间", "Time of your last check")),
    }),
    z.object({
      ...attention,
      blockers: z
        .array(Blocker.omit({ reason: true }).extend({ blocks: z.array(IssueRef) }))
        .describe(
          tr(
            "直接卡住别人的任务，卡住最多的在前",
            "Issues that directly block others, those blocking the most first",
          ),
        ),
      completion: Completion.describe(
        tr("全部项目合并后的完成数", "Completion across all projects"),
      ),
      projects: z.array(ProjectOverview),
    }),
  ),
} as const satisfies Record<string, Definition>;
