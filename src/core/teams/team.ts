import type { Team } from "../../contract/index.ts";
import type { Db } from "../../db/open.ts";
import { toMember } from "../read.ts";
import { loadCycles } from "./cycles.ts";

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
    description: team.description,
    members: members.filter((m) => m.team_id === team.id).map(toMember),
    currentCycle: current.find((cycle) => cycle.teamId === team.id) ?? null,
  }));
}
