import { z } from "zod";
import {
  Body,
  type Definition,
  DraftKey,
  define,
  IssueKey,
  ProjectKey,
  page,
  text,
} from "./define.ts";
import {
  Comment,
  CommentState,
  IssueRef,
  ProjectHealth,
  Reaction,
  SessionRef,
  Timestamp,
} from "./types.ts";

/** 项目讨论、编辑、引用、关注与收件箱。规则见 docs/design/exchange.md。 */

/** 正文出现在哪里。issue 指描述与验收标准。 */
export const TextSource = z.object({
  kind: z.enum([
    "issue",
    "comment",
    "question",
    "discussion",
    "discussion_comment",
    "document",
    "project_update",
  ]),
  id: z.string(),
  issueId: z.string().nullable(),
  discussionId: z.string().nullable(),
  documentId: z.string().nullable(),
  projectUpdateId: z.string().nullable(),
});
export type TextSource = z.infer<typeof TextSource>;

export const DiscussionRef = z.object({
  id: z.string(),
  projectId: z.string(),
  title: z.string(),
});
export type DiscussionRef = z.infer<typeof DiscussionRef>;

export const DocumentRef = z.object({
  id: z.string(),
  projectId: z.string().nullable().describe("为空表示直接属于工作空间"),
  title: z.string(),
});
export type DocumentRef = z.infer<typeof DocumentRef>;

export const Discussion = DiscussionRef.extend({
  body: z.string(),
  by: SessionRef,
  reactions: z.array(Reaction),
  replyCount: z.number().int(),
  version: z.number().int(),
  createdAt: Timestamp,
  updatedAt: Timestamp.describe("最近活动时间"),
  editedAt: Timestamp.nullable(),
});
export type Discussion = z.infer<typeof Discussion>;

export const DiscussionComment = CommentState.extend({
  id: z.string(),
  discussionId: z.string(),
  parentId: z.string().nullable(),
  by: SessionRef,
  body: z.string(),
  seq: z.number().int().describe("增量读取的位置"),
  createdAt: Timestamp,
  editedAt: Timestamp.nullable(),
});
export type DiscussionComment = z.infer<typeof DiscussionComment>;

export const TextRevision = z.object({
  title: z.string().nullable(),
  body: z.string(),
  replacedAt: Timestamp,
});
export type TextRevision = z.infer<typeof TextRevision>;

export const ProjectUpdateRef = z.object({
  id: z.string(),
  projectId: z.string(),
  health: ProjectHealth,
});
export type ProjectUpdateRef = z.infer<typeof ProjectUpdateRef>;

export const InboxReason = z.enum([
  "mention",
  "reply",
  "question",
  "follow",
  "assignment",
  "update",
]);
export type InboxReason = z.infer<typeof InboxReason>;

export const InboxItem = z.object({
  id: z.string(),
  reason: InboxReason,
  by: SessionRef.nullable(),
  source: TextSource,
  excerpt: z.string().describe("原文开头"),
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
  items: z.array(InboxItem).describe("最近的在前"),
});
export type InboxTopic = z.infer<typeof InboxTopic>;

const DiscussionKey = text.describe("讨论 ID");
const topic = { issue: IssueKey.optional(), discussion: DiscussionKey.optional() };
const oneTopic = (t: { issue?: string | undefined; discussion?: string | undefined }) =>
  (t.issue === undefined) !== (t.discussion === undefined);
const topicMessage = { message: "issue 与 discussion 须且只能给出一个" };

const CommentResult = z.object({
  comment: Comment.nullable(),
  reply: DiscussionComment.nullable(),
});
const EMOJI = /^\p{RGI_Emoji}$/v;
const InboxItems = z.array(text).min(1).describe("消息 ID");

export const exchangeOperations = {
  "discussion.create": define(
    "在项目中发起讨论",
    z.object({ project: ProjectKey, title: text, body: Body, draft: DraftKey }),
    z.object({ discussion: Discussion }),
  ),
  "discussion.update": define(
    "编辑本人发起的讨论",
    z.object({
      discussion: DiscussionKey,
      version: z.number().int().describe("读取时的版本"),
      title: text.optional(),
      body: Body.optional(),
    }),
    z.object({ discussion: Discussion }),
  ),
  "discussion.reply": define(
    "回复讨论，或回复其中一条",
    z.object({
      discussion: DiscussionKey,
      body: Body,
      parent: text.optional(),
      draft: DraftKey,
    }),
    z.object({ comment: DiscussionComment }),
  ),
  "comment.update": define(
    "编辑本人的评论或讨论回复，保留旧文",
    z.object({ comment: text, body: Body }),
    CommentResult,
  ),
  "comment.resolve": define(
    "把话题标为已解决或恢复。有人再回复时自动恢复",
    z.object({
      comment: text.describe("顶层评论或讨论回复的 ID"),
      resolved: z.boolean().default(true),
      reply: text.optional().describe("解决它的那条回复"),
    }),
    CommentResult,
  ),
  "comment.delete": define(
    "删除本人的评论或讨论回复。仍有回复时保留空位",
    z.object({ comment: text }),
    z.object({ id: z.string() }),
  ),
  "reaction.set": define(
    "对任务描述、评论、讨论、回复或项目动态加上或去掉表情。不算新的输入，也不通知对方",
    z.object({
      target: text.describe("任务编号，或评论、讨论、回复、项目动态的 ID"),
      emoji: z.string().refine((value) => EMOJI.test(value), { message: "须为一个表情字符" }),
      on: z.boolean().default(true),
    }),
    z.object({ reactions: z.array(Reaction) }),
  ),
  "follow.set": define(
    "关注或取消关注 Issue、讨论",
    z.object({ ...topic, follow: z.boolean() }).refine(oneTopic, topicMessage),
    z.object({ follow: z.boolean() }),
  ),
  "inbox.mark_read": define(
    "标已读，不改变任何 Issue",
    z.object({
      items: z.array(text).optional().describe("为空时标记全部"),
      upTo: z.number().int().optional().describe("只标记不晚于此位置的消息"),
    }),
    z.object({ marked: z.number().int() }),
  ),
  "inbox.mark_unread": define(
    "标回未读",
    z.object({ items: InboxItems }),
    z.object({ marked: z.number().int() }),
  ),
  "inbox.remove": define(
    "从本人的收件箱移除，不影响他人",
    z
      .object({
        items: InboxItems.optional(),
        allRead: z.literal(true).optional().describe("移除全部已读"),
      })
      .refine((r) => (r.items === undefined) !== (r.allRead === undefined), {
        message: "items 与 allRead 须给出一个",
      }),
    z.object({ removed: z.number().int() }),
  ),
  "inbox.snooze": define(
    "稍后提醒。到时间前不列出、不计未读，同一话题有新消息时提前出现",
    z.object({
      items: InboxItems,
      until: z.iso.datetime({ offset: true }).nullable().describe("为空时取消"),
    }),
    z.object({ snoozed: z.number().int() }),
  ),
} as const satisfies Record<string, Definition>;

const after = z.number().int().default(0).describe("只返回此位置之后的内容");

export const exchangeQueries = {
  "discussion.list": define(
    "项目讨论，最近活动的在前",
    z.object({ project: ProjectKey, ...page }),
    z.object({ items: z.array(Discussion), nextCursor: z.string().nullable() }),
  ),
  "discussion.get": define(
    "讨论原文与回复",
    z.object({ discussion: DiscussionKey, after, limit: page.limit }),
    z.object({ discussion: Discussion, comments: z.array(DiscussionComment) }),
  ),
  "text.revisions": define(
    "评论、讨论、回复或文档编辑前的原文，最近的在前",
    z.object({ id: text.describe("评论、讨论、回复或文档的 ID") }),
    z.array(TextRevision),
  ),
  "issue.references": define(
    "哪些正文引用了该 Issue",
    z.object({ issue: IssueKey }),
    z.array(
      z.object({
        source: TextSource,
        issue: IssueRef.nullable(),
        discussion: DiscussionRef.nullable(),
        document: DocumentRef.nullable(),
        projectUpdate: ProjectUpdateRef.nullable(),
      }),
    ),
  ),
  "follow.list": define(
    "本人关注的 Issue 和讨论",
    z.object({}),
    z.object({ issues: z.array(IssueRef), discussions: z.array(DiscussionRef) }),
  ),
  "inbox.list": define(
    "收件箱，按话题聚合",
    z.object({
      unreadOnly: z.boolean().default(true),
      snoozed: z.boolean().default(false).describe("只列稍后提醒的"),
      ...page,
    }),
    z.object({
      topics: z.array(InboxTopic),
      unread: z.number().int(),
      nextCursor: z.string().nullable(),
    }),
  ),
} as const satisfies Record<string, Definition>;
