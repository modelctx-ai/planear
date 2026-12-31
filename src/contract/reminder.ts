import { z } from "zod";
import { type Definition, define, IssueKey } from "./define.ts";
import { tr } from "./locale.ts";
import { IssueRef, Timestamp } from "./types.ts";

export const Reminder = z.object({ issue: IssueRef, at: Timestamp });
export type Reminder = z.infer<typeof Reminder>;

export const reminderOperations = {
  "reminder.set": define(
    tr(
      "到时间在本人的收件箱提醒这条 Issue，每条只留最近设的一个",
      "Remind yourself about an issue in your inbox at a given time. Each issue keeps only the latest reminder",
    ),
    z.object({
      issues: z.array(IssueKey).min(1).max(200),
      at: z.iso
        .datetime({ offset: true })
        .nullable()
        .describe(
          tr(
            "须带时区，如 2027-01-01T09:00:00+08:00。为空时取消",
            "With an offset, such as 2027-01-01T09:00:00+08:00. null to cancel",
          ),
        ),
    }),
    z.object({ reminders: z.array(Reminder) }),
  ),
} as const satisfies Record<string, Definition>;

export const reminderQueries = {
  "reminder.list": define(
    tr("本人还没到时间的提醒", "List your pending reminders"),
    z.object({}),
    z.array(Reminder),
  ),
} as const satisfies Record<string, Definition>;
