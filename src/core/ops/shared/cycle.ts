import type { EventPayloads } from "../../../contract/index.ts";
import { addDays, dayOf, inOrder } from "../../filter/day.ts";
import { countMembers } from "../../read/completion.ts";
import { readWorkspace } from "../../read/workspace.ts";
import { newId, type Row, type Tx } from "../../tx.ts";
import { patchEach, UNFINISHED } from "./issue.ts";

export const today = async (tx: Tx) => dayOf(tx.now, (await readWorkspace(tx.db)).timeZone);

export const emitCycle = (
  tx: Tx,
  cycle: Pick<Row<"cycle">, "id" | "team_id" | "number">,
  action: EventPayloads["cycle.updated"]["action"],
) =>
  tx.emit(
    "cycle.updated",
    { projectId: null },
    { cycleId: cycle.id, teamId: cycle.team_id, number: cycle.number, action },
  );

export const issuesIn = async (tx: Tx, cycleId: string, unfinishedOnly = false) => {
  const rows = await tx.db
    .selectFrom("issue")
    .innerJoin("status", "status.id", "issue.status_id")
    .innerJoin("project", "project.id", "issue.project_id")
    .select("issue.id")
    .where("issue.cycle_id", "=", cycleId)
    .$if(unfinishedOnly, (q) => q.where("status.phase", "in", UNFINISHED))
    .orderBy("project.key")
    .orderBy("issue.number")
    .execute();
  return rows.map((row) => row.id);
};

export const cyclesOf = (tx: Tx, teamId: string) =>
  tx.db
    .selectFrom("cycle")
    .selectAll()
    .where("team_id", "=", teamId)
    .orderBy("starts_on")
    .execute();

/** 编号接在已有周期之后的新周期，尚未写入。 */
export const draftCycle = (
  tx: Tx,
  teamId: string,
  existing: Row<"cycle">[],
  dates: { starts_on: string; ends_on: string },
  name: string | null = null,
): Row<"cycle"> => ({
  id: newId("cyc"),
  team_id: teamId,
  number: Math.max(0, ...existing.map((c) => c.number)) + 1,
  name,
  ...dates,
  closed_at: null,
  done: null,
  total: null,
  created_at: tx.at,
});

export async function insertCycle(tx: Tx, cycle: Row<"cycle">) {
  await tx.db.insertInto("cycle").values(cycle).execute();
  await emitCycle(tx, cycle, "created");
}

/** 结束周期并把未完成的任务移到 destination，为空时只移出。返回移动的数目。 */
export async function closeCycle(tx: Tx, cycle: Row<"cycle">, destination: string | null) {
  const unfinished = await issuesIn(tx, cycle.id, true);
  const [completion] = (await countMembers(tx.db, "cycle_id", [cycle.id])).values();
  await tx.db
    .updateTable("cycle")
    .set({
      closed_at: tx.at,
      ends_on: inOrder(cycle.ends_on, await today(tx))[0],
      done: completion?.done ?? 0,
      total: completion?.total ?? 0,
    })
    .where("id", "=", cycle.id)
    .execute();
  await emitCycle(tx, cycle, "closed");
  await patchEach(tx, unfinished, { cycle_id: destination });
  return unfinished.length;
}

/** 不早于 date 的第一个星期几。weekday 以 1 为周一。 */
function nextWeekday(date: string, weekday: number): string {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
  return addDays(date, (weekday - day + 7) % 7);
}

/** 按团队的设置补足以后的周期，并结束已经到期的。没有要做的就什么也不写。 */
export async function runCycleSchedule(tx: Tx, team: Row<"team">) {
  if (!team.cycle_weeks) return;
  const now = await today(tx);
  const cooldown = team.cycle_cooldown_weeks * 7;
  const length = team.cycle_weeks * 7;
  const cycles = await cyclesOf(tx, team.id);
  while (cycles.filter((c) => !c.closed_at && c.starts_on > now).length < team.cycle_upcoming) {
    const last = cycles.at(-1);
    let start = nextWeekday(last ? addDays(last.ends_on, 1 + cooldown) : now, team.cycle_start_day);
    // 停用一段时间后再启用，不补已经过去的周期。
    while (addDays(start, length - 1) < now) start = addDays(start, length + cooldown);
    const cycle = draftCycle(tx, team.id, cycles, {
      starts_on: start,
      ends_on: addDays(start, length - 1),
    });
    await insertCycle(tx, cycle);
    cycles.push(cycle);
  }
  const open = cycles.filter((c) => !c.closed_at);
  for (const [index, cycle] of open.entries()) {
    if (cycle.ends_on >= now) break;
    await closeCycle(tx, cycle, open[index + 1]?.id ?? null);
  }
}
