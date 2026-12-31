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

export const textOperations = {
  "text.check": define(
    tr(
      "勾选或取消正文清单中的一项，如 `- [ ] 补测试`。只改这一项，不需要版本，也不会覆盖他人同时做的修改",
      "Check or uncheck one item of a checklist such as `- [ ] Add tests`. Changes only that item, needs no version, and never overwrites edits made at the same time",
    ),
    z.object({
      target: text.describe(
        tr(
          "任务编号、项目短码，或文档的 ID；评论、讨论、回复和项目动态只能勾选本人写的",
          "Issue identifier, project key or document ID. Comments, discussions, replies and project updates can only be checked by their author",
        ),
      ),
      field: z
        .enum(["description", "acceptance", "goal", "progress"])
        .default("description")
        .describe(
          tr(
            "任务的描述或验收标准，项目的说明、目标或现状。其他对象只有正文，不必给",
            "An issue's description or acceptance criteria, or a project's description, goal or status. Other objects only have a body, so omit it",
          ),
        ),
      item: text.describe(
        tr("方框之后那一行的原文", "The source text of the line after the checkbox"),
      ),
      nth: z
        .number()
        .int()
        .positive()
        .default(1)
        .describe(
          tr("有几条文字相同时，第几条", "Which one, when several items have the same text"),
        ),
      checked: z.boolean().default(true),
    }),
    z.object({
      done: z.number().int().describe(tr("该正文已勾选的项数", "Checked items in this text")),
      total: z.number().int(),
    }),
  ),
} as const satisfies Record<string, Definition>;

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
