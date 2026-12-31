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
import { tr } from "./locale.ts";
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
const Key = z.string().regex(/^[A-Z][A-Z0-9]{0,9}$/, {
  error: () =>
    tr(
      "短码为 1–10 位大写字母或数字，以字母开头",
      "A key is 1–10 uppercase letters or digits, starting with a letter",
    ),
});

export const Cycle = CycleRef.extend({
  teamId: z.string(),
  startsOn: z.string(),
  endsOn: z.string(),
  state: z
    .enum(["closed", "current", "upcoming"])
    .describe(
      tr(
        "current 为最早的未结束周期，与日期无关",
        "current is the earliest open cycle, regardless of dates",
      ),
    ),
  completion: Completion.describe(
    tr(
      "其中全部未取消、未归档的任务；已结束的为结束时的数目",
      "All issues in it that are not canceled or archived. For a completed cycle, the numbers when it was completed",
    ),
  ),
  closedAt: Timestamp.nullable(),
});
export type Cycle = z.infer<typeof Cycle>;

export const Team = TeamRef.extend({
  description: z.string(),
  members: z.array(MemberRef),
  currentCycle: Cycle.nullable(),
});
export type Team = z.infer<typeof Team>;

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

const TeamResult = z.object({ team: Team });
const CycleResult = z.object({ cycle: Cycle });
const MilestoneResult = z.object({ milestone: Milestone });
const ProjectViewResult = z.object({ view: ProjectView });
const ViewKey = text.describe(tr("项目视图 ID", "Project view ID"));
const deleted = z.object({ id: z.string() });
const cycleTarget = {
  team: TeamKey.optional().describe(
    tr(
      "用编号或 current 指定周期时必填",
      "Required when the cycle is given by number or as current",
    ),
  ),
  cycle: CycleKey,
};

export const teamOperations = {
  "team.create": define(
    tr("新建团队", "Create a team"),
    z.object({
      key: Key,
      name: text,
      description: z.string().default(""),
      members: z.array(MemberKey).default(["me"]),
    }),
    TeamResult,
  ),
  "team.update": define(
    tr("修改团队或增减成员", "Update a team, or add and remove members"),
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
  "team.delete": define(
    tr("删除没有项目和周期的团队", "Delete a team that has no projects or cycles"),
    z.object({ team: TeamKey }),
    deleted,
  ),

  "cycle.create": define(
    tr("为团队新建周期", "Create a cycle for a team"),
    z.object({
      team: TeamKey,
      name: text.optional(),
      startsOn: date
        .optional()
        .describe(
          tr(
            "默认接在最后一个周期之后，没有则为今天",
            "By default follows the last cycle, or today when there is none",
          ),
        ),
      endsOn: date
        .optional()
        .describe(
          tr(
            "含当日。默认与上一个周期等长，没有则为两周",
            "Inclusive. By default as long as the previous cycle, or two weeks when there is none",
          ),
        ),
    }),
    CycleResult,
  ),
  "cycle.update": define(
    tr("修改未结束周期的名称或日期", "Change the name or dates of an open cycle"),
    z.object({
      ...cycleTarget,
      name: text.nullable().optional(),
      startsOn: date.optional(),
      endsOn: date.optional(),
    }),
    CycleResult,
  ),
  "cycle.close": define(
    tr(
      "结束当前周期，把未完成的任务移到下一个周期",
      "Complete the current cycle and move unfinished issues to the next one",
    ),
    z.object({
      ...cycleTarget,
      moveTo: CycleKey.nullable()
        .optional()
        .describe(
          tr(
            "未完成任务的去处，默认下一个周期；为空时只移出",
            "Where unfinished issues go. The next cycle by default. When null, they are only removed from this one",
          ),
        ),
    }),
    CycleResult.extend({ moved: z.number().int() }),
  ),
  "cycle.delete": define(
    tr("删除未结束的周期，任务保留", "Delete an open cycle, keeping its issues"),
    z.object(cycleTarget),
    deleted,
  ),

  "milestone.create": define(
    tr("为项目新建里程碑", "Create a milestone for a project"),
    z.object({
      project: ProjectKey,
      name: text,
      description: z.string().default(""),
      targetDate: date.nullable().default(null),
    }),
    MilestoneResult,
  ),
  "milestone.update": define(
    tr("修改里程碑或调整次序", "Update or reorder a milestone"),
    z.object({
      project: ProjectKey,
      milestone: MilestoneKey,
      name: text.optional(),
      description: z.string().optional(),
      targetDate: date.nullable().optional(),
      position: z.number().int().min(0).optional().describe(tr("从 0 开始", "Starts at 0")),
    }),
    MilestoneResult,
  ),
  "milestone.delete": define(
    tr("删除里程碑，任务保留", "Delete a milestone, keeping its issues"),
    z.object({ project: ProjectKey, milestone: MilestoneKey }),
    deleted,
  ),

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

export const teamQueries = {
  "team.list": define(
    tr("团队、成员与当前周期", "List teams with their members and current cycle"),
    z.object({
      mine: z.boolean().default(false).describe(tr("只看我所在的团队", "Only teams I belong to")),
    }),
    z.array(Team),
  ),
  "cycle.list": define(
    tr("团队的周期，按次序", "List the cycles of a team, in order"),
    z.object({ team: TeamKey }),
    z.array(Cycle),
  ),
  "cycle.get": define(tr("周期进度", "Get the progress of a cycle"), z.object(cycleTarget), Cycle),
  "project_view.list": define(
    tr("可见的项目视图", "List visible project views"),
    z.object({}),
    z.array(ProjectView),
  ),
} as const satisfies Record<string, Definition>;
