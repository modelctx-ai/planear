import { z } from "zod";
import { Body, define, ProjectKey, page, text } from "./define.ts";
import { ProjectHealth, Reaction, SessionRef, Timestamp } from "./types.ts";

export const ProjectUpdate = z.object({
  id: z.string(),
  projectId: z.string(),
  health: ProjectHealth,
  progress: z.string().nullable().describe("一句话现状"),
  body: z.string(),
  by: SessionRef,
  reactions: z.array(Reaction),
  createdAt: Timestamp,
  editedAt: Timestamp.nullable(),
});
export type ProjectUpdate = z.infer<typeof ProjectUpdate>;

const UpdateKey = text.describe("项目动态 ID");
const UpdateResult = z.object({ update: ProjectUpdate });

export const projectUpdateOperations = {
  "project_update.create": define(
    "发布项目动态，同时更新项目的健康度和现状，并通知负责人",
    z.object({
      project: ProjectKey,
      health: ProjectHealth,
      progress: text.optional().describe("一句话现状。不给时沿用项目原有的"),
      body: Body.describe("Markdown。上次以来的进展、风险和接下来要做的"),
    }),
    UpdateResult,
  ),
  "project_update.update": define(
    "编辑本人发布的项目动态的正文",
    z.object({ update: UpdateKey, body: Body }),
    UpdateResult,
  ),
  "project_update.delete": define(
    "删除本人发布的项目动态，不改变项目的健康度",
    z.object({ update: UpdateKey }),
    z.object({ id: z.string() }),
  ),
} as const;

export const projectUpdateQueries = {
  "project_update.list": define(
    "项目动态，最近的在前",
    z.object({ project: ProjectKey, ...page }),
    z.object({ items: z.array(ProjectUpdate), nextCursor: z.string().nullable() }),
  ),
} as const;
