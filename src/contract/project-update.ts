import { z } from "zod";
import { Body, define, ProjectKey, page, text } from "./define.ts";
import { tr } from "./locale.ts";
import { ProjectHealth, Reaction, SessionRef, Timestamp } from "./types.ts";

export const ProjectUpdate = z.object({
  id: z.string(),
  projectId: z.string(),
  health: ProjectHealth,
  progress: z.string().nullable().describe(tr("一句话现状", "Status in one sentence")),
  body: z.string(),
  by: SessionRef,
  reactions: z.array(Reaction),
  createdAt: Timestamp,
  editedAt: Timestamp.nullable(),
});
export type ProjectUpdate = z.infer<typeof ProjectUpdate>;

const UpdateKey = text.describe(tr("项目动态 ID", "Project update ID"));
const UpdateResult = z.object({ update: ProjectUpdate });

export const projectUpdateOperations = {
  "project_update.create": define(
    tr(
      "发布项目动态，同时更新项目的健康度和现状，并通知负责人",
      "Post a project update, set the project's health and status with it, and notify the lead",
    ),
    z.object({
      project: ProjectKey,
      health: ProjectHealth,
      progress: text
        .optional()
        .describe(
          tr(
            "一句话现状。不给时沿用项目原有的",
            "Status in one sentence. Omit to keep the current one",
          ),
        ),
      body: Body.describe(
        tr(
          "Markdown。上次以来的进展、风险和接下来要做的",
          "Markdown. Progress since the last update, risks and what comes next",
        ),
      ),
    }),
    UpdateResult,
  ),
  "project_update.update": define(
    tr("编辑本人发布的项目动态的正文", "Edit the body of a project update you posted"),
    z.object({ update: UpdateKey, body: Body }),
    UpdateResult,
  ),
  "project_update.delete": define(
    tr(
      "删除本人发布的项目动态，不改变项目的健康度",
      "Delete a project update you posted. The project's health does not change",
    ),
    z.object({ update: UpdateKey }),
    z.object({ id: z.string() }),
  ),
} as const;

export const projectUpdateQueries = {
  "project_update.list": define(
    tr("项目动态，最近的在前", "List project updates, most recent first"),
    z.object({ project: ProjectKey, ...page }),
    z.object({ items: z.array(ProjectUpdate), nextCursor: z.string().nullable() }),
  ),
} as const;

export const ProjectUpdateRef = z.object({
  id: z.string(),
  projectId: z.string(),
  health: ProjectHealth,
});
export type ProjectUpdateRef = z.infer<typeof ProjectUpdateRef>;
