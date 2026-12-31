import { z } from "zod";
import { type Definition, define, IssueKey, text } from "./define.ts";
import { DiscussionRef } from "./discussion.ts";
import { DocumentRef } from "./document.ts";
import { tr } from "./locale.ts";
import { ProjectUpdateRef } from "./project-update.ts";
import { IssueRef, Timestamp } from "./types.ts";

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

export const TextRevision = z.object({
  title: z.string().nullable(),
  body: z.string(),
  replacedAt: Timestamp,
});
export type TextRevision = z.infer<typeof TextRevision>;

export const textQueries = {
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
} as const satisfies Record<string, Definition>;
