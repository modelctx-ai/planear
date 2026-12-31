import { z } from "zod";
import { define, MemberKey, ProjectKey, text } from "./define.ts";
import { LabelRef, MemberRef, Priority, Timestamp } from "./types.ts";

export const TemplateKey = text.describe("模板 ID，见 template.list");

export const IssueTemplate = z.object({
  id: z.string(),
  name: z.string(),
  project: z
    .object({ id: z.string(), key: z.string(), name: z.string() })
    .nullable()
    .describe("为空时所有项目可用"),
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
  title: z.string().trim().describe("预填的标题，可为空"),
  description: z.string(),
  acceptance: z.string().describe("验收标准，Markdown"),
  priority: Priority,
  labels: z.array(z.string()).describe("标签 ID"),
  assignee: MemberKey.nullable(),
};
const TemplateResult = z.object({ template: IssueTemplate });

export const templateOperations = {
  "template.create": define(
    "新建 Issue 模板，供 issue.create 的 template 使用",
    z.object({
      name: fields.name,
      project: ProjectKey.optional().describe("不给时所有项目可用"),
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
    "修改模板，不影响已建的 Issue",
    z.object({
      template: TemplateKey,
      version: z.number().int(),
      name: fields.name.optional(),
      title: fields.title.optional(),
      description: fields.description.optional(),
      acceptance: fields.acceptance.optional(),
      priority: fields.priority.optional(),
      labels: fields.labels.optional().describe("标签 ID，整体替换"),
      assignee: fields.assignee.optional(),
    }),
    TemplateResult,
  ),
  "template.delete": define(
    "删除模板，不影响已建的 Issue",
    z.object({ template: TemplateKey }),
    z.object({ id: z.string() }),
  ),
} as const;

export const templateQueries = {
  "template.list": define(
    "Issue 模板。给出项目时只列该项目可用的",
    z.object({ project: ProjectKey.optional() }),
    z.array(IssueTemplate),
  ),
} as const;
