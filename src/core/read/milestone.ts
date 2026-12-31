import type { Milestone } from "../../contract/index.ts";
import type { Db } from "../../db/open.ts";
import { required } from "../lookup.ts";
import { countMembers } from "./completion.ts";

/** 按项目分组，各组按次序。 */
export async function loadMilestones(
  db: Db,
  projectId?: string,
): Promise<Map<string, Milestone[]>> {
  const rows = await db
    .selectFrom("milestone")
    .selectAll()
    .$if(projectId !== undefined, (q) => q.where("project_id", "=", projectId ?? ""))
    .orderBy("position")
    .execute();
  const counts = await countMembers(
    db,
    "milestone_id",
    rows.map((m) => m.id),
  );
  const byProject = new Map<string, Milestone[]>();
  for (const m of rows) {
    const own = byProject.get(m.project_id) ?? [];
    byProject.set(m.project_id, own);
    own.push({
      id: m.id,
      name: m.name,
      description: m.description,
      targetDate: m.target_date,
      completion: required(counts, m.id),
    });
  }
  return byProject;
}
