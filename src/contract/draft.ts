import { z } from "zod";
import {
  CycleKey,
  type Definition,
  define,
  IssueKey,
  MemberKey,
  MilestoneKey,
  ProjectKey,
  text,
} from "./define.ts";
import { DiscussionRef } from "./discussion.ts";
import { tr } from "./locale.ts";
import { Estimate, IssueRef, Priority, Timestamp } from "./types.ts";

export const DraftKind = z.enum(["issue", "comment", "discussion", "reply"]);
export type DraftKind = z.infer<typeof DraftKind>;

/** 任务草稿除标题和描述外的属性，含义同 issue.create。 */
export const DraftFields = z.object({
  acceptance: z.string().optional(),
  status: z.string().optional(),
  priority: Priority.optional(),
  estimate: Estimate.optional(),
  dueDate: z.iso.date().nullable().optional(),
  labels: z.array(z.string()).optional(),
  assignee: MemberKey.optional(),
  parent: IssueKey.optional(),
  milestone: MilestoneKey.optional(),
  cycle: CycleKey.optional(),
});
export type DraftFields = z.infer<typeof DraftFields>;

export const Draft = z.object({
  id: z.string(),
  kind: DraftKind,
  title: z.string(),
  body: z.string(),
  projectId: z
    .string()
    .nullable()
    .describe(tr("任务或讨论所属的项目", "Project the issue or discussion belongs to")),
  issue: IssueRef.nullable().describe(tr("被评论的 Issue", "Issue being commented on")),
  discussion: DiscussionRef.nullable().describe(tr("被回复的讨论", "Discussion being replied to")),
  fields: DraftFields,
  updatedAt: Timestamp,
});
export type Draft = z.infer<typeof Draft>;

export const draftOperations = {
  "draft.save": define(
    tr(
      "保存尚未发出的内容，整体替换。只有本人能看到",
      "Save unsent content, replacing all of it. Visible only to you",
    ),
    z
      .object({
        draft: text
          .optional()
          .describe(tr("草稿 ID，省略时新建", "Draft ID. Creates a new draft when omitted")),
        kind: DraftKind,
        title: z.string().default(""),
        body: z.string().default(""),
        project: ProjectKey.optional().describe(
          tr("任务或讨论所属的项目", "Project the issue or discussion belongs to"),
        ),
        issue: IssueKey.optional().describe(tr("评论对象", "Issue to comment on")),
        discussion: text.optional().describe(tr("回复对象", "Discussion to reply to")),
        fields: DraftFields.default({}),
      })
      .refine((d) => (d.kind === "comment") === (d.issue !== undefined), {
        error: () =>
          tr(
            "评论草稿须给出 issue，其他草稿不能给出",
            "issue is required for comment drafts and not allowed for others",
          ),
        path: ["issue"],
      })
      .refine((d) => (d.kind === "reply") === (d.discussion !== undefined), {
        error: () =>
          tr(
            "回复草稿须给出 discussion，其他草稿不能给出",
            "discussion is required for reply drafts and not allowed for others",
          ),
        path: ["discussion"],
      })
      .refine((d) => Boolean(d.title.trim() || d.body.trim() || d.fields.acceptance?.trim()), {
        error: () => tr("草稿没有内容", "The draft is empty"),
      }),
    z.object({ draft: Draft }),
  ),

  "draft.delete": define(
    tr("丢弃草稿", "Discard a draft"),
    z.object({ draft: text }),
    z.object({ id: z.string() }),
  ),
} as const satisfies Record<string, Definition>;

export const draftQueries = {
  "draft.list": define(
    tr("本人的草稿，最近保存的在前", "List your drafts, most recently saved first"),
    z.object({ issue: IssueKey.optional(), discussion: text.optional() }),
    z.array(Draft),
  ),
} as const satisfies Record<string, Definition>;
