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
import { Comment, IssueRef, SessionRef, Timestamp } from "./types.ts";

/** 项目讨论、编辑、引用、关注与收件箱。规则见 docs/design/exchange.md。 */

/** 正文出现在哪里。issue 指描述与验收标准。 */
export const TextSource = z.object({
  kind: z.enum(["issue", "comment", "question", "discussion", "discussion_comment", "document"]),
  id: z.string(),
  issueId: z.string().nullable(),
  discussionId: z.string().nullable(),
  documentId: z.string().nullable(),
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
  replyCount: z.number().int(),
  version: z.number().int(),
  createdAt: Timestamp,
  updatedAt: Timestamp.describe(tr("最近活动时间", "Time of the latest activity")),
  editedAt: Timestamp.nullable(),
});
export type Discussion = z.infer<typeof Discussion>;

export const DiscussionComment = z.object({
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

export const InboxReason = z.enum(["mention", "reply", "question", "follow", "assignment"]);
export type InboxReason = z.infer<typeof InboxReason>;

export const InboxItem = z.object({
  id: z.string(),
  reason: InboxReason,
  by: SessionRef.nullable(),
  source: TextSource,
  excerpt: z.string().describe(tr("原文开头", "Start of the original text")),
  read: z.boolean(),
  seq: z.number().int(),
  at: Timestamp,
});
export type InboxItem = z.infer<typeof InboxItem>;

/** 同一 Issue、讨论或文档的消息聚合为一个话题。 */
export const InboxTopic = z.object({
  issue: IssueRef.nullable(),
  discussion: DiscussionRef.nullable(),
  document: DocumentRef.nullable(),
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
    z.object({ comment: Comment.nullable(), reply: DiscussionComment.nullable() }),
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
    z.object({ unreadOnly: z.boolean().default(true), ...page }),
    z.object({
      topics: z.array(InboxTopic),
      unread: z.number().int(),
      nextCursor: z.string().nullable(),
    }),
  ),
} as const satisfies Record<string, Definition>;
