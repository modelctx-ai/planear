import { z } from "zod";
import { type Definition, define, IssueKey, ProjectKey, page, StatusKey, text } from "./define.ts";
import { Filter, Sort } from "./filter.ts";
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
  timeZone: z.string().describe("IANA 时区，用于解释筛选中的自然日"),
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
  .object({ field: GroupField, labelGroup: text.optional().describe("标签组的 ID 或名称") })
  .refine((g) => (g.field === "label_group") === (g.labelGroup !== undefined), {
    message: "按标签组分组时须给出 labelGroup，其他情况不能给出",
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
  subGroupBy: GroupBy.nullable().default(null).describe("列表中的第二层分组"),
  sort: z.array(Sort).default([]),
  ended: EndedRange.default("all"),
  subIssues: z.boolean().default(true).describe("显示子任务"),
  nested: z.boolean().default(false).describe("列表中把子任务缩进到父任务之下"),
  emptyGroups: z.boolean().default(false).describe("列表中显示空分组"),
  properties: z.array(DisplayProperty).nullable().default(null).describe("为空时由客户端决定"),
});
export type ViewDisplay = z.infer<typeof ViewDisplay>;

export const ViewVisibility = z.enum(["private", "shared"]);

export const ViewProblem = z.object({
  kind: z.enum(["invalid", "disabled_label"]).describe("invalid 时视图无法打开，须改条件"),
  message: z.string(),
  path: z.string().nullable().describe("出问题的条件在 filter 中的位置"),
});
export type ViewProblem = z.infer<typeof ViewProblem>;

export const View = z.object({
  id: z.string(),
  name: z.string(),
  visibility: ViewVisibility,
  owner: MemberRef.nullable().describe("为空表示内置视图，不能修改"),
  projects: z.array(z.string()).describe("项目 ID，为空表示全部项目"),
  filter: Filter,
  display: ViewDisplay,
  favorite: z.boolean(),
  problems: z.array(ViewProblem),
  queryVersion: z.number().int().describe("范围或筛选变化时加一"),
  version: z.number().int(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type View = z.infer<typeof View>;

export const IssueGroup = z.object({
  key: z.string().nullable().describe("分组值，未指派或无标签时为空"),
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
  filter: Filter.describe("用它查询 issue.list 即得到同一口径的明细"),
});
export type Count = z.infer<typeof Count>;

const attention = {
  awaitingAnswer: Count.describe("等你答复"),
  pendingReview: Count.describe("待验收"),
  unattended: Count.describe("未接手"),
  stalled: Count.describe("停滞"),
  blocked: Count.describe("被阻塞"),
};

export const ProjectOverview = z.object({
  project: Project,
  ...attention,
  changes: z
    .object({ completed: z.number().int(), added: z.number().int(), canceled: z.number().int() })
    .nullable()
    .describe("since 之后完成、新增和取消的叶子数，未给出 since 时为空"),
});
export type ProjectOverview = z.infer<typeof ProjectOverview>;

const LabelResult = z.object({ label: Label });
const GroupResult = z.object({ group: LabelGroup });
const StatusResult = z.object({ status: StatusRef });
const ViewResult = z.object({ view: View });
const ViewKey = text.describe("视图 ID");
const Projects = z.array(ProjectKey).describe("为空表示全部项目");

export const organizeOperations = {
  "workspace.update": define(
    "修改工作空间名称或时区",
    z.object({ name: text.optional(), timeZone: text.optional() }),
    z.object({ workspace: Workspace }),
  ),
  "label_group.update": define(
    "修改标签组名称或选择方式",
    z.object({ group: text, name: text.optional(), exclusive: z.boolean().optional() }),
    GroupResult,
  ),
  "label.update": define(
    "修改或停用标签。停用后保留已有引用，禁止新增",
    z.object({
      label: text.describe("标签 ID"),
      name: text.optional(),
      group: text.nullable().optional().describe("移到该标签组，为空时不分组"),
      color: z.string().nullable().optional(),
      description: z.string().optional(),
      disabled: z.boolean().optional(),
    }),
    LabelResult,
  ),
  "status.create": define(
    "为项目新增状态，映射到一个公共阶段",
    z.object({
      project: ProjectKey,
      name: text,
      phase: Phase,
      position: z.number().int().min(0).optional().describe("从 0 开始，默认排在最后"),
    }),
    StatusResult,
  ),
  "status.update": define(
    "修改状态名称或顺序，所属阶段不能改",
    z.object({
      project: ProjectKey,
      status: StatusKey,
      name: text.optional(),
      position: z.number().int().min(0).optional(),
    }),
    StatusResult,
  ),
  "status.delete": define(
    "删除状态。仍有 Issue 使用时须指定同阶段的迁移目标",
    z.object({ project: ProjectKey, status: StatusKey, moveTo: StatusKey.optional() }),
    z.object({
      moved: z.number().int(),
      affectedViews: z
        .array(z.object({ id: z.string(), name: z.string() }))
        .describe("条件引用了该状态、需要维护者处理的视图"),
    }),
  ),

  "view.create": define(
    "保存视图",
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
    "修改本人维护的视图",
    z.object({
      view: ViewKey,
      version: z.number().int().describe("读取时的版本"),
      name: text.optional(),
      visibility: ViewVisibility.optional(),
      projects: Projects.optional(),
      filter: Filter.optional(),
      display: ViewDisplay.optional().describe("整体替换"),
    }),
    ViewResult,
  ),
  "view.copy": define("另存为个人视图", z.object({ view: ViewKey, name: text }), ViewResult),
  "view.delete": define(
    "删除本人维护的视图，不影响 Issue",
    z.object({ view: ViewKey }),
    z.object({ id: z.string() }),
  ),
  "view.favorite": define(
    "收藏或取消收藏视图",
    z.object({ view: ViewKey, favorite: z.boolean() }),
    ViewResult,
  ),
} as const satisfies Record<string, Definition>;

export const organizeQueries = {
  "workspace.get": define("工作空间", z.object({}), Workspace),
  "label_group.list": define("标签组", z.object({}), z.array(LabelGroup)),
  "view.list": define(
    "可见的视图",
    z.object({
      project: ProjectKey.optional().describe("只看限定在该项目的视图"),
      favorite: z.boolean().optional(),
    }),
    z.array(View),
  ),
  "view.get": define("视图定义", z.object({ view: ViewKey }), View),
  "view.issues": define(
    "打开视图",
    z.object({
      view: ViewKey,
      filter: Filter.optional().describe("临时条件，只会进一步收窄范围"),
      sort: z.array(Sort).optional().describe("默认使用视图的排序"),
      ...page,
    }),
    z.object({
      items: z.array(Issue),
      total: z.number().int(),
      completion: Completion.describe("结果中有效叶子的完成数"),
      nextCursor: z.string().nullable(),
    }),
  ),
  "view.explain": define(
    "解释单条 Issue 为何命中或未命中视图",
    z.object({ view: ViewKey, issue: IssueKey }),
    FilterMatch,
  ),
  "issue.groups": define(
    "按条件分组计数。多值标签可使同一 Issue 计入多组",
    z.object({ filter: Filter.optional(), groupBy: GroupBy }),
    z.object({ groups: z.array(IssueGroup), total: z.number().int().describe("唯一 Issue 数") }),
  ),
  overview: define(
    "总览：需要处理的事项与各项目进度",
    z.object({ since: z.iso.datetime().optional().describe("上次查看的时间") }),
    z.object({
      ...attention,
      blockers: z
        .array(Blocker.omit({ reason: true }).extend({ blocks: z.array(IssueRef) }))
        .describe("直接卡住别人的任务，卡住最多的在前"),
      completion: Completion.describe("全部项目合并后的完成数"),
      projects: z.array(ProjectOverview),
    }),
  ),
} as const satisfies Record<string, Definition>;
