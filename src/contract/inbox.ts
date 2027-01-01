import { z } from "zod";
import { type Definition, define, page, text } from "./define.ts";
import { DiscussionRef } from "./discussion.ts";
import { DocumentRef } from "./document.ts";
import { tr } from "./locale.ts";
import { ProjectUpdateRef } from "./project-update.ts";
import { TextSource } from "./text.ts";
import { IssueRef, SessionRef, Timestamp } from "./types.ts";

export const InboxReason = z.enum([
  "mention",
  "reply",
  "question",
  "follow",
  "assignment",
  "update",
  "due",
  "reminder",
  "answer",
]);
export type InboxReason = z.infer<typeof InboxReason>;

export const InboxItem = z.object({
  id: z.string(),
  reason: InboxReason,
  by: SessionRef.nullable(),
  source: TextSource,
  excerpt: z.string().describe(tr("原文开头", "Start of the original text")),
  affects: z
    .array(IssueRef)
    .describe(
      tr(
        "仅 answer 给出：你在做的、依赖该任务的任务，请核对影响。为空表示请复核该任务的交付",
        "Only for answer: issues you are working on that depend on this one. Check whether they are affected. Empty means you should check the delivery of this issue again",
      ),
    ),
  read: z.boolean(),
  snoozedUntil: Timestamp.nullable(),
  seq: z.number().int(),
  at: Timestamp,
});
export type InboxItem = z.infer<typeof InboxItem>;

/** 同一 Issue、讨论、文档或项目动态的消息聚合为一个话题。 */
export const InboxTopic = z.object({
  issue: IssueRef.nullable(),
  discussion: DiscussionRef.nullable(),
  document: DocumentRef.nullable(),
  projectUpdate: ProjectUpdateRef.nullable(),
  unread: z.number().int(),
  items: z.array(InboxItem).describe(tr("最近的在前", "Most recent first")),
});
export type InboxTopic = z.infer<typeof InboxTopic>;
const InboxItems = z.array(text).min(1).describe(tr("消息 ID", "Inbox item IDs"));

export const inboxOperations = {
  "inbox.mark_read": define(
    tr("标已读，不改变任何 Issue", "Mark as read. Does not change any issue"),
    z.object({
      items: z
        .array(text)
        .optional()
        .describe(tr("为空时标记全部", "Marks everything when omitted")),
      upTo: z
        .number()
        .int()
        .optional()
        .describe(tr("只标记不晚于此位置的消息", "Only mark items up to this position")),
    }),
    z.object({ marked: z.number().int() }),
  ),

  "inbox.mark_unread": define(
    tr("标回未读", "Mark inbox items as unread"),
    z.object({ items: InboxItems }),
    z.object({ marked: z.number().int() }),
  ),

  "inbox.remove": define(
    tr(
      "从本人的收件箱移除，不影响他人",
      "Remove items from your own inbox. Others are not affected",
    ),
    z
      .object({
        items: InboxItems.optional(),
        allRead: z.literal(true).optional().describe(tr("移除全部已读", "Remove all read items")),
      })
      .refine((r) => (r.items === undefined) !== (r.allRead === undefined), {
        error: () => tr("items 与 allRead 须给出一个", "Give exactly one of items and allRead"),
      }),
    z.object({
      removed: z.number().int(),
      items: z.array(z.string()).describe(tr("移除了哪些", "IDs of the removed items")),
    }),
  ),

  "inbox.restore": define(
    tr("把移除的消息放回收件箱，仍为已读", "Put removed items back in your inbox, still read"),
    z.object({ items: InboxItems }),
    z.object({ restored: z.number().int() }),
  ),

  "inbox.snooze": define(
    tr(
      "稍后提醒。到时间前不列出、不计未读，同一话题有新消息时提前出现",
      "Snooze inbox items. Until then they are hidden and not counted as unread. New activity on the same topic brings them back early",
    ),
    z.object({
      items: InboxItems,
      until: z.iso
        .datetime({ offset: true })
        .nullable()
        .describe(tr("为空时取消", "null to cancel")),
    }),
    z.object({ snoozed: z.number().int() }),
  ),
} as const satisfies Record<string, Definition>;

export const inboxQueries = {
  "inbox.list": define(
    tr("收件箱，按话题聚合", "List your inbox, grouped by topic"),
    z.object({
      unreadOnly: z.boolean().default(true),
      snoozed: z.boolean().default(false).describe(tr("只列稍后提醒的", "Only list snoozed items")),
      ...page,
    }),
    z.object({
      topics: z.array(InboxTopic),
      unread: z.number().int(),
      nextCursor: z.string().nullable(),
    }),
  ),
} as const satisfies Record<string, Definition>;
