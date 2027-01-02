import { z } from "zod";
import { appearanceInput } from "./appearance.ts";
import {
  type Definition,
  date,
  define,
  LabelKey,
  MemberKey,
  ProjectKey,
  ShortKey,
  TeamKey,
  text,
} from "./define.ts";
import { tr } from "./locale.ts";
import { ProjectFilter } from "./project-view.ts";
import {
  Guidance,
  LinkInput,
  Priority,
  Project,
  ProjectHealth,
  ProjectState,
  ReviewMode,
} from "./types.ts";

const labelChange = {
  addLabels: z
    .array(LabelKey)
    .optional()
    .describe(
      tr("单选组会替换原标签", "In a single-choice group, the new label replaces the old one"),
    ),
  removeLabels: z.array(LabelKey).optional(),
};
const Repositories = z
  .array(text)
  .describe(
    tr(
      "代码仓库，填主页或克隆地址，可以有多个",
      "Code repositories, as page or clone URLs. There can be several",
    ),
  );

export const projectOperations = {
  "project.create": define(
    tr("新建项目，附带默认状态", "Create a project with default statuses"),
    z.object({
      key: ShortKey,
      name: text,
      ...appearanceInput,
      goal: z.string().default(""),
      description: z.string().default(""),
      repositories: Repositories.default([]),
      links: z.array(LinkInput).default([]),
      state: ProjectState.default("active"),
      priority: Priority.default("none"),
      startDate: date.nullable().default(null),
      targetDate: date.nullable().default(null),
      lead: MemberKey.optional().describe(tr("项目负责人", "Project lead")),
      team: TeamKey.optional(),
      labels: z.array(LabelKey).default([]),
      reviewMode: ReviewMode.default("peer"),
      stallMinutes: z.number().int().positive().default(120),
    }),
    z.object({ project: Project }),
  ),

  "project.update": define(
    tr(
      "修改项目属性、团队、标签、健康度或一句话现状。换团队会让任务移出原团队未结束的周期。只有人能修改默认验收方式和给 Agent 的说明",
      "Update a project's properties, team, labels, health or one-line progress. Changing the team moves issues out of the old team's open cycles. Only a human can change the default review mode and the guidance for agents",
    ),
    z.object({
      project: ProjectKey,
      version: z.number().int(),
      name: text.optional(),
      ...appearanceInput,
      goal: z.string().optional(),
      description: z.string().optional(),
      repositories: Repositories.optional(),
      links: z.array(LinkInput).optional(),
      state: ProjectState.optional(),
      priority: Priority.optional(),
      health: ProjectHealth.nullable().optional(),
      startDate: date.nullable().optional(),
      targetDate: date.nullable().optional(),
      lead: MemberKey.nullable().optional(),
      team: TeamKey.nullable().optional(),
      ...labelChange,
      reviewMode: ReviewMode.optional(),
      stallMinutes: z.number().int().positive().optional(),
      progress: text.nullable().optional(),
      guidance: Guidance.optional(),
    }),
    z.object({ project: Project }),
  ),

  "project.update_many": define(
    tr(
      "批量修改多个项目，做相同的改动，全部成功或全部不改",
      "Make the same change to several projects in bulk. All succeed or none change",
    ),
    z
      .object({
        projects: z.array(ProjectKey).min(1).max(200),
        state: ProjectState.optional(),
        priority: Priority.optional(),
        health: ProjectHealth.nullable().optional(),
        startDate: date.nullable().optional(),
        targetDate: date.nullable().optional(),
        lead: MemberKey.nullable().optional(),
        team: TeamKey.nullable().optional(),
        ...labelChange,
      })
      .refine(
        ({ projects: _, ...changes }) => Object.values(changes).some((v) => v !== undefined),
        {
          error: () => tr("须给出至少一项修改", "Give at least one change"),
        },
      ),
    z.object({ projects: z.array(Project) }),
  ),

  "project.archive": define(
    tr(
      "归档已完成或已取消的项目，从项目目录隐藏，可恢复。其中须没有未结束的任务",
      "Archive a completed or canceled project, hiding it from the project list. Can be restored. All of its issues must be closed",
    ),
    z.object({ project: ProjectKey }),
    z.object({ project: Project }),
  ),

  "project.restore": define(
    tr("恢复已归档或已删除的项目", "Restore an archived or deleted project"),
    z.object({ project: ProjectKey }),
    z.object({ project: Project }),
  ),
} as const satisfies Record<string, Definition>;

export const projectQueries = {
  "project.list": define(
    tr("项目目录", "List projects"),
    z.object({
      view: text.optional().describe(tr("项目视图 ID", "Project view ID")),
      filter: ProjectFilter.optional().describe(tr("进一步收窄范围", "Narrows the scope further")),
      archived: z.boolean().default(false).describe(tr("只看已归档的", "Only archived ones")),
      deleted: z.boolean().default(false).describe(tr("只看已删除的", "Only deleted ones")),
    }),
    z.array(Project),
  ),

  "project.get": define(
    tr("项目详情", "Get project details"),
    z.object({ project: ProjectKey }),
    Project,
  ),
} as const satisfies Record<string, Definition>;
