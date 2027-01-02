import type { Workspace } from "../../contract/index.ts";
import type { Db } from "../../db/open.ts";
import type { Readers } from "./context.ts";

export async function readWorkspace(db: Db): Promise<Workspace> {
  const row = await db
    .selectFrom("workspace")
    .leftJoin("project", "project.id", "workspace.feedback_project_id")
    .selectAll("workspace")
    .select("project.key as feedback_project")
    .executeTakeFirstOrThrow();
  const addresses = await db.selectFrom("address").select("origin").orderBy("origin").execute();
  return {
    name: row.name,
    timeZone: row.time_zone,
    archiveMonths: row.archive_months,
    cleanupSince: row.cleanup_since,
    guidance: row.guidance,
    feedbackProject: row.feedback_project,
    addresses: addresses.map(({ origin }) => origin),
  };
}

/** 领取时给 Agent 的说明，空的不列。 */
export async function guidanceFor(db: Db, projectId: string) {
  const project = await db
    .selectFrom("project")
    .select("guidance")
    .where("id", "=", projectId)
    .executeTakeFirstOrThrow();
  return [
    { scope: "workspace" as const, text: (await readWorkspace(db)).guidance },
    { scope: "project" as const, text: project.guidance },
  ].filter(({ text }) => text.trim());
}

export const workspaceReaders: Readers<"workspace.get"> = {
  "workspace.get": ({ db }) => readWorkspace(db),
};
