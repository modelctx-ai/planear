import { z } from "zod";
import { type Definition, define, IssueKey, ProjectKey, page, text } from "./define.ts";
import { Filter, Sort } from "./filter.ts";
import { GroupBy } from "./issue-group.ts";
import { tr } from "./locale.ts";
import { Completion, Issue, MemberRef, Timestamp } from "./types.ts";

export const ViewLayout = z.enum(["list", "table", "board"]);

export const DisplayProperty = z.enum([
  "identifier",
  "status",
  "priority",
  "project",
  "labels",
  "subIssues",
  "dueDate",
  "milestone",
  "cycle",
  "creator",
  "claimant",
  "assignee",
  "created",
  "updated",
]);
export type DisplayProperty = z.infer<typeof DisplayProperty>;

/** 已结束的任务显示多久以内的。 */
export const EndedRange = z.enum(["all", "day", "week", "month", "none"]);
export type EndedRange = z.infer<typeof EndedRange>;

/** 只影响网页怎么显示。读取视图、领取和订阅都不受它影响。 */
export const ViewDisplay = z.object({
  layout: ViewLayout.default("list"),
  groupBy: GroupBy.nullable().default(null),
  subGroupBy: GroupBy.nullable()
    .default(null)
    .describe(
      tr("第二层分组，看板中为横向泳道", "Second level of grouping. Horizontal lanes on boards"),
    ),
  sort: z.array(Sort).default([]),
  ended: EndedRange.default("all"),
  subIssues: z.boolean().default(true).describe(tr("显示子任务", "Show sub-issues")),
  nested: z
    .boolean()
    .default(false)
    .describe(tr("列表中把子任务缩进到父任务之下", "Nest sub-issues under their parent in lists")),
  emptyGroups: z
    .boolean()
    .default(false)
    .describe(tr("列表中显示空分组", "Show empty groups in lists")),
  hiddenGroups: z
    .array(z.string())
    .default([])
    .describe(tr("看板中收起的列，为分组值", "Collapsed board columns, as group values")),
  properties: z
    .array(DisplayProperty)
    .nullable()
    .default(null)
    .describe(tr("为空时由客户端决定", "Decided by the client when null")),
});
export type ViewDisplay = z.infer<typeof ViewDisplay>;

export const ViewVisibility = z.enum(["private", "shared"]);

export const ViewProblem = z.object({
  kind: z
    .enum(["invalid", "disabled_label"])
    .describe(
      tr(
        "invalid 时视图无法打开，须改条件",
        "An invalid view cannot be opened until its conditions are fixed",
      ),
    ),
  message: z.string(),
  path: z
    .string()
    .nullable()
    .describe(
      tr("出问题的条件在 filter 中的位置", "Position of the faulty condition in the filter"),
    ),
});
export type ViewProblem = z.infer<typeof ViewProblem>;

export const View = z.object({
  id: z.string(),
  name: z.string(),
  visibility: ViewVisibility,
  owner: MemberRef.nullable().describe(
    tr("为空表示内置视图，不能修改", "Null for built-in views, which cannot be edited"),
  ),
  projects: z
    .array(z.string())
    .describe(tr("项目 ID，为空表示全部项目", "Project IDs. Empty means all projects")),
  filter: Filter,
  display: ViewDisplay,
  favorite: z.boolean(),
  problems: z.array(ViewProblem),
  queryVersion: z
    .number()
    .int()
    .describe(tr("范围或筛选变化时加一", "Increases when the scope or filter changes")),
  version: z.number().int(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type View = z.infer<typeof View>;

/** 条件树中每个节点是否命中。 */
export interface FilterMatch {
  matched: boolean;
  condition?: unknown;
  all?: FilterMatch[] | undefined;
  any?: FilterMatch[] | undefined;
}
export const FilterMatch: z.ZodType<FilterMatch> = z.lazy(() =>
  z.object({
    matched: z.boolean(),
    condition: z.unknown().optional(),
    all: z.array(FilterMatch).optional(),
    any: z.array(FilterMatch).optional(),
  }),
);
const ViewResult = z.object({ view: View });
const ViewKey = text.describe(tr("视图 ID", "View ID"));
const Projects = z.array(ProjectKey).describe(tr("为空表示全部项目", "Empty means all projects"));

export const viewOperations = {
  "view.create": define(
    tr("保存视图", "Save a view"),
    z.object({
      name: text,
      visibility: ViewVisibility.default("private"),
      projects: Projects.default([]),
      filter: Filter.default({ all: [] }),
      display: ViewDisplay.prefault({}),
    }),
    ViewResult,
  ),

  "view.update": define(
    tr("修改本人维护的视图", "Update a view you maintain"),
    z.object({
      view: ViewKey,
      version: z.number().int().describe(tr("读取时的版本", "The version you read")),
      name: text.optional(),
      visibility: ViewVisibility.optional(),
      projects: Projects.optional(),
      filter: Filter.optional(),
      display: ViewDisplay.optional().describe(tr("整体替换", "Replaces the whole value")),
    }),
    ViewResult,
  ),

  "view.copy": define(
    tr("另存为个人视图", "Save a personal copy of a view"),
    z.object({ view: ViewKey, name: text }),
    ViewResult,
  ),

  "view.delete": define(
    tr("删除本人维护的视图，不影响 Issue", "Delete a view you maintain. Issues are not affected"),
    z.object({ view: ViewKey }),
    z.object({ id: z.string() }),
  ),

  "view.favorite": define(
    tr("收藏或取消收藏视图", "Add or remove a view from favorites"),
    z.object({ view: ViewKey, favorite: z.boolean() }),
    ViewResult,
  ),
} as const satisfies Record<string, Definition>;

export const viewQueries = {
  "view.list": define(
    tr("可见的视图", "List visible views"),
    z.object({
      project: ProjectKey.optional().describe(
        tr("只看限定在该项目的视图", "Only views limited to this project"),
      ),
      favorite: z.boolean().optional(),
    }),
    z.array(View),
  ),

  "view.get": define(tr("视图定义", "Get a view's definition"), z.object({ view: ViewKey }), View),

  "view.issues": define(
    tr("打开视图", "Open a view"),
    z.object({
      view: ViewKey,
      filter: Filter.optional().describe(
        tr("临时条件，只会进一步收窄范围", "Temporary filter. Only narrows the scope further"),
      ),
      sort: z
        .array(Sort)
        .optional()
        .describe(tr("默认使用视图的排序", "Uses the view's order by default")),
      ...page,
    }),
    z.object({
      items: z.array(Issue),
      total: z.number().int(),
      completion: Completion.describe(
        tr("结果中有效叶子的完成数", "Completion of the active leaf issues in the result"),
      ),
      nextCursor: z.string().nullable(),
    }),
  ),

  "view.explain": define(
    tr("解释单条 Issue 为何命中或未命中视图", "Explain why an issue does or does not match a view"),
    z.object({ view: ViewKey, issue: IssueKey }),
    FilterMatch,
  ),
} as const satisfies Record<string, Definition>;
