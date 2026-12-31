import { z } from "zod";
import { type Definition, define, ProjectKey, page, text } from "./define.ts";
import { tr } from "./locale.ts";
import { SessionRef, Timestamp } from "./types.ts";

export const DocumentRef = z.object({
  id: z.string(),
  projectId: z
    .string()
    .nullable()
    .describe(tr("为空表示直接属于工作空间", "Null when it belongs directly to the workspace")),
  title: z.string(),
});
export type DocumentRef = z.infer<typeof DocumentRef>;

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
} as const satisfies Record<string, Definition>;
