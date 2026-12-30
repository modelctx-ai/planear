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
import { IssueRef, Priority, SessionRef, Timestamp } from "./types.ts";

/** 文档与草稿。规则见 docs/design/documents-and-drafts.md。 */

export const Document = DocumentRef.extend({
  body: z.string().describe("Markdown"),
  by: SessionRef.describe("创建者"),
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
  projectId: z.string().nullable().describe("任务或讨论所属的项目"),
  issue: IssueRef.nullable().describe("被评论的 Issue"),
  discussion: DiscussionRef.nullable().describe("被回复的讨论"),
  fields: DraftFields,
  updatedAt: Timestamp,
});
export type Draft = z.infer<typeof Draft>;

const DocumentKey = text.describe("文档 ID");
const DocumentResult = z.object({ document: Document });

export const documentOperations = {
  "document.create": define(
    "新建文档。正文提到的 Issue 会列出该文档",
    z.object({
      project: ProjectKey.optional().describe("省略时直接属于工作空间"),
      title: text,
      body: z.string().default(""),
    }),
    DocumentResult,
  ),
  "document.update": define(
    "编辑文档，保留旧文",
    z.object({
      document: DocumentKey,
      version: z.number().int().describe("读取时的版本"),
      title: text.optional(),
      body: z.string().optional().describe("整体替换"),
      project: ProjectKey.nullable().optional().describe("移到其他项目，为空时归工作空间"),
    }),
    DocumentResult,
  ),
  "document.archive": define("归档文档", z.object({ document: DocumentKey }), DocumentResult),
  "document.restore": define(
    "恢复已归档的文档",
    z.object({ document: DocumentKey }),
    DocumentResult,
  ),
  "draft.save": define(
    "保存尚未发出的内容，整体替换。只有本人能看到",
    z
      .object({
        draft: text.optional().describe("草稿 ID，省略时新建"),
        kind: DraftKind,
        title: z.string().default(""),
        body: z.string().default(""),
        project: ProjectKey.optional().describe("任务或讨论所属的项目"),
        issue: IssueKey.optional().describe("评论对象"),
        discussion: text.optional().describe("回复对象"),
        fields: DraftFields.default({}),
      })
      .refine((d) => (d.kind === "comment") === (d.issue !== undefined), {
        message: "评论草稿须给出 issue，其他草稿不能给出",
        path: ["issue"],
      })
      .refine((d) => (d.kind === "reply") === (d.discussion !== undefined), {
        message: "回复草稿须给出 discussion，其他草稿不能给出",
        path: ["discussion"],
      })
      .refine((d) => Boolean(d.title.trim() || d.body.trim() || d.fields.acceptance?.trim()), {
        message: "草稿没有内容",
      }),
    z.object({ draft: Draft }),
  ),
  "draft.delete": define("丢弃草稿", z.object({ draft: text }), z.object({ id: z.string() })),
} as const satisfies Record<string, Definition>;

export const documentQueries = {
  "document.list": define(
    "文档目录，最近编辑的在前",
    z.object({
      project: ProjectKey.optional(),
      search: text.optional().describe("标题或正文包含的文字"),
      archived: z.boolean().default(false).describe("只看已归档的"),
      ...page,
    }),
    z.object({ items: z.array(DocumentSummary), nextCursor: z.string().nullable() }),
  ),
  "document.get": define("文档全文", z.object({ document: DocumentKey }), Document),
  "draft.list": define(
    "本人的草稿，最近保存的在前",
    z.object({ issue: IssueKey.optional(), discussion: text.optional() }),
    z.array(Draft),
  ),
} as const satisfies Record<string, Definition>;
