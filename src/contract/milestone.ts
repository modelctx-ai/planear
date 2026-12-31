import { z } from "zod";
import {
  type Definition,
  date,
  define,
  deleted,
  MilestoneKey,
  ProjectKey,
  text,
} from "./define.ts";
import { tr } from "./locale.ts";
import { Milestone } from "./types.ts";

const MilestoneResult = z.object({ milestone: Milestone });

export const milestoneOperations = {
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
} as const satisfies Record<string, Definition>;
