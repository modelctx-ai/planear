import { z } from "zod";
import {
  CycleKey,
  type Definition,
  define,
  IssueKey,
  MemberKey,
  MilestoneKey,
  ProjectKey,
  page,
  text,
} from "./define.ts";
import { DiscussionRef, DocumentRef } from "./exchange.ts";
import { tr } from "./locale.ts";
import { IssueRef, Priority, SessionRef, Timestamp } from "./types.ts";

/** 文档与草稿。规则见 docs/design/documents-and-drafts.md。 */

export const Document = DocumentRef.extend({
  body: z.string().describe("Markdown"),
  by: SessionRef.describe(tr("创建者", "Creator")),
  editedBy: SessionRef,
  version: z.number().int(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  archivedAt: Timestamp.nullable(),
});
export type Document = z.infer<typeof Document>;

/** 目录中的一项，不带正文。 */
export const DocumentSummary = Document.omit({ body: true });
export type DocumentSummary = z.infer<typeof DocumentSummary>;

export const DraftKind = z.enum(["issue", "comment", "discussion", "reply"]);
export type DraftKind = z.infer<typeof DraftKind>;

/** 任务草稿除标题和描述外的属性，含义同 issue.create。 */
export const DraftFields = z.object({
  acceptance: z.string().optional(),
  status: z.string().optional(),
  priority: Priority.optional(),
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

const DocumentKey = text.describe(tr("文档 ID", "Document ID"));
const DocumentResult = z.object({ document: Document });

export const documentOperations = {
  "document.create": define(
    tr(
      "新建文档。正文提到的 Issue 会列出该文档",
      "Create a document. Issues mentioned in the body will list it",
    ),
    z.object({
      project: ProjectKey.optional().describe(
        tr("省略时直接属于工作空间", "Belongs directly to the workspace when omitted"),
      ),
      title: text,
      body: z.string().default(""),
    }),
    DocumentResult,
  ),
  "document.update": define(
    tr("编辑文档，保留旧文", "Edit a document, keeping the old text"),
    z.object({
      document: DocumentKey,
      version: z.number().int().describe(tr("读取时的版本", "The version you read")),
      title: text.optional(),
      body: z.string().optional().describe(tr("整体替换", "Replaces the whole value")),
      project: ProjectKey.nullable()
        .optional()
        .describe(
          tr(
            "移到其他项目，为空时归工作空间",
            "Move to another project, or to the workspace when null",
          ),
        ),
    }),
    DocumentResult,
  ),
  "document.archive": define(
    tr("归档文档", "Archive a document"),
    z.object({ document: DocumentKey }),
    DocumentResult,
  ),
  "document.restore": define(
    tr("恢复已归档的文档", "Restore an archived document"),
    z.object({ document: DocumentKey }),
    DocumentResult,
  ),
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

export const documentQueries = {
  "document.list": define(
    tr("文档目录，最近编辑的在前", "List documents, most recently edited first"),
    z.object({
      project: ProjectKey.optional(),
      search: text
        .optional()
        .describe(tr("标题或正文包含的文字", "Text contained in the title or body")),
      archived: z.boolean().default(false).describe(tr("只看已归档的", "Only archived ones")),
      ...page,
    }),
    z.object({ items: z.array(DocumentSummary), nextCursor: z.string().nullable() }),
  ),
  "document.get": define(
    tr("文档全文", "Get the full text of a document"),
    z.object({ document: DocumentKey }),
    Document,
  ),
  "draft.list": define(
    tr("本人的草稿，最近保存的在前", "List your drafts, most recently saved first"),
    z.object({ issue: IssueKey.optional(), discussion: text.optional() }),
    z.array(Draft),
  ),
} as const satisfies Record<string, Definition>;
