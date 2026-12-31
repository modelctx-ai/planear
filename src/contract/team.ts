import { z } from "zod";
import { appearanceInput } from "./appearance.ts";
import { Cycle } from "./cycle.ts";
import { type Definition, define, deleted, MemberKey, ShortKey, TeamKey, text } from "./define.ts";
import { tr } from "./locale.ts";
import { MemberRef, TeamRef } from "./types.ts";

/** 周期自动排期。 */
export const CycleSchedule = z.object({
  weeks: z.number().int().min(1).max(8).describe(tr("每个周期几周", "Weeks in each cycle")),
  startDay: z
    .number()
    .int()
    .min(1)
    .max(7)
    .default(1)
    .describe(tr("周几开始，1 为周一", "Day of the week it starts on. 1 is Monday")),
  cooldownWeeks: z
    .number()
    .int()
    .min(0)
    .max(4)
    .default(0)
    .describe(tr("两个周期之间空几周", "Weeks between cycles")),
  upcoming: z
    .number()
    .int()
    .min(1)
    .max(15)
    .default(2)
    .describe(tr("提前排出几个周期", "How many future cycles to create")),
  collect: z
    .boolean()
    .default(false)
    .describe(
      tr(
        "开工和完成的任务没有周期时，放入当前周期",
        "Put started and completed issues without a cycle into the current one",
      ),
    ),
});
export type CycleSchedule = z.infer<typeof CycleSchedule>;

export const Team = TeamRef.extend({
  description: z.string(),
  members: z.array(MemberRef),
  currentCycle: Cycle.nullable(),
  cycleSchedule: CycleSchedule.nullable(),
  estimates: z.boolean().describe(tr("使用预估点数", "Uses estimates")),
});
export type Team = z.infer<typeof Team>;

const TeamResult = z.object({ team: Team });

export const teamOperations = {
  "team.create": define(
    tr("新建团队", "Create a team"),
    z.object({
      key: ShortKey,
      name: text,
      ...appearanceInput,
      description: z.string().default(""),
      members: z.array(MemberKey).default(["me"]),
    }),
    TeamResult,
  ),

  "team.update": define(
    tr("修改团队或增减成员", "Update a team, or add and remove members"),
    z.object({
      team: TeamKey,
      key: ShortKey.optional(),
      name: text.optional(),
      ...appearanceInput,
      description: z.string().optional(),
      estimates: z
        .boolean()
        .optional()
        .describe(
          tr(
            "关闭后只是不显示，已填的点数保留",
            "Turning it off only hides estimates and keeps the values",
          ),
        ),
      addMembers: z.array(MemberKey).default([]),
      removeMembers: z.array(MemberKey).default([]),
      cycleSchedule: CycleSchedule.nullable()
        .optional()
        .describe(
          tr(
            "自动新建周期，到期自动结束并把未完成的任务移到下一个。为空时停止，已有的周期保留",
            "Create cycles automatically, and complete each one when it ends, moving unfinished issues to the next. null stops this and keeps existing cycles",
          ),
        ),
    }),
    TeamResult,
  ),

  "team.delete": define(
    tr("删除没有项目和周期的团队", "Delete a team that has no projects or cycles"),
    z.object({ team: TeamKey }),
    deleted,
  ),
} as const satisfies Record<string, Definition>;

export const teamQueries = {
  "team.list": define(
    tr("团队、成员与当前周期", "List teams with their members and current cycle"),
    z.object({
      mine: z.boolean().default(false).describe(tr("只看我所在的团队", "Only teams I belong to")),
    }),
    z.array(Team),
  ),
} as const satisfies Record<string, Definition>;
