import { z } from "zod";
import { type Definition, define, text } from "./define.ts";
import { tr } from "./locale.ts";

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

export const workspaceOperations = {
  "workspace.update": define(
    tr("修改工作空间名称或时区", "Change the workspace name or time zone"),
    z.object({ name: text.optional(), timeZone: text.optional() }),
    z.object({ workspace: Workspace }),
  ),
} as const satisfies Record<string, Definition>;

export const workspaceQueries = {
  "workspace.get": define(tr("工作空间", "Get the workspace"), z.object({}), Workspace),
} as const satisfies Record<string, Definition>;
