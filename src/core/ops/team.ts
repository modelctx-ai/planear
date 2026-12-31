import { SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import { loadTeams } from "../read/team.ts";
import { findActiveMember, findMember, findTeam } from "../refs.ts";
import { newId, type Tx } from "../tx.ts";
import { runCycleSchedule } from "./shared/cycle.ts";
import { dropFavorites } from "./shared/favorite.ts";
import type { Handlers } from "./shared/handlers.ts";
import { diff, emitSettings } from "./shared/settings.ts";

const teamOutcome = (tx: Tx, id: string) => ({
  data: async () => {
    const team = (await loadTeams(tx.db)).find((t) => t.id === id);
    if (!team) throw new Error(`团队不存在：${id}`);
    return { team };
  },
});

async function teamFields(tx: Tx, id: string) {
  const {
    members,
    id: _,
    currentCycle: __,
    ...fields
  } = await teamOutcome(tx, id)
    .data()
    .then(({ team }) => team);
  return { ...fields, members: members.map((m) => m.id) };
}

async function requireFreeKey(tx: Tx, key: string) {
  const existing = await tx.db
    .selectFrom("team")
    .select("id")
    .where("key", "=", key)
    .executeTakeFirst();
  if (existing) {
    throw new SignalError(
      "invalid_input",
      tr(`短码 ${key} 已被使用`, `Key ${key} is already in use`),
      { refs: [existing.id] },
    );
  }
}

async function addMembers(tx: Tx, teamId: string, refs: string[]) {
  for (const ref of refs) {
    const member = await findActiveMember(tx.db, ref, tx.member);
    await tx.db
      .insertInto("team_member")
      .values({ team_id: teamId, member_id: member.id })
      .onConflict((c) => c.doNothing())
      .execute();
  }
}

export const teamOps: Handlers<"team.create" | "team.update" | "team.delete"> = {
  async "team.create"(tx, args) {
    await requireFreeKey(tx, args.key);
    const id = newId("tem");
    await tx.db
      .insertInto("team")
      .values({
        id,
        key: args.key,
        name: args.name,
        icon: args.icon ?? null,
        color: args.color ?? null,
        description: args.description,
        created_at: tx.at,
      })
      .execute();
    await addMembers(tx, id, args.members);
    await emitSettings(tx, "team", { id, name: args.name }, "created");
    return teamOutcome(tx, id);
  },

  async "team.update"(tx, args) {
    const team = await findTeam(tx.db, args.team);
    const before = await teamFields(tx, team.id);
    if (args.key && args.key !== team.key) await requireFreeKey(tx, args.key);
    await tx.db
      .updateTable("team")
      .set({
        key: args.key ?? team.key,
        name: args.name ?? team.name,
        description: args.description ?? team.description,
        icon: args.icon,
        color: args.color,
        ...(args.estimates !== undefined && { estimates: args.estimates ? 1 : 0 }),
        ...(args.cycleSchedule === null && { cycle_weeks: null }),
        ...(args.cycleSchedule && {
          cycle_weeks: args.cycleSchedule.weeks,
          cycle_start_day: args.cycleSchedule.startDay,
          cycle_cooldown_weeks: args.cycleSchedule.cooldownWeeks,
          cycle_upcoming: args.cycleSchedule.upcoming,
          cycle_collect: args.cycleSchedule.collect ? 1 : 0,
        }),
      })
      .where("id", "=", team.id)
      .execute();
    await addMembers(tx, team.id, args.addMembers);
    for (const ref of args.removeMembers) {
      const member = await findMember(tx.db, ref, tx.member);
      await tx.db
        .deleteFrom("team_member")
        .where("team_id", "=", team.id)
        .where("member_id", "=", member.id)
        .execute();
    }
    const after = await teamFields(tx, team.id);
    await emitSettings(
      tx,
      "team",
      { id: team.id, name: after.name },
      "edited",
      diff(before, after),
    );
    if (args.cycleSchedule) await runCycleSchedule(tx, await findTeam(tx.db, team.id));
    return teamOutcome(tx, team.id);
  },

  async "team.delete"(tx, args) {
    const team = await findTeam(tx.db, args.team);
    const projects = await tx.db
      .selectFrom("project")
      .select("key")
      .where("team_id", "=", team.id)
      .execute();
    if (projects.length) {
      throw new SignalError(
        "invalid_input",
        tr("团队仍有项目，请先移走", "The team still has projects. Move them out first"),
        {
          refs: projects.map((p) => p.key),
        },
      );
    }
    const cycle = await tx.db
      .selectFrom("cycle")
      .select("id")
      .where("team_id", "=", team.id)
      .executeTakeFirst();
    if (cycle)
      throw new SignalError(
        "invalid_input",
        tr("团队已有周期，不能删除", "The team has cycles and cannot be deleted"),
      );
    await tx.db.deleteFrom("invite_team").where("team_id", "=", team.id).execute();
    await tx.db.deleteFrom("team_member").where("team_id", "=", team.id).execute();
    await dropFavorites(tx, "team", team.id);
    await tx.db.deleteFrom("team").where("id", "=", team.id).execute();
    await emitSettings(tx, "team", team, "deleted");
    return { data: async () => ({ id: team.id }) };
  },
};
