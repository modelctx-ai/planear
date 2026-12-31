import type { Team } from "../../contract/index.ts";
import type { Db } from "../../db/open.ts";
import type { Readers } from "./context.ts";
import { loadCycles } from "./cycle.ts";
import { toMember } from "./member.ts";

export async function loadTeams(db: Db): Promise<Team[]> {
  const teams = await db.selectFrom("team").selectAll().orderBy("key").execute();
  const members = await db
    .selectFrom("team_member")
    .innerJoin("member", "member.id", "team_member.member_id")
    .selectAll("member")
    .select("team_member.team_id")
    .orderBy("member.handle")
    .execute();
  const current = (await loadCycles(db)).filter((cycle) => cycle.state === "current");
  return teams.map((team) => ({
    id: team.id,
    key: team.key,
    name: team.name,
    icon: team.icon,
    color: team.color,
    estimates: team.estimates === 1,
    description: team.description,
    cycleSchedule: team.cycle_weeks
      ? {
          weeks: team.cycle_weeks,
          startDay: team.cycle_start_day,
          cooldownWeeks: team.cycle_cooldown_weeks,
          upcoming: team.cycle_upcoming,
          collect: team.cycle_collect === 1,
        }
      : null,
    members: members.filter((m) => m.team_id === team.id).map(toMember),
    currentCycle: current.find((cycle) => cycle.teamId === team.id) ?? null,
  }));
}

export const teamReaders: Readers<"team.list"> = {
  "team.list": async ({ db, me }, args) => {
    const teams = await loadTeams(db);
    return args.mine ? teams.filter((team) => team.members.some((m) => m.id === me.id)) : teams;
  },
};
