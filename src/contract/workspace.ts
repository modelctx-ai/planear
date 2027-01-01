import { z } from "zod";
import { type Definition, define, text } from "./define.ts";
import { tr } from "./locale.ts";
import { Guidance } from "./types.ts";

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
  archiveMonths: z
    .number()
    .int()
    .nullable()
    .describe(
      tr(
        "已结束的任务和项目几个月没有动静后自动归档，为空时不自动",
        "Archive closed issues and projects after this many months without activity. null means never",
      ),
    ),
  guidance: Guidance,
});
export type Workspace = z.infer<typeof Workspace>;

export const workspaceOperations = {
  "workspace.update": define(
    tr(
      "修改工作空间名称、时区、自动归档的时间，或给 Agent 的说明。说明只有人能修改",
      "Change the workspace name, time zone, how soon closed work is archived, or the guidance for agents. Only a human can change the guidance",
    ),
    z.object({
      name: text.optional(),
      timeZone: text.optional(),
      archiveMonths: z.number().int().min(1).max(12).nullable().optional(),
      guidance: Guidance.optional(),
    }),
    z.object({ workspace: Workspace }),
  ),
} as const satisfies Record<string, Definition>;

export const workspaceQueries = {
  "workspace.get": define(tr("工作空间", "Get the workspace"), z.object({}), Workspace),
} as const satisfies Record<string, Definition>;
