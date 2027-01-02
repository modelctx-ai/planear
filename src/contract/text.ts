import { z } from "zod";
import { type Definition, define, IssueKey, text } from "./define.ts";
import { DiscussionRef } from "./discussion.ts";
import { DocumentRef } from "./document.ts";
import { tr } from "./locale.ts";
import { ProjectUpdateRef } from "./project-update.ts";
import { IssueRef, SessionRef, Timestamp } from "./types.ts";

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

/** 一处正文连同所在的对象，除 source 外只有一项不为空。 */
export const textReference = {
  source: TextSource,
  issue: IssueRef.nullable(),
  discussion: DiscussionRef.nullable(),
  document: DocumentRef.nullable(),
  projectUpdate: ProjectUpdateRef.nullable(),
};

export const TextRevision = z.object({
  title: z.string().nullable(),
  body: z.string(),
  replacedAt: Timestamp,
  by: SessionRef.nullable().describe(tr("改掉它的人", "Who replaced it")),
});
export type TextRevision = z.infer<typeof TextRevision>;

const target = text.describe(
  tr(
    "任务编号、项目短码，或文档的 ID；评论、讨论、回复和项目动态只能由本人修改",
    "Issue identifier, project key or document ID. Comments, discussions, replies and project updates can only be changed by their author",
  ),
);
const field = z
  .enum(["description", "acceptance", "goal", "progress"])
  .default("description")
  .describe(
    tr(
      "任务的描述或验收标准，项目的说明、目标或现状。其他对象只有正文，不必给",
      "An issue's description or acceptance criteria, or a project's description, goal or status. Other objects only have a body, so omit it",
    ),
  );

export const textOperations = {
  "text.check": define(
    tr(
      "勾选或取消正文清单中的一项，如 `- [ ] 补测试`。只改这一项，不需要版本，也不会覆盖他人同时做的修改",
      "Check or uncheck one item of a checklist such as `- [ ] Add tests`. Changes only that item, needs no version, and never overwrites edits made at the same time",
    ),
    z.object({
      target,
      field,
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

  "text.edit_link": define(
    tr(
      "修改正文中一个链接的显示文字或网址，或取消链接。只改这一处，不需要版本，也不会覆盖他人同时做的修改",
      "Change the text or URL of one link in a text, or remove the link. Changes only that link, needs no version, and never overwrites edits made at the same time",
    ),
    z.object({
      target,
      field,
      link: text.describe(
        tr(
          "该链接在正文中的原文，如 [标题](网址)，或单独的网址",
          "The link as written in the text, e.g. [title](URL), or a bare URL",
        ),
      ),
      nth: z
        .number()
        .int()
        .positive()
        .default(1)
        .describe(
          tr("有几处原文相同时，第几处", "Which one, when several links are written the same"),
        ),
      text: z
        .string()
        .optional()
        .describe(
          tr(
            "新的显示文字，原样显示。不给则不变，留空则显示从平台查到的标题",
            "New text, shown as written. Omit to keep it, or leave empty to show the title found on the platform",
          ),
        ),
      url: z
        .string()
        .regex(
          /^(https?:\/\/|mailto:|\/(?!\/))\S+$/i,
          tr("应为 http、https 或站内地址", "Must be an http, https or in-app address"),
        )
        .nullish()
        .describe(
          tr(
            "新的网址。不给则不变，为 null 则取消链接，只留文字",
            "New URL. Omit to keep it, or null to remove the link and keep its text",
          ),
        ),
    }),
    z.object({
      link: z
        .string()
        .nullable()
        .describe(tr("修改后的原文，已取消的为空", "The link as now written, null when removed")),
    }),
  ),
} as const satisfies Record<string, Definition>;

export const textQueries = {
  "text.revisions": define(
    tr(
      "任务描述、评论、讨论、回复、文档或给 Agent 的说明编辑前的原文，最近的在前",
      "List earlier versions of an issue description, comment, discussion, reply, document or guidance for agents, most recent first",
    ),
    z.object({
      id: text.describe(
        tr(
          "任务的编号或 ID，评论、讨论、回复或文档的 ID。给 Agent 的说明填项目 ID，工作空间的填 workspace",
          "Issue identifier or ID, or the ID of a comment, discussion, reply or document. For guidance, the project ID, or workspace for the workspace's",
        ),
      ),
    }),
    z.array(TextRevision),
  ),

  "issue.references": define(
    tr("哪些正文引用了该 Issue", "List the texts that mention an issue"),
    z.object({ issue: IssueKey }),
    z.array(z.object(textReference)),
  ),
} as const satisfies Record<string, Definition>;
