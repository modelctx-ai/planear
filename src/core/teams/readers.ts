import type { teamQueries } from "../../contract/index.ts";
import type { Readers } from "../readers.ts";
import { findCycle, findTeam } from "../refs.ts";
import { loadCycle, loadCycles } from "./cycles.ts";
import { loadProjectViews } from "./project-views.ts";
import { loadTeams } from "./team.ts";

export const teamReaders: Readers<keyof typeof teamQueries> = {
  "team.list": async ({ db, me }, args) => {
    const teams = await loadTeams(db);
    return args.mine ? teams.filter((team) => team.members.some((m) => m.id === me.id)) : teams;
  },
  "cycle.list": async ({ db }, args) => loadCycles(db, (await findTeam(db, args.team)).id),
  "cycle.get": async ({ db }, args) => {
    const team = args.team ? await findTeam(db, args.team) : null;
    return loadCycle(db, await findCycle(db, team?.id ?? null, args.cycle));
  },
  "project_view.list": ({ db, me }) => loadProjectViews(db, me.id),
};
