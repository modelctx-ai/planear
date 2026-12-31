import { z } from "zod";
import {
  type Definition,
  date,
  define,
  deleted,
  IssueKey,
  MemberKey,
  ProjectKey,
  text,
} from "./define.ts";
import { tr } from "./locale.ts";
import { Estimate, Every, LabelRef, MemberRef, Priority, Timestamp } from "./types.ts";

export const Recurrence = z.object({
  id: z.string(),
  project: z.object({ id: z.string(), key: z.string(), name: z.string() }),
  title: z.string(),
  description: z.string(),
  acceptance: z.string(),
  priority: Priority,
  estimate: Estimate.nullable(),
  labels: z.array(LabelRef),
  assignee: MemberRef.nullable(),
  every: Every,
  nextDue: z
    .string()
    .describe(
      tr(
        "下一条任务的截止日。上一条的截止日过后新建",
        "Due date of the next issue, which is created the day after the previous one is due",
      ),
    ),
  creator: MemberRef.describe(tr("新任务的创建人", "Creator of the new issues")),
  version: z.number().int(),
  updatedAt: Timestamp,
});
export type Recurrence = z.infer<typeof Recurrence>;

const RecurrenceKey = text.describe(
  tr("定时任务 ID，见 recurrence.list", "Recurring issue ID, see recurrence.list"),
);
const RecurrenceResult = z.object({ recurrence: Recurrence });

export const recurrenceOperations = {
  "recurrence.create": define(
    tr(
      "让一条 Issue 定时重复。它是第一条，以后每到上一条截止日的次日，按它现在的内容新建下一条",
      "Make an issue recur. It becomes the first one. The day after each one is due, the next is created with its current content",
    ),
    z.object({
      issue: IssueKey,
      every: Every,
      firstDue: date
        .optional()
        .describe(
          tr(
            "这一条的截止日，默认用它已有的，没有则为今天",
            "Due date of this issue. Defaults to the one it has, or today",
          ),
        ),
    }),
    RecurrenceResult,
  ),

  "recurrence.update": define(
    tr(
      "修改以后新建的内容或周期，不影响已建的 Issue",
      "Change the content or schedule of future issues. Existing issues are not affected",
    ),
    z.object({
      recurrence: RecurrenceKey,
      version: z.number().int(),
      title: text.optional(),
      description: z.string().optional(),
      acceptance: z.string().optional(),
      priority: Priority.optional(),
      estimate: Estimate.nullable().optional(),
      labels: z
        .array(z.string())
        .optional()
        .describe(tr("标签 ID，整体替换", "Label IDs, replacing the whole list")),
      assignee: MemberKey.nullable().optional(),
      every: Every.optional(),
      nextDue: date
        .optional()
        .describe(tr("以后各次从这一天起算", "Later due dates are counted from this day")),
    }),
    RecurrenceResult,
  ),

  "recurrence.delete": define(
    tr("停止重复，已建的 Issue 保留", "Stop recurring. Existing issues are kept"),
    z.object({ recurrence: RecurrenceKey }),
    deleted,
  ),
} as const satisfies Record<string, Definition>;

export const recurrenceQueries = {
  "recurrence.list": define(
    tr("定时任务，按下次截止日排列", "List recurring issues by next due date"),
    z.object({ project: ProjectKey.optional() }),
    z.array(Recurrence),
  ),
} as const satisfies Record<string, Definition>;
