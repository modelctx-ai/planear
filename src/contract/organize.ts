import { z } from "zod";
import { type Definition, define, IssueKey, ProjectKey, page, StatusKey, text } from "./define.ts";
import { Filter, Sort } from "./filter.ts";
import { tr } from "./locale.ts";
import {
  Blocker,
  Completion,
  Issue,
  IssueRef,
  Label,
  MemberRef,
  Phase,
  Project,
  StatusRef,
  Timestamp,
} from "./types.ts";

/** 工作空间、标签、状态、保存视图与总览。规则见 docs/design/classification-and-views.md。 */

export const Workspace = z.object({
  name: z.string(),
  timeZone: z
    .string()
    .describe(
      tr(
        "IANA 时区，用于解释筛选中的自然日",
        "IANA time zone used to resolve calendar days in filters",
      ),
    ),
});
export type Workspace = z.infer<typeof Workspace>;

export const LabelGroup = z.object({ id: z.string(), name: z.string(), exclusive: z.boolean() });
export type LabelGroup = z.infer<typeof LabelGroup>;

export const ViewLayout = z.enum(["list", "table", "board"]);
export const GroupField = z.enum([
  "project",
  "phase",
  "status",
  "assignee",
  "priority",
  "label_group",
  "milestone",
  "cycle",
  "team",
]);
export const GroupBy = z
  .object({
    field: GroupField,
    labelGroup: text.optional().describe(tr("标签组的 ID 或名称", "Label group ID or name")),
  })
  .refine((g) => (g.field === "label_group") === (g.labelGroup !== undefined), {
    error: () =>
      tr(
        "按标签组分组时须给出 labelGroup，其他情况不能给出",
        "labelGroup is required when grouping by label group and not allowed otherwise",
      ),
  });
export type GroupBy = z.infer<typeof GroupBy>;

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
    .describe(tr("列表中的第二层分组", "Second level of grouping in lists")),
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

export const IssueGroup = z.object({
  key: z
    .string()
    .nullable()
    .describe(tr("分组值，未指派或无标签时为空", "Group value. Null when unassigned or unlabeled")),
  name: z.string(),
  count: z.number().int(),
});
export type IssueGroup = z.infer<typeof IssueGroup>;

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

export const Count = z.object({
  count: z.number().int(),
  filter: Filter.describe(
    tr(
      "用它查询 issue.list 即得到同一口径的明细",
      "Query issue.list with this to get the matching issues",
    ),
  ),
});
export type Count = z.infer<typeof Count>;

const attention = {
  awaitingAnswer: Count.describe(tr("等你答复", "Awaiting your answer")),
  pendingReview: Count.describe(tr("待验收", "Awaiting review")),
  unattended: Count.describe(tr("未接手", "Unattended")),
  stalled: Count.describe(tr("停滞", "Stalled")),
  blocked: Count.describe(tr("被阻塞", "Blocked")),
};

export const ProjectOverview = z.object({
  project: Project,
  ...attention,
  changes: z
    .object({ completed: z.number().int(), added: z.number().int(), canceled: z.number().int() })
    .nullable()
    .describe(
      tr(
        "since 之后完成、新增和取消的叶子数，未给出 since 时为空",
        "Number of leaf issues done, added and canceled after since. Null when since is not given",
      ),
    ),
});
export type ProjectOverview = z.infer<typeof ProjectOverview>;

const LabelResult = z.object({ label: Label });
const GroupResult = z.object({ group: LabelGroup });
const StatusResult = z.object({ status: StatusRef });
const ViewResult = z.object({ view: View });
const ViewKey = text.describe(tr("视图 ID", "View ID"));
const Projects = z.array(ProjectKey).describe(tr("为空表示全部项目", "Empty means all projects"));

export const organizeOperations = {
  "workspace.update": define(
    tr("修改工作空间名称或时区", "Change the workspace name or time zone"),
    z.object({ name: text.optional(), timeZone: text.optional() }),
    z.object({ workspace: Workspace }),
  ),
  "label_group.update": define(
    tr("修改标签组名称或选择方式", "Change a label group's name or whether it is single-choice"),
    z.object({ group: text, name: text.optional(), exclusive: z.boolean().optional() }),
    GroupResult,
  ),
  "label.update": define(
    tr(
      "修改或停用标签。停用后保留已有引用，禁止新增",
      "Update or disable a label. A disabled label stays where it is used but cannot be added",
    ),
    z.object({
      label: text.describe(tr("标签 ID", "Label ID")),
      name: text.optional(),
      group: text
        .nullable()
        .optional()
        .describe(
          tr("移到该标签组，为空时不分组", "Move to this label group, or ungroup when null"),
        ),
      color: z.string().nullable().optional(),
      description: z.string().optional(),
      disabled: z.boolean().optional(),
    }),
    LabelResult,
  ),
  "status.create": define(
    tr("为项目新增状态，映射到一个公共阶段", "Add a status to a project, mapped to a shared phase"),
    z.object({
      project: ProjectKey,
      name: text,
      phase: Phase,
      position: z
        .number()
        .int()
        .min(0)
        .optional()
        .describe(tr("从 0 开始，默认排在最后", "Starts at 0. Last by default")),
    }),
    StatusResult,
  ),
  "status.update": define(
    tr(
      "修改状态名称或顺序，所属阶段不能改",
      "Change a status's name or order. Its phase cannot be changed",
    ),
    z.object({
      project: ProjectKey,
      status: StatusKey,
      name: text.optional(),
      position: z.number().int().min(0).optional(),
    }),
    StatusResult,
  ),
  "status.delete": define(
    tr(
      "删除状态。仍有 Issue 使用时须指定同阶段的迁移目标",
      "Delete a status. If issues still use it, give another status in the same phase to move them to",
    ),
    z.object({ project: ProjectKey, status: StatusKey, moveTo: StatusKey.optional() }),
    z.object({
      moved: z.number().int(),
      affectedViews: z
        .array(z.object({ id: z.string(), name: z.string() }))
        .describe(
          tr(
            "条件引用了该状态、需要维护者处理的视图",
            "Views whose conditions refer to the status and need fixing by their maintainers",
          ),
        ),
    }),
  ),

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

export const organizeQueries = {
  "workspace.get": define(tr("工作空间", "Get the workspace"), z.object({}), Workspace),
  "label_group.list": define(tr("标签组", "List label groups"), z.object({}), z.array(LabelGroup)),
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
  "issue.groups": define(
    tr(
      "按条件分组计数。多值标签可使同一 Issue 计入多组",
      "Count issues by group. An issue with several labels can count in several groups",
    ),
    z.object({ filter: Filter.optional(), groupBy: GroupBy }),
    z.object({
      groups: z.array(IssueGroup),
      total: z.number().int().describe(tr("唯一 Issue 数", "Number of unique issues")),
    }),
  ),
  overview: define(
    tr(
      "总览：需要处理的事项与各项目进度",
      "Overview: what needs attention, and the progress of each project",
    ),
    z.object({
      since: z.iso.datetime().optional().describe(tr("上次查看的时间", "Time of your last check")),
    }),
    z.object({
      ...attention,
      blockers: z
        .array(Blocker.omit({ reason: true }).extend({ blocks: z.array(IssueRef) }))
        .describe(
          tr(
            "直接卡住别人的任务，卡住最多的在前",
            "Issues that directly block others, those blocking the most first",
          ),
        ),
      completion: Completion.describe(
        tr("全部项目合并后的完成数", "Completion across all projects"),
      ),
      projects: z.array(ProjectOverview),
    }),
  ),
} as const satisfies Record<string, Definition>;
