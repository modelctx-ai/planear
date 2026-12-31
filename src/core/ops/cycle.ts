import { addDays, SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import { inOrder } from "../filter/day.ts";
import { loadCycle } from "../read/cycle.ts";
import { currentCycle, findCycle, findTeam } from "../refs.ts";
import type { Row, Tx } from "../tx.ts";
import {
  closeCycle,
  cyclesOf,
  draftCycle,
  emitCycle,
  insertCycle,
  issuesIn,
  today,
} from "./shared/cycle.ts";
import { dropFavorites } from "./shared/favorite.ts";
import type { Handlers } from "./shared/handlers.ts";
import { patchEach } from "./shared/issue.ts";

const DEFAULT_DAYS = 14;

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

export const cycleOps: Handlers<"cycle.create" | "cycle.update" | "cycle.close" | "cycle.delete"> =
  {
    async "cycle.create"(tx, args) {
      const team = await findTeam(tx.db, args.team);
      const existing = await cyclesOf(tx, team.id);
      const last = existing.at(-1);
      const now = await today(tx);
      const next = last ? addDays(last.ends_on, 1) : now;
      const startsOn = args.startsOn ?? inOrder(next, now)[1];
      const days = last
        ? (Date.parse(last.ends_on) - Date.parse(last.starts_on)) / 86_400_000
        : DEFAULT_DAYS - 1;
      const dates = { starts_on: startsOn, ends_on: args.endsOn ?? addDays(startsOn, days) };
      const cycle = draftCycle(tx, team.id, existing, dates, args.name ?? null);
      await requireFreeDates(tx, cycle);
      await insertCycle(tx, cycle);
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
        await emitCycle(tx, cycle, "edited");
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
      const moved = await closeCycle(tx, cycle, destination);
      return { data: async () => ({ cycle: await loadCycle(tx.db, cycle), moved }) };
    },

    async "cycle.delete"(tx, args) {
      const cycle = await findOpen(tx, args);
      await emitCycle(tx, cycle, "deleted");
      await patchEach(tx, await issuesIn(tx, cycle.id), { cycle_id: null });
      await dropFavorites(tx, "cycle", cycle.id);
      await tx.db.deleteFrom("cycle").where("id", "=", cycle.id).execute();
      return { data: async () => ({ id: cycle.id }) };
    },
  };
