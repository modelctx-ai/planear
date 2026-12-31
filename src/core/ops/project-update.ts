import type { Changes } from "../../contract/index.ts";
import { findProjectUpdate, loadProjectUpdate } from "../read/project-update.ts";
import { findProject } from "../refs.ts";
import { newId, type Row, type Tx } from "../tx.ts";
import type { Handlers } from "./shared/handlers.ts";
import { publish } from "./shared/publish.ts";
import { eraseText, keepRevision, requireAuthor } from "./shared/text.ts";

const outcome = (tx: Tx, id: string) => ({
  data: async () => ({ update: await loadProjectUpdate(tx.db, id) }),
});

const emit = (tx: Tx, update: Row<"project_update">, action: "created" | "edited" | "deleted") =>
  tx.emit(
    "project_update.updated",
    { projectId: update.project_id },
    { updateId: update.id, health: update.health, action },
  );

export const projectUpdateOps: Handlers<
  "project_update.create" | "project_update.update" | "project_update.delete"
> = {
  async "project_update.create"(tx, args) {
    const project = await findProject(tx.db, args.project);
    const progress = args.progress ?? project.progress;
    const update = await tx.db
      .insertInto("project_update")
      .values({
        id: newId("pru"),
        project_id: project.id,
        health: args.health,
        progress,
        body: args.body,
        session_id: tx.session.id,
        created_at: tx.at,
        edited_at: null,
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    const seq = await emit(tx, update, "created");
    const changes: Changes = {};
    if (args.health !== project.health) changes.health = [project.health, args.health];
    if (progress !== project.progress) changes.progress = [project.progress, progress];
    if (Object.keys(changes).length) {
      await tx.db
        .updateTable("project")
        .set({
          health: args.health,
          progress,
          version: project.version + 1,
          updated_at: tx.at,
        })
        .where("id", "=", project.id)
        .execute();
      await tx.emit("project.updated", { projectId: project.id }, { changes });
    }
    await publish(tx, {
      source: { kind: "project_update", id: update.id, update },
      after: [args.body],
      seq,
      leadId: project.lead_id,
    });
    return outcome(tx, update.id);
  },

  async "project_update.update"(tx, args) {
    const update = await findProjectUpdate(tx.db, args.update);
    await requireAuthor(tx, update.session_id);
    if (args.body !== update.body) {
      await keepRevision(tx, update.id, null, update.body);
      await tx.db
        .updateTable("project_update")
        .set({ body: args.body, edited_at: tx.at })
        .where("id", "=", update.id)
        .execute();
      await publish(tx, {
        source: { kind: "project_update", id: update.id, update },
        before: [update.body],
        after: [args.body],
        seq: await emit(tx, update, "edited"),
      });
    }
    return outcome(tx, update.id);
  },

  async "project_update.delete"(tx, args) {
    const update = await findProjectUpdate(tx.db, args.update);
    await requireAuthor(tx, update.session_id);
    await eraseText(tx, update.id);
    await tx.db.deleteFrom("project_update").where("id", "=", update.id).execute();
    await emit(tx, update, "deleted");
    return { data: async () => ({ id: update.id }) };
  },
};
