import { type Phase, SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import { conditions } from "../filter/index.ts";
import { allViews } from "../read/view.ts";
import { findIssue, findProject, findStatus } from "../refs.ts";
import { newId, type Row, type Tx } from "../tx.ts";
import type { Handlers } from "./shared/handlers.ts";
import { patchIssue, target } from "./shared/issue.ts";
import { diff, duplicate, emitSettings } from "./shared/settings.ts";

const statusesOf = (tx: Tx, projectId: string) =>
  tx.db
    .selectFrom("status")
    .selectAll()
    .where("project_id", "=", projectId)
    .orderBy("position")
    .execute();

/** 按给定次序重写位置，保持从 0 连续。 */
async function reorder(tx: Tx, ids: string[]) {
  for (const [position, id] of ids.entries()) {
    await tx.db.updateTable("status").set({ position }).where("id", "=", id).execute();
  }
}

const place = (ids: string[], id: string, position = ids.length) =>
  ids.filter((other) => other !== id).toSpliced(position, 0, id);

const statusOutcome = (tx: Tx, id: string) => ({
  data: async () => ({
    status: await tx.db
      .selectFrom("status")
      .select(["id", "name", "phase"])
      .where("id", "=", id)
      .executeTakeFirstOrThrow(),
  }),
});

export const statusOps: Handlers<"status.create" | "status.update" | "status.delete"> = {
  async "status.create"(tx, args) {
    const project = await findProject(tx.db, args.project);
    const existing = await statusesOf(tx, project.id);
    if (existing.some((s) => s.name === args.name))
      throw duplicate(tr("状态", "Status"), args.name);
    const id = newId("sts");
    await tx.db
      .insertInto("status")
      .values({
        id,
        project_id: project.id,
        name: args.name,
        phase: args.phase as Phase,
        position: existing.length,
      })
      .execute();
    const ids = existing.map((s) => s.id);
    await reorder(tx, place(ids, id, args.position));
    await emitSettings(tx, "status", { id, name: args.name }, "created", {}, project.id);
    return statusOutcome(tx, id);
  },

  async "status.update"(tx, args) {
    const project = await findProject(tx.db, args.project);
    const status = await findStatus(tx.db, project.id, args.status);
    const existing = await statusesOf(tx, project.id);
    if (args.name && existing.some((s) => s.name === args.name && s.id !== status.id)) {
      throw duplicate(tr("状态", "Status"), args.name);
    }
    if (args.name) {
      await tx.db
        .updateTable("status")
        .set({ name: args.name })
        .where("id", "=", status.id)
        .execute();
    }
    if (args.position !== undefined) {
      const ids = existing.map((s) => s.id);
      await reorder(tx, place(ids, status.id, args.position));
    }
    const after = (await statusesOf(tx, project.id)).find((s) => s.id === status.id) ?? status;
    const fields = ({ name, position }: Row<"status">) => ({ name, position });
    const changes = diff(fields(status), fields(after));
    await emitSettings(tx, "status", after, "edited", changes, project.id);
    return statusOutcome(tx, status.id);
  },

  async "status.delete"(tx, args) {
    const project = await findProject(tx.db, args.project);
    const status = await findStatus(tx.db, project.id, args.status);
    const remaining = (await statusesOf(tx, project.id)).filter((s) => s.id !== status.id);
    const samePhase = remaining.filter((s) => s.phase === status.phase);
    if (!samePhase.length) {
      throw new SignalError(
        "invalid_input",
        tr("每个阶段至少保留一个状态", "Every phase must keep at least one status"),
      );
    }
    const issues = await tx.db
      .selectFrom("issue")
      .select("id")
      .where("status_id", "=", status.id)
      .orderBy("number")
      .execute();
    const destination = args.moveTo ? await findStatus(tx.db, project.id, args.moveTo) : null;
    if (issues.length && !destination) {
      throw new SignalError(
        "invalid_input",
        tr(
          "仍有 Issue 使用该状态，请指定 moveTo",
          "Some issues still use this status. Specify moveTo",
        ),
        {
          candidates: samePhase.map((s) => s.name),
        },
      );
    }
    if (destination && !samePhase.some((s) => s.id === destination.id)) {
      throw new SignalError(
        "invalid_input",
        tr("迁移目标须为同一阶段的其他状态", "moveTo must be another status in the same phase"),
        {
          candidates: samePhase.map((s) => s.name),
        },
      );
    }
    for (const { id } of issues) {
      const issue = await findIssue(tx.db, id);
      const changes = await patchIssue(tx, issue, { status_id: destination?.id });
      await tx.emit("issue.updated", target(issue), { changes });
    }
    await tx.db.deleteFrom("status").where("id", "=", status.id).execute();
    await reorder(
      tx,
      remaining.map((s) => s.id),
    );
    await emitSettings(tx, "status", status, "deleted", {}, project.id);
    const affected = (await allViews(tx.db)).filter(
      (view) =>
        (view.visibility === "shared" || view.ownerId === tx.member.id) &&
        [...conditions(view.ownFilter)].some(
          ([, c]) => c.field === "status" && c.values.includes(status.id),
        ),
    );
    return {
      data: async () => ({
        moved: issues.length,
        affectedViews: affected.map(({ id, name }) => ({ id, name })),
      }),
    };
  },
};
