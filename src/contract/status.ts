import { z } from "zod";
import { type Definition, define, ProjectKey, StatusKey, text } from "./define.ts";
import { tr } from "./locale.ts";
import { Phase, StatusRef } from "./types.ts";

const StatusResult = z.object({ status: StatusRef });

export const statusOperations = {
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
} as const satisfies Record<string, Definition>;
