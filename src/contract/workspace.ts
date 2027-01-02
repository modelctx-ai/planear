import { z } from "zod";
import { type Definition, define, ProjectKey, text } from "./define.ts";
import { tr } from "./locale.ts";
import { Guidance, Timestamp } from "./types.ts";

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
  cleanupSince: Timestamp.nullable().describe(
    tr(
      "自动清理开启的时间，为空时关闭。开启后，归档满 3 个月的项目被删除，删除 30 天后彻底清除",
      "When automatic cleanup was turned on, null when off. While on, projects archived for 3 months are deleted, and anything deleted for 30 days is permanently removed",
    ),
  ),
  guidance: Guidance,
  feedbackProject: z
    .string()
    .nullable()
    .describe(
      tr(
        "feedback.submit 存到哪个项目，短码。为空时第一次提交会新建一个",
        "Key of the project that feedback.submit writes to. When null, the first submission creates one",
      ),
    ),
  addresses: z
    .array(z.string())
    .describe(
      tr(
        "访问本服务用过的网址，如公网域名和内网地址，指向的是同一个 Signal",
        "URLs this service has been reached at, such as a public domain and a LAN address. They all lead to the same Signal",
      ),
    ),
});
export type Workspace = z.infer<typeof Workspace>;

export const workspaceOperations = {
  "workspace.update": define(
    tr(
      "修改工作空间名称、时区、自动归档的时间、自动清理、给 Agent 的说明，或反馈存到哪个项目。后三项只有人能修改",
      "Change the workspace name, time zone, how soon closed work is archived, automatic cleanup, the guidance for agents, or the project for feedback. Only a human can change the last three",
    ),
    z.object({
      name: text.optional(),
      timeZone: text.optional(),
      archiveMonths: z.number().int().min(1).max(12).nullable().optional(),
      cleanup: z
        .boolean()
        .optional()
        .describe(
          tr(
            "自动清理归档满 3 个月的项目。只有人能开关",
            "Automatically clean up projects archived for 3 months. Only a human can turn it on or off",
          ),
        ),
      guidance: Guidance.optional(),
      feedbackProject: ProjectKey.optional().describe(
        tr(
          "Agent 对 Signal 的反馈存到哪个项目。只有人能修改",
          "Project that collects agents' feedback on Signal. Only a human can change it",
        ),
      ),
    }),
    z.object({ workspace: Workspace }),
  ),
} as const satisfies Record<string, Definition>;

export const workspaceQueries = {
  "workspace.get": define(tr("工作空间", "Get the workspace"), z.object({}), Workspace),
} as const satisfies Record<string, Definition>;
