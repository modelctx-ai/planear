import { z } from "zod";
import { CycleKey, type Definition, date, define, deleted, TeamKey, text } from "./define.ts";
import { tr } from "./locale.ts";
import { Completion, CycleRef, Timestamp } from "./types.ts";

export const Cycle = CycleRef.extend({
  teamId: z.string(),
  startsOn: z.string(),
  endsOn: z.string(),
  state: z
    .enum(["closed", "current", "upcoming"])
    .describe(
      tr(
        "current 为最早的未结束周期，与日期无关",
        "current is the earliest open cycle, regardless of dates",
      ),
    ),
  completion: Completion.describe(
    tr(
      "其中全部未取消的任务，未完成就归档的不算；已结束的为结束时的数目",
      "All issues in it that are not canceled, leaving out ones archived before they were done. For a completed cycle, the numbers when it was completed",
    ),
  ),
  closedAt: Timestamp.nullable(),
});
export type Cycle = z.infer<typeof Cycle>;
const CycleResult = z.object({ cycle: Cycle });
const cycleTarget = {
  team: TeamKey.optional().describe(
    tr(
      "用编号或 current 指定周期时必填",
      "Required when the cycle is given by number or as current",
    ),
  ),
  cycle: CycleKey,
};

export const cycleOperations = {
  "cycle.create": define(
    tr("为团队新建周期", "Create a cycle for a team"),
    z.object({
      team: TeamKey,
      name: text.optional(),
      startsOn: date
        .optional()
        .describe(
          tr(
            "默认接在最后一个周期之后，没有则为今天",
            "By default follows the last cycle, or today when there is none",
          ),
        ),
      endsOn: date
        .optional()
        .describe(
          tr(
            "含当日。默认与上一个周期等长，没有则为两周",
            "Inclusive. By default as long as the previous cycle, or two weeks when there is none",
          ),
        ),
    }),
    CycleResult,
  ),

  "cycle.update": define(
    tr("修改未结束周期的名称或日期", "Change the name or dates of an open cycle"),
    z.object({
      ...cycleTarget,
      name: text.nullable().optional(),
      startsOn: date.optional(),
      endsOn: date.optional(),
    }),
    CycleResult,
  ),

  "cycle.close": define(
    tr(
      "结束当前周期，把未完成的任务移到下一个周期",
      "Complete the current cycle and move unfinished issues to the next one",
    ),
    z.object({
      ...cycleTarget,
      moveTo: CycleKey.nullable()
        .optional()
        .describe(
          tr(
            "未完成任务的去处，默认下一个周期；为空时只移出",
            "Where unfinished issues go. The next cycle by default. When null, they are only removed from this one",
          ),
        ),
    }),
    CycleResult.extend({ moved: z.number().int() }),
  ),

  "cycle.delete": define(
    tr("删除未结束的周期，任务保留", "Delete an open cycle, keeping its issues"),
    z.object(cycleTarget),
    deleted,
  ),
} as const satisfies Record<string, Definition>;

export const cycleQueries = {
  "cycle.list": define(
    tr("团队的周期，按次序", "List the cycles of a team, in order"),
    z.object({ team: TeamKey }),
    z.array(Cycle),
  ),

  "cycle.get": define(tr("周期进度", "Get the progress of a cycle"), z.object(cycleTarget), Cycle),
} as const satisfies Record<string, Definition>;
