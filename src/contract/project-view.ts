import { z } from "zod";
import { type Definition, define, deleted, text } from "./define.ts";
import { tr } from "./locale.ts";
import { MemberRef, Priority, ProjectHealth, ProjectState, Timestamp } from "./types.ts";
import { EndedRange, ViewVisibility } from "./view.ts";

const none = tr("none 为未设置", "none means not set");
/** 各项之间同时满足，每项命中其中之一即可，空数组表示不限。 */
export const ProjectFilter = z.strictObject({
  state: z.array(ProjectState).default([]),
  health: z
    .array(z.enum([...ProjectHealth.options, "none"]))
    .default([])
    .describe(none),
  priority: z.array(Priority).default([]),
  lead: z
    .array(text)
    .default([])
    .describe(
      tr(
        `成员引用，"me" 为当前用户，${none}`,
        `Member references. "me" is the current user, ${none}`,
      ),
    ),
  team: z
    .array(text)
    .default([])
    .describe(tr(`团队引用，${none}`, `Team references. ${none}`)),
  label: z
    .array(text)
    .default([])
    .describe(tr(`标签 ID，${none}`, `Label IDs. ${none}`)),
});
export type ProjectFilter = z.infer<typeof ProjectFilter>;

export const ProjectGroupField = z.enum(["state", "health", "priority", "lead", "team"]);
export type ProjectGroupField = z.infer<typeof ProjectGroupField>;
export const ProjectProperty = z.enum([
  "identifier",
  "progress",
  "health",
  "priority",
  "lead",
  "team",
  "labels",
  "startDate",
  "targetDate",
  "issues",
  "state",
  "updated",
]);
export type ProjectProperty = z.infer<typeof ProjectProperty>;

/** 只影响网页怎么显示。 */
export const ProjectDisplay = z.object({
  layout: z.enum(["list", "board", "timeline"]).default("list"),
  groupBy: ProjectGroupField.nullable().default(null),
  sort: z
    .object({
      field: z.enum([
        "name",
        "priority",
        "targetDate",
        "startDate",
        "updatedAt",
        "createdAt",
        "completion",
      ]),
      direction: z.enum(["asc", "desc"]),
    })
    .nullable()
    .default(null),
  ended: EndedRange.default("all"),
  emptyGroups: z.boolean().default(false),
  properties: z
    .array(ProjectProperty)
    .nullable()
    .default(null)
    .describe(tr("为空时由客户端决定", "Decided by the client when null")),
});
export type ProjectDisplay = z.infer<typeof ProjectDisplay>;

export const ProjectView = z.object({
  id: z.string(),
  name: z.string(),
  visibility: ViewVisibility,
  owner: MemberRef,
  filter: ProjectFilter,
  display: ProjectDisplay,
  favorite: z.boolean(),
  version: z.number().int(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type ProjectView = z.infer<typeof ProjectView>;
const ProjectViewResult = z.object({ view: ProjectView });
const ViewKey = text.describe(tr("项目视图 ID", "Project view ID"));

export const projectViewOperations = {
  "project_view.create": define(
    tr("保存项目视图", "Save a project view"),
    z.object({
      name: text,
      visibility: ViewVisibility.default("private"),
      filter: ProjectFilter.prefault({}),
      display: ProjectDisplay.prefault({}),
    }),
    ProjectViewResult,
  ),

  "project_view.update": define(
    tr("修改本人维护的项目视图", "Update a project view you maintain"),
    z.object({
      view: ViewKey,
      version: z.number().int().describe(tr("读取时的版本", "The version you read")),
      name: text.optional(),
      visibility: ViewVisibility.optional(),
      filter: ProjectFilter.optional().describe(tr("整体替换", "Replaces the whole value")),
      display: ProjectDisplay.optional().describe(tr("整体替换", "Replaces the whole value")),
    }),
    ProjectViewResult,
  ),

  "project_view.delete": define(
    tr(
      "删除本人维护的项目视图，不影响项目",
      "Delete a project view you maintain. Projects are not affected",
    ),
    z.object({ view: ViewKey }),
    deleted,
  ),

  "project_view.favorite": define(
    tr("收藏或取消收藏项目视图", "Add or remove a project view from favorites"),
    z.object({ view: ViewKey, favorite: z.boolean() }),
    ProjectViewResult,
  ),
} as const satisfies Record<string, Definition>;

export const projectViewQueries = {
  "project_view.list": define(
    tr("可见的项目视图", "List visible project views"),
    z.object({}),
    z.array(ProjectView),
  ),
} as const satisfies Record<string, Definition>;
