import type { Cycle } from "../../contract/index.ts";
import type { Db } from "../../db/open.ts";
import { countMembers } from "../read.ts";
import type { Row } from "../tx.ts";

/** 按开始日期排列。当前周期为各团队最早的未结束周期。 */
export async function loadCycles(db: Db, teamId?: string): Promise<Cycle[]> {
  const rows = await db
    .selectFrom("cycle")
    .innerJoin("team", "team.id", "cycle.team_id")
    .selectAll("cycle")
    .select("team.key as team_key")
    .$if(teamId !== undefined, (q) => q.where("cycle.team_id", "=", teamId ?? ""))
    .orderBy("cycle.starts_on")
    .execute();
  const counts = await countMembers(
    db,
    "cycle_id",
    rows.filter((c) => !c.closed_at).map((c) => c.id),
  );
  const current = new Set<string>();
  return rows.map((c) => {
    const first = !c.closed_at && !current.has(c.team_id);
    if (first) current.add(c.team_id);
    return {
      id: c.id,
      number: c.number,
      name: c.name,
      teamKey: c.team_key,
      teamId: c.team_id,
      startsOn: c.starts_on,
      endsOn: c.ends_on,
      state: c.closed_at ? "closed" : first ? "current" : "upcoming",
      completion: counts.get(c.id) ?? { done: c.done ?? 0, total: c.total ?? 0 },
      closedAt: c.closed_at,
    };
  });
}

export async function loadCycle(db: Db, row: Pick<Row<"cycle">, "id" | "team_id">): Promise<Cycle> {
  const cycle = (await loadCycles(db, row.team_id)).find((c) => c.id === row.id);
  if (!cycle) throw new Error(`周期不存在：${row.id}`);
  return cycle;
}
