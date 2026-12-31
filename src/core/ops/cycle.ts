import type { EventPayloads } from "../../contract/index.ts";
import { SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import { addDays, dayOf, inOrder } from "../filter/day.ts";
import { countMembers } from "../read/completion.ts";
import { loadCycle } from "../read/cycle.ts";
import { readWorkspace } from "../read/workspace.ts";
import { currentCycle, findCycle, findTeam } from "../refs.ts";
import { newId, type Row, type Tx } from "../tx.ts";
import type { Handlers } from "./shared/handlers.ts";
import { patchEach, UNFINISHED } from "./shared/issue.ts";

const DEFAULT_DAYS = 14;

const today = async (tx: Tx) => dayOf(tx.now, (await readWorkspace(tx.db)).timeZone);

const emit = (
  tx: Tx,
  cycle: Pick<Row<"cycle">, "id" | "team_id" | "number">,
  action: EventPayloads["cycle.updated"]["action"],
) =>
  tx.emit(
    "cycle.updated",
    { projectId: null },
    { cycleId: cycle.id, teamId: cycle.team_id, number: cycle.number, action },
  );

async function findOpen(tx: Tx, args: { team?: string | undefined; cycle: string }) {
  const team = args.team ? await findTeam(tx.db, args.team) : null;
  const cycle = await findCycle(tx.db, team?.id ?? null, args.cycle);
  if (cycle.closed_at)
    throw new SignalError(
      "not_allowed",
      tr(`周期 ${cycle.number} 已结束`, `Cycle ${cycle.number} is already completed`),
    );
  return cycle;
}

/** 日期不与同团队其他周期重叠，且排在已结束的周期之后。 */
async function requireFreeDates(tx: Tx, cycle: Omit<Row<"cycle">, "name" | "done" | "total">) {
  if (cycle.starts_on > cycle.ends_on) {
    throw new SignalError(
      "invalid_input",
      tr("结束日期不能早于开始日期", "The end date cannot be before the start date"),
    );
  }
  const others = await tx.db
    .selectFrom("cycle")
    .selectAll()
    .where("team_id", "=", cycle.team_id)
    .where("id", "<>", cycle.id)
    .execute();
  const conflict = others.find(
    (other) =>
      cycle.starts_on <= other.ends_on && (other.closed_at || cycle.ends_on >= other.starts_on),
  );
  if (conflict) {
    const range = tr(
      `${conflict.starts_on} 至 ${conflict.ends_on}`,
      `${conflict.starts_on} to ${conflict.ends_on}`,
    );
    throw new SignalError(
      "invalid_input",
      conflict.closed_at
        ? tr(
            `须晚于已结束的周期 ${conflict.number}（${range}）`,
            `Must be after completed cycle ${conflict.number} (${range})`,
          )
        : tr(
            `与周期 ${conflict.number}（${range}）重叠`,
            `Overlaps with cycle ${conflict.number} (${range})`,
          ),
      { refs: [conflict.id] },
    );
  }
}

const issuesIn = async (tx: Tx, cycleId: string, unfinishedOnly = false) => {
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

export const cycleOps: Handlers<"cycle.create" | "cycle.update" | "cycle.close" | "cycle.delete"> =
  {
    async "cycle.create"(tx, args) {
      const team = await findTeam(tx.db, args.team);
      const existing = await tx.db
        .selectFrom("cycle")
        .selectAll()
        .where("team_id", "=", team.id)
        .orderBy("starts_on")
        .execute();
      const last = existing.at(-1);
      const now = await today(tx);
      const next = last ? addDays(last.ends_on, 1) : now;
      const startsOn = args.startsOn ?? inOrder(next, now)[1];
      const days = last
        ? (Date.parse(last.ends_on) - Date.parse(last.starts_on)) / 86_400_000
        : DEFAULT_DAYS - 1;
      const cycle = {
        id: newId("cyc"),
        team_id: team.id,
        number: Math.max(0, ...existing.map((c) => c.number)) + 1,
        starts_on: startsOn,
        ends_on: args.endsOn ?? addDays(startsOn, days),
        closed_at: null,
        created_at: tx.at,
      };
      await requireFreeDates(tx, cycle);
      await tx.db
        .insertInto("cycle")
        .values({ ...cycle, name: args.name ?? null, done: null, total: null })
        .execute();
      await emit(tx, cycle, "created");
      return { data: async () => ({ cycle: await loadCycle(tx.db, cycle) }) };
    },

    async "cycle.update"(tx, args) {
      const cycle = await findOpen(tx, args);
      const next = {
        ...cycle,
        name: args.name === undefined ? cycle.name : args.name,
        starts_on: args.startsOn ?? cycle.starts_on,
        ends_on: args.endsOn ?? cycle.ends_on,
      };
      if (JSON.stringify(next) !== JSON.stringify(cycle)) {
        await requireFreeDates(tx, next);
        await tx.db
          .updateTable("cycle")
          .set({ name: next.name, starts_on: next.starts_on, ends_on: next.ends_on })
          .where("id", "=", cycle.id)
          .execute();
        await emit(tx, cycle, "edited");
      }
      return { data: async () => ({ cycle: await loadCycle(tx.db, cycle) }) };
    },

    async "cycle.close"(tx, args) {
      const cycle = await findOpen(tx, args);
      const current = await currentCycle(tx.db, cycle.team_id);
      if (current?.id !== cycle.id) {
        throw new SignalError(
          "invalid_input",
          tr(`请先结束周期 ${current?.number}`, `Complete cycle ${current?.number} first`),
        );
      }
      const now = await today(tx);
      if (cycle.starts_on > now) {
        throw new SignalError(
          "invalid_input",
          tr(
            "周期尚未开始，可以改日期或删除",
            "The cycle has not started. Change its dates or delete it instead",
          ),
        );
      }
      const unfinished = await issuesIn(tx, cycle.id, true);
      const [completion] = (await countMembers(tx.db, "cycle_id", [cycle.id])).values();
      let destination: string | null = null;
      if (args.moveTo) {
        destination = (await findOpen(tx, { team: cycle.team_id, cycle: args.moveTo })).id;
        if (destination === cycle.id) {
          throw new SignalError(
            "invalid_input",
            tr("不能移到正在结束的周期", "Cannot move issues to the cycle being completed"),
          );
        }
      } else if (args.moveTo === undefined && unfinished.length) {
        const following = await tx.db
          .selectFrom("cycle")
          .select("id")
          .where("team_id", "=", cycle.team_id)
          .where("closed_at", "is", null)
          .where("id", "<>", cycle.id)
          .orderBy("starts_on")
          .limit(1)
          .executeTakeFirst();
        if (!following) {
          throw new SignalError(
            "invalid_input",
            tr(
              `还有 ${unfinished.length} 条未完成的任务，但没有下一个周期。请先新建周期，或把 moveTo 设为空`,
              `Unfinished issues: ${unfinished.length}, and there is no next cycle. Create one first, or set moveTo to null`,
            ),
          );
        }
        destination = following.id;
      }
      await tx.db
        .updateTable("cycle")
        .set({
          closed_at: tx.at,
          ends_on: inOrder(cycle.ends_on, now)[0],
          done: completion?.done ?? 0,
          total: completion?.total ?? 0,
        })
        .where("id", "=", cycle.id)
        .execute();
      await emit(tx, cycle, "closed");
      await patchEach(tx, unfinished, { cycle_id: destination });
      return {
        data: async () => ({ cycle: await loadCycle(tx.db, cycle), moved: unfinished.length }),
      };
    },

    async "cycle.delete"(tx, args) {
      const cycle = await findOpen(tx, args);
      await emit(tx, cycle, "deleted");
      await patchEach(tx, await issuesIn(tx, cycle.id), { cycle_id: null });
      await tx.db.deleteFrom("cycle").where("id", "=", cycle.id).execute();
      return { data: async () => ({ id: cycle.id }) };
    },
  };
