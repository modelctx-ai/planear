import { z } from "zod";
import {
  after,
  Body,
  type Definition,
  DiscussionKey,
  DraftKey,
  define,
  ProjectKey,
  page,
  text,
} from "./define.ts";
import { tr } from "./locale.ts";
import { CommentState, Reaction, SessionRef, Timestamp } from "./types.ts";

export const DiscussionRef = z.object({
  id: z.string(),
  projectId: z.string(),
  title: z.string(),
});
export type DiscussionRef = z.infer<typeof DiscussionRef>;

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

export const discussionOperations = {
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
} as const satisfies Record<string, Definition>;

export const discussionQueries = {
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
} as const satisfies Record<string, Definition>;
