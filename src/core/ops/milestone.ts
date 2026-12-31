import type { EventPayloads } from "../../contract/index.ts";
import { SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import { loadMilestones } from "../read/milestone.ts";
import { findMilestone, findProject } from "../refs.ts";
import { newId, type Row, type Tx } from "../tx.ts";
import type { Handlers } from "./shared/handlers.ts";
import { patchEach } from "./shared/issue.ts";

const ofProject = (tx: Tx, projectId: string) =>
  tx.db
    .selectFrom("milestone")
    .selectAll()
    .where("project_id", "=", projectId)
    .orderBy("position")
    .execute();

const emit = (
  tx: Tx,
  milestone: Pick<Row<"milestone">, "id" | "name" | "project_id">,
  action: EventPayloads["milestone.updated"]["action"],
) =>
  tx.emit(
    "milestone.updated",
    { projectId: milestone.project_id },
    { milestoneId: milestone.id, name: milestone.name, action },
  );

const milestoneOutcome = (tx: Tx, projectId: string, id: string) => ({
  data: async () => {
    const milestone = (await loadMilestones(tx.db, projectId))
      .get(projectId)
      ?.find((m) => m.id === id);
    if (!milestone) throw new Error(`里程碑不存在：${id}`);
    return { milestone };
  },
});

const requireFreeName = (existing: Row<"milestone">[], name: string, own?: string) => {
  const same = existing.find((m) => m.name === name && m.id !== own);
  if (same) {
    throw new SignalError(
      "invalid_input",
      tr(`里程碑「${name}」已存在`, `Milestone “${name}” already exists`),
      { refs: [same.id] },
    );
  }
};

async function reorder(tx: Tx, ids: string[]) {
  for (const [position, id] of ids.entries()) {
    await tx.db.updateTable("milestone").set({ position }).where("id", "=", id).execute();
  }
}

export const milestoneOps: Handlers<"milestone.create" | "milestone.update" | "milestone.delete"> =
  {
    async "milestone.create"(tx, args) {
      const project = await findProject(tx.db, args.project);
      const existing = await ofProject(tx, project.id);
      requireFreeName(existing, args.name);
      const milestone = {
        id: newId("mil"),
        project_id: project.id,
        name: args.name,
        description: args.description,
        target_date: args.targetDate,
        position: existing.length,
      };
      await tx.db.insertInto("milestone").values(milestone).execute();
      await emit(tx, milestone, "created");
      return milestoneOutcome(tx, project.id, milestone.id);
    },

    async "milestone.update"(tx, args) {
      const project = await findProject(tx.db, args.project);
      const milestone = await findMilestone(tx.db, project.id, args.milestone);
      const existing = await ofProject(tx, project.id);
      const name = args.name ?? milestone.name;
      requireFreeName(existing, name, milestone.id);
      await tx.db
        .updateTable("milestone")
        .set({
          name,
          description: args.description ?? milestone.description,
          target_date: args.targetDate === undefined ? milestone.target_date : args.targetDate,
        })
        .where("id", "=", milestone.id)
        .execute();
      if (args.position !== undefined) {
        const others = existing.map((m) => m.id).filter((id) => id !== milestone.id);
        await reorder(tx, others.toSpliced(args.position, 0, milestone.id));
      }
      await emit(tx, { ...milestone, name }, "edited");
      return milestoneOutcome(tx, project.id, milestone.id);
    },

    async "milestone.delete"(tx, args) {
      const project = await findProject(tx.db, args.project);
      const milestone = await findMilestone(tx.db, project.id, args.milestone);
      const issues = await tx.db
        .selectFrom("issue")
        .select("id")
        .where("milestone_id", "=", milestone.id)
        .orderBy("number")
        .execute();
      await emit(tx, milestone, "deleted");
      await patchEach(
        tx,
        issues.map((issue) => issue.id),
        { milestone_id: null },
      );
      await tx.db.deleteFrom("milestone").where("id", "=", milestone.id).execute();
      const rest = (await ofProject(tx, project.id)).map((m) => m.id);
      await reorder(tx, rest);
      return { data: async () => ({ id: milestone.id }) };
    },
  };
