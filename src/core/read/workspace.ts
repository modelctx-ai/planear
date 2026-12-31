import type { Workspace } from "../../contract/index.ts";
import type { Db } from "../../db/open.ts";
import type { Readers } from "./context.ts";

export async function readWorkspace(db: Db): Promise<Workspace> {
  const row = await db.selectFrom("workspace").selectAll().executeTakeFirstOrThrow();
  return { name: row.name, timeZone: row.time_zone, archiveMonths: row.archive_months };
}

export const workspaceReaders: Readers<"workspace.get"> = {
  "workspace.get": ({ db }) => readWorkspace(db),
};
