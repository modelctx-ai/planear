import type { Project, ProjectBrief, ProjectFilter } from "../../contract/index.ts";
import type { Db } from "../../db/open.ts";
import { required, unique } from "../lookup.ts";
import { findProject } from "../refs.ts";
import type { Readers } from "./context.ts";
import { loadLabels } from "./label.ts";
import { membersById } from "./member.ts";
import { loadMilestones } from "./milestone.ts";
import { filterOf, matchesProject, readProjectView, resolveProjectFilter } from "./project-view.ts";

export async function loadProjectBrief(db: Db, id: string): Promise<ProjectBrief> {
  const { links, repositories, ...brief } = await db
    .selectFrom("project")
    .select(["key", "name", "goal", "description", "repositories", "links"])
    .where("id", "=", id)
    .executeTakeFirstOrThrow();
  return { ...brief, repositories: JSON.parse(repositories), links: JSON.parse(links) };
}

export async function loadProjects(db: Db, id?: string): Promise<Project[]> {
  const rows = await db
    .selectFrom("project")
    .selectAll()
    .$if(id !== undefined, (q) => q.where("id", "=", id ?? ""))
    .orderBy("key")
    .execute();
  const statuses = Map.groupBy(
    await db.selectFrom("status").selectAll().orderBy("position").execute(),
    (s) => s.project_id,
  );
  const leads = await membersById(
    db,
    rows.map((p) => p.lead_id),
  );
  // 完成率只数有效叶子。
  const counts = await db
    .selectFrom("issue_fact")
    .innerJoin("issue", "issue.id", "issue_fact.issue_id")
    .select((eb) => ["issue.project_id", "issue_fact.phase", eb.fn.countAll().as("count")])
    .where("issue_fact.leaf", "=", 1)
    .where("issue_fact.counted", "=", 1)
    .groupBy(["issue.project_id", "issue_fact.phase"])
    .execute();
  const teams = new Map((await db.selectFrom("team").selectAll().execute()).map((t) => [t.id, t]));
  const labelled = await db
    .selectFrom("project_label")
    .selectAll()
    .$if(id !== undefined, (q) => q.where("project_id", "=", id ?? ""))
    .execute();
  const labels = await loadLabels(db, unique(labelled.map((l) => l.label_id)));
  const milestones = await loadMilestones(db, id);
  const updates = await db
    .selectFrom("project_update")
    .select((eb) => ["project_id", eb.fn.max("created_at").as("at")])
    .groupBy("project_id")
    .execute();
  return rows.map((p) => {
    const team = p.team_id ? required(teams, p.team_id) : null;
    const mine = counts.filter((c) => c.project_id === p.id);
    const sum = (list: typeof mine) => list.reduce((n, c) => n + Number(c.count), 0);
    return {
      id: p.id,
      key: p.key,
      name: p.name,
      icon: p.icon,
      color: p.color,
      goal: p.goal,
      description: p.description,
      repositories: JSON.parse(p.repositories),
      links: JSON.parse(p.links),
      state: p.state,
      priority: p.priority,
      health: p.health,
      startDate: p.start_date,
      targetDate: p.target_date,
      lead: p.lead_id ? required(leads, p.lead_id) : null,
      reviewMode: p.review_mode,
      stallMinutes: p.stall_minutes,
      progress: p.progress,
      guidance: p.guidance,
      statuses: (statuses.get(p.id) ?? []).map((s) => ({
        id: s.id,
        name: s.name,
        phase: s.phase,
      })),
      team: team && {
        id: team.id,
        key: team.key,
        name: team.name,
        icon: team.icon,
        color: team.color,
      },
      labels: labels.filter((l) =>
        labelled.some((row) => row.project_id === p.id && row.label_id === l.id),
      ),
      milestones: milestones.get(p.id) ?? [],
      completion: { done: sum(mine.filter((c) => c.phase === "done")), total: sum(mine) },
      lastUpdateAt: updates.find((u) => u.project_id === p.id)?.at ?? null,
      version: p.version,
      createdAt: p.created_at,
      updatedAt: p.updated_at,
      endedAt: p.ended_at,
      archivedAt: p.archived_at,
      deletedAt: p.deleted_at,
    };
  });
}

export const projectReaders: Readers<"project.list" | "project.get"> = {
  "project.list": async ({ db, me }, args) => {
    const filters: ProjectFilter[] = [];
    if (args.view) filters.push(filterOf(await readProjectView(db, args.view, me.id)));
    if (args.filter) filters.push(await resolveProjectFilter(db, args.filter, me));
    return (await loadProjects(db)).filter(
      (project) =>
        (project.deletedAt !== null) === args.deleted &&
        (args.deleted || (project.archivedAt !== null) === args.archived) &&
        filters.every((filter) => matchesProject(project, filter, me.id)),
    );
  },

  "project.get": async ({ db }, args) => {
    const [project] = await loadProjects(db, (await findProject(db, args.project)).id);
    if (!project) throw new Error("项目不存在");
    return project;
  },
};
