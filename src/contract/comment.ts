import { z } from "zod";
import { Body, type Definition, DraftKey, define, IssueKey, text } from "./define.ts";
import { DiscussionComment } from "./discussion.ts";
import { tr } from "./locale.ts";
import { Comment, Issue } from "./types.ts";

const CommentResult = z.object({
  comment: Comment.nullable(),
  reply: DiscussionComment.nullable(),
});

export const commentOperations = {
  "comment.create": define(
    tr("评论 Issue 或回复评论", "Comment on an issue or reply to a comment"),
    z.object({
      issue: IssueKey,
      body: Body,
      parent: text.optional().describe(tr("所回复的评论 ID", "ID of the comment being replied to")),
      draft: DraftKey,
    }),
    z.object({ comment: Comment, issue: Issue }),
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
} as const satisfies Record<string, Definition>;

export const commentQueries = {
  "comment.list": define(
    tr("Issue 的评论", "List the comments of an issue"),
    z.object({
      issue: IssueKey,
      after: z
        .number()
        .int()
        .default(0)
        .describe(tr("只返回此位置之后的评论", "Only return comments after this position")),
    }),
    z.array(Comment),
  ),
} as const satisfies Record<string, Definition>;
