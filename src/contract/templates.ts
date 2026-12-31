import { z } from "zod";
import { define, MemberKey, ProjectKey, text } from "./define.ts";
import { tr } from "./locale.ts";
import { LabelRef, MemberRef, Priority, Timestamp } from "./types.ts";

export const TemplateKey = text.describe(
  tr("模板 ID，见 template.list", "Template ID, see template.list"),
);

export const IssueTemplate = z.object({
  id: z.string(),
  name: z.string(),
  project: z
    .object({ id: z.string(), key: z.string(), name: z.string() })
    .nullable()
    .describe(tr("为空时所有项目可用", "Available to all projects when null")),
  title: z.string(),
  description: z.string(),
  acceptance: z.string(),
  priority: Priority,
  labels: z.array(LabelRef),
  assignee: MemberRef.nullable(),
  version: z.number().int(),
  updatedAt: Timestamp,
});
export type IssueTemplate = z.infer<typeof IssueTemplate>;

const fields = {
  name: text,
  title: z.string().trim().describe(tr("预填的标题，可为空", "Prefilled title, can be empty")),
  description: z.string(),
  acceptance: z.string().describe(tr("验收标准，Markdown", "Acceptance criteria, Markdown")),
  priority: Priority,
  labels: z.array(z.string()).describe(tr("标签 ID", "Label ID")),
  assignee: MemberKey.nullable(),
};
const TemplateResult = z.object({ template: IssueTemplate });

export const templateOperations = {
  "template.create": define(
    tr(
      "新建 Issue 模板，供 issue.create 的 template 使用",
      "Create an issue template, to be used as template in issue.create",
    ),
    z.object({
      name: fields.name,
      project: ProjectKey.optional().describe(
        tr("不给时所有项目可用", "Available to all projects when omitted"),
      ),
      title: fields.title.default(""),
      description: fields.description.default(""),
      acceptance: fields.acceptance.default(""),
      priority: fields.priority.default("none"),
      labels: fields.labels.default([]),
      assignee: fields.assignee.default(null),
    }),
    TemplateResult,
  ),
  "template.update": define(
    tr("修改模板，不影响已建的 Issue", "Update a template. Existing issues are not affected"),
    z.object({
      template: TemplateKey,
      version: z.number().int(),
      name: fields.name.optional(),
      title: fields.title.optional(),
      description: fields.description.optional(),
      acceptance: fields.acceptance.optional(),
      priority: fields.priority.optional(),
      labels: fields.labels
        .optional()
        .describe(tr("标签 ID，整体替换", "Label IDs, replacing the whole list")),
      assignee: fields.assignee.optional(),
    }),
    TemplateResult,
  ),
  "template.delete": define(
    tr("删除模板，不影响已建的 Issue", "Delete a template. Existing issues are not affected"),
    z.object({ template: TemplateKey }),
    z.object({ id: z.string() }),
  ),
} as const;

export const templateQueries = {
  "template.list": define(
    tr(
      "Issue 模板。给出项目时只列该项目可用的",
      "List issue templates. With a project, only those available to it",
    ),
    z.object({ project: ProjectKey.optional() }),
    z.array(IssueTemplate),
  ),
} as const;
