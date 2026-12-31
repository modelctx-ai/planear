import { z } from "zod";
import { type Definition, define, IssueKey, MemberKey, ProjectKey, page, text } from "./define.ts";
import { HistoryEntry, LISTED_EVENTS, ViewChange } from "./events.ts";
import { tr } from "./locale.ts";
import { Issue } from "./types.ts";

export const EventTypes = z
  .array(z.enum(LISTED_EVENTS))
  .min(1)
  .describe(tr("只返回这些类型", "Only return these types"));

export const feedQueries = {
  "event.list": define(
    tr(
      "按发生顺序读取操作事件。不给 after 时只返回当前位置",
      "Read events in order. Without after, only the current position is returned",
    ),
    z.object({
      after: z
        .number()
        .int()
        .min(0)
        .optional()
        .describe(
          tr(
            "只返回此位置之后的事件，0 为从头",
            "Only return events after this position. 0 starts from the beginning",
          ),
        ),
      issue: IssueKey.optional(),
      project: ProjectKey.optional(),
      member: MemberKey.optional().describe(
        tr("只返回该成员的操作", "Only return actions of this member"),
      ),
      before: z
        .number()
        .int()
        .min(1)
        .optional()
        .describe(
          tr(
            "由近到远返回此位置之前的事件，用于回顾。不能与 after 同时给出",
            "Return events before this position, newest first, for looking back. Cannot be combined with after",
          ),
        ),
      types: EventTypes.optional(),
      inbox: z
        .boolean()
        .default(false)
        .describe(tr("只返回送达我收件箱的事件", "Only return events delivered to my inbox")),
      limit: page.limit,
    }),
    z.object({
      events: z.array(HistoryEntry),
      position: z.number().int().describe(tr("下次从这里继续", "Continue from here next time")),
      hasMore: z.boolean(),
    }),
  ),

  "view.snapshot": define(
    tr(
      "视图的当前成员和游标，之后用 view.changes 读取进出",
      "Get the current members of a view and a cursor. Read later changes with view.changes",
    ),
    z.object({
      view: text.describe(tr("视图 ID", "View ID")),
      limit: page.limit,
      page: z
        .string()
        .optional()
        .describe(tr("上一页的 nextPage", "nextPage from the previous page")),
    }),
    z.object({
      items: z.array(Issue).describe(tr("按 ID 排序", "Sorted by ID")),
      cursor: z.string(),
      nextPage: z.string().nullable(),
    }),
  ),

  "view.changes": define(
    tr(
      "游标之后进入或离开视图的 Issue。不给游标时从现在开始",
      "List issues that entered or left a view after the cursor. Without a cursor, starts from now",
    ),
    z.object({
      view: text.describe(tr("视图 ID", "View ID")),
      cursor: z.string().optional(),
      types: z
        .array(z.enum(["entered", "left", "changed"]))
        .min(1)
        .default(["entered", "left"]),
      limit: page.limit,
    }),
    z.object({
      events: z.array(ViewChange),
      cursor: z.string().describe(tr("下次从这里继续", "Continue from here next time")),
      hasMore: z.boolean(),
      resync: z
        .boolean()
        .describe(
          tr("历史不可用，需重新读取快照", "The history is unavailable. Read the snapshot again"),
        ),
    }),
  ),
} as const satisfies Record<string, Definition>;
