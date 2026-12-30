import { z } from "zod";
import {
  CycleKey,
  type Definition,
  define,
  MemberKey,
  MilestoneKey,
  ProjectKey,
  TeamKey,
  text,
} from "./define.ts";
import { EndedRange, ViewVisibility } from "./organize.ts";
import {
  Completion,
  CycleRef,
  MemberRef,
  Milestone,
  Priority,
  ProjectHealth,
  ProjectState,
  TeamRef,
  Timestamp,
} from "./types.ts";

/** 团队、周期、里程碑与项目视图。规则见 docs/design/teams-and-cycles.md。 */

const date = z.iso.date();
const Key = z.string().regex(/^[A-Z][A-Z0-9]{0,9}$/, "短码为 1–10 位大写字母或数字，以字母开头");

export const Cycle = CycleRef.extend({
  teamId: z.string(),
  startsOn: z.string(),
  endsOn: z.string(),
  state: z
    .enum(["closed", "current", "upcoming"])
    .describe("current 为最早的未结束周期，与日期无关"),
  completion: Completion.describe("其中全部未取消、未归档的任务；已结束的为结束时的数目"),
  closedAt: Timestamp.nullable(),
});
export type Cycle = z.infer<typeof Cycle>;

export const Team = TeamRef.extend({
  description: z.string(),
  members: z.array(MemberRef),
  currentCycle: Cycle.nullable(),
});
export type Team = z.infer<typeof Team>;

const none = "none 为未设置";
/** 各项之间同时满足，每项命中其中之一即可，空数组表示不限。 */
export const ProjectFilter = z.strictObject({
  state: z.array(ProjectState).default([]),
  health: z
    .array(z.enum([...ProjectHealth.options, "none"]))
    .default([])
    .describe(none),
  priority: z.array(Priority).default([]),
  lead: z.array(text).default([]).describe(`成员引用，"me" 为当前用户，${none}`),
  team: z.array(text).default([]).describe(`团队引用，${none}`),
  label: z.array(text).default([]).describe(`标签 ID，${none}`),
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
  properties: z.array(ProjectProperty).nullable().default(null).describe("为空时由客户端决定"),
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

const TeamResult = z.object({ team: Team });
const CycleResult = z.object({ cycle: Cycle });
const MilestoneResult = z.object({ milestone: Milestone });
const ProjectViewResult = z.object({ view: ProjectView });
const ViewKey = text.describe("项目视图 ID");
const deleted = z.object({ id: z.string() });
const cycleTarget = {
  team: TeamKey.optional().describe("用编号或 current 指定周期时必填"),
  cycle: CycleKey,
};

export const teamOperations = {
  "team.create": define(
    "新建团队",
    z.object({
      key: Key,
      name: text,
      description: z.string().default(""),
      members: z.array(MemberKey).default(["me"]),
    }),
    TeamResult,
  ),
  "team.update": define(
    "修改团队或增减成员",
    z.object({
      team: TeamKey,
      key: Key.optional(),
      name: text.optional(),
      description: z.string().optional(),
      addMembers: z.array(MemberKey).default([]),
      removeMembers: z.array(MemberKey).default([]),
    }),
    TeamResult,
  ),
  "team.delete": define("删除没有项目和周期的团队", z.object({ team: TeamKey }), deleted),

  "cycle.create": define(
    "为团队新建周期",
    z.object({
      team: TeamKey,
      name: text.optional(),
      startsOn: date.optional().describe("默认接在最后一个周期之后，没有则为今天"),
      endsOn: date.optional().describe("含当日。默认与上一个周期等长，没有则为两周"),
    }),
    CycleResult,
  ),
  "cycle.update": define(
    "修改未结束周期的名称或日期",
    z.object({
      ...cycleTarget,
      name: text.nullable().optional(),
      startsOn: date.optional(),
      endsOn: date.optional(),
    }),
    CycleResult,
  ),
  "cycle.close": define(
    "结束当前周期，把未完成的任务移到下一个周期",
    z.object({
      ...cycleTarget,
      moveTo: CycleKey.nullable()
        .optional()
        .describe("未完成任务的去处，默认下一个周期；为空时只移出"),
    }),
    CycleResult.extend({ moved: z.number().int() }),
  ),
  "cycle.delete": define("删除未结束的周期，任务保留", z.object(cycleTarget), deleted),

  "milestone.create": define(
    "为项目新建里程碑",
    z.object({
      project: ProjectKey,
      name: text,
      description: z.string().default(""),
      targetDate: date.nullable().default(null),
    }),
    MilestoneResult,
  ),
  "milestone.update": define(
    "修改里程碑或调整次序",
    z.object({
      project: ProjectKey,
      milestone: MilestoneKey,
      name: text.optional(),
      description: z.string().optional(),
      targetDate: date.nullable().optional(),
      position: z.number().int().min(0).optional().describe("从 0 开始"),
    }),
    MilestoneResult,
  ),
  "milestone.delete": define(
    "删除里程碑，任务保留",
    z.object({ project: ProjectKey, milestone: MilestoneKey }),
    deleted,
  ),

  "project_view.create": define(
    "保存项目视图",
    z.object({
      name: text,
      visibility: ViewVisibility.default("private"),
      filter: ProjectFilter.prefault({}),
      display: ProjectDisplay.prefault({}),
    }),
    ProjectViewResult,
  ),
  "project_view.update": define(
    "修改本人维护的项目视图",
    z.object({
      view: ViewKey,
      version: z.number().int().describe("读取时的版本"),
      name: text.optional(),
      visibility: ViewVisibility.optional(),
      filter: ProjectFilter.optional().describe("整体替换"),
      display: ProjectDisplay.optional().describe("整体替换"),
    }),
    ProjectViewResult,
  ),
  "project_view.delete": define(
    "删除本人维护的项目视图，不影响项目",
    z.object({ view: ViewKey }),
    deleted,
  ),
  "project_view.favorite": define(
    "收藏或取消收藏项目视图",
    z.object({ view: ViewKey, favorite: z.boolean() }),
    ProjectViewResult,
  ),
} as const satisfies Record<string, Definition>;

export const teamQueries = {
  "team.list": define(
    "团队、成员与当前周期",
    z.object({ mine: z.boolean().default(false).describe("只看我所在的团队") }),
    z.array(Team),
  ),
  "cycle.list": define("团队的周期，按次序", z.object({ team: TeamKey }), z.array(Cycle)),
  "cycle.get": define("周期进度", z.object(cycleTarget), Cycle),
  "project_view.list": define("可见的项目视图", z.object({}), z.array(ProjectView)),
} as const satisfies Record<string, Definition>;
