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
import { tr } from "./locale.ts";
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
  projectId: z
    .string()
    .nullable()
    .describe(tr("为空表示直接属于工作空间", "Null when it belongs directly to the workspace")),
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
  updatedAt: Timestamp.describe(tr("最近活动时间", "Time of the latest activity")),
  editedAt: Timestamp.nullable(),
});
export type Discussion = z.infer<typeof Discussion>;

export const DiscussionComment = CommentState.extend({
  id: z.string(),
  discussionId: z.string(),
  parentId: z.string().nullable(),
  by: SessionRef,
  body: z.string(),
  seq: z.number().int().describe(tr("增量读取的位置", "Position for incremental reads")),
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
  excerpt: z.string().describe(tr("原文开头", "Start of the original text")),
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

const DiscussionKey = text.describe(tr("讨论 ID", "Discussion ID"));
const topic = { issue: IssueKey.optional(), discussion: DiscussionKey.optional() };
const oneTopic = (t: { issue?: string | undefined; discussion?: string | undefined }) =>
  (t.issue === undefined) !== (t.discussion === undefined);
const topicMessage = {
  error: () =>
    tr("issue 与 discussion 须且只能给出一个", "Give exactly one of issue and discussion"),
};

const CommentResult = z.object({
  comment: Comment.nullable(),
  reply: DiscussionComment.nullable(),
});
const EMOJI = /^\p{RGI_Emoji}$/v;
const InboxItems = z.array(text).min(1).describe(tr("消息 ID", "Inbox item IDs"));

export const exchangeOperations = {
  "discussion.create": define(
    tr("在项目中发起讨论", "Start a discussion in a project"),
    z.object({ project: ProjectKey, title: text, body: Body, draft: DraftKey }),
    z.object({ discussion: Discussion }),
  ),
  "discussion.update": define(
    tr("编辑本人发起的讨论", "Edit a discussion you started"),
    z.object({
      discussion: DiscussionKey,
      version: z.number().int().describe(tr("读取时的版本", "The version you read")),
      title: text.optional(),
      body: Body.optional(),
    }),
    z.object({ discussion: Discussion }),
  ),
  "discussion.reply": define(
    tr("回复讨论，或回复其中一条", "Reply to a discussion, or to one of its replies"),
    z.object({
      discussion: DiscussionKey,
      body: Body,
      parent: text.optional(),
      draft: DraftKey,
    }),
    z.object({ comment: DiscussionComment }),
  ),
  "comment.update": define(
    tr(
      "编辑本人的评论或讨论回复，保留旧文",
      "Edit your comment or discussion reply, keeping the old text",
    ),
    z.object({ comment: text, body: Body }),
    CommentResult,
  ),
  "comment.resolve": define(
    tr(
      "把话题标为已解决或恢复。有人再回复时自动恢复",
      "Resolve or reopen a thread. A new reply reopens it",
    ),
    z.object({
      comment: text.describe(
        tr("顶层评论或讨论回复的 ID", "ID of a top-level comment or discussion reply"),
      ),
      resolved: z.boolean().default(true),
      reply: text.optional().describe(tr("解决它的那条回复", "The reply that resolved it")),
    }),
    CommentResult,
  ),
  "comment.delete": define(
    tr(
      "删除本人的评论或讨论回复。仍有回复时保留空位",
      "Delete your comment or discussion reply. A placeholder stays while it has replies",
    ),
    z.object({ comment: text }),
    z.object({ id: z.string() }),
  ),
  "reaction.set": define(
    tr(
      "对任务描述、评论、讨论、回复或项目动态加上或去掉表情。不算新的输入，也不通知对方",
      "Add or remove a reaction on an issue description, comment, discussion, reply or project update. It does not count as new input and notifies no one",
    ),
    z.object({
      target: text.describe(
        tr(
          "任务编号，或评论、讨论、回复、项目动态的 ID",
          "Issue identifier, or the ID of a comment, discussion, reply or project update",
        ),
      ),
      emoji: z
        .string()
        .refine((value) => EMOJI.test(value), {
          error: () => tr("须为一个表情字符", "Must be a single emoji"),
        }),
      on: z.boolean().default(true),
    }),
    z.object({ reactions: z.array(Reaction) }),
  ),
  "follow.set": define(
    tr("关注或取消关注 Issue、讨论", "Follow or unfollow an issue or discussion"),
    z.object({ ...topic, follow: z.boolean() }).refine(oneTopic, topicMessage),
    z.object({ follow: z.boolean() }),
  ),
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
    z.object({ removed: z.number().int() }),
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

const after = z
  .number()
  .int()
  .default(0)
  .describe(tr("只返回此位置之后的内容", "Only return content after this position"));

export const exchangeQueries = {
  "discussion.list": define(
    tr("项目讨论，最近活动的在前", "List project discussions, most recently active first"),
    z.object({ project: ProjectKey, ...page }),
    z.object({ items: z.array(Discussion), nextCursor: z.string().nullable() }),
  ),
  "discussion.get": define(
    tr("讨论原文与回复", "Get a discussion and its replies"),
    z.object({ discussion: DiscussionKey, after, limit: page.limit }),
    z.object({ discussion: Discussion, comments: z.array(DiscussionComment) }),
  ),
  "text.revisions": define(
    tr(
      "评论、讨论、回复或文档编辑前的原文，最近的在前",
      "List earlier versions of a comment, discussion, reply or document, most recent first",
    ),
    z.object({
      id: text.describe(
        tr("评论、讨论、回复或文档的 ID", "ID of the comment, discussion, reply or document"),
      ),
    }),
    z.array(TextRevision),
  ),
  "issue.references": define(
    tr("哪些正文引用了该 Issue", "List the texts that mention an issue"),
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
    tr("本人关注的 Issue 和讨论", "List the issues and discussions you follow"),
    z.object({}),
    z.object({ issues: z.array(IssueRef), discussions: z.array(DiscussionRef) }),
  ),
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
