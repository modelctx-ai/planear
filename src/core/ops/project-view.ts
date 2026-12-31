import { SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import { loadProjectViews, readProjectView, resolveProjectFilter } from "../read/project-view.ts";
import { newId, type Tx } from "../tx.ts";
import type { Handlers } from "./shared/handlers.ts";
import { emitView } from "./shared/settings.ts";

const load = async (tx: Tx, id: string) => {
  const view = (await loadProjectViews(tx.db, tx.member.id)).find((v) => v.id === id);
  if (!view) throw new Error(`项目视图不存在：${id}`);
  return view;
};
const viewOutcome = (tx: Tx, id: string) => ({ data: async () => ({ view: await load(tx, id) }) });

async function requireOwned(tx: Tx, id: string) {
  const view = await readProjectView(tx.db, id, tx.member.id);
  if (view.owner_id !== tx.member.id) {
    throw new SignalError(
      "not_allowed",
      tr(
        "只有创建者能修改项目视图，可另存为新视图",
        "Only the creator can edit this project view. Save it as a new view instead",
      ),
      {
        ownerId: view.owner_id,
      },
    );
  }
  return view;
}

export const projectViewOps: Handlers<
  "project_view.create" | "project_view.update" | "project_view.delete" | "project_view.favorite"
> = {
  async "project_view.create"(tx, args) {
    const id = newId("pvw");
    await tx.db
      .insertInto("project_view")
      .values({
        id,
        name: args.name,
        visibility: args.visibility,
        owner_id: tx.member.id,
        filter: JSON.stringify(await resolveProjectFilter(tx.db, args.filter, tx.member)),
        display: JSON.stringify(args.display),
        version: 1,
        created_at: tx.at,
        updated_at: tx.at,
      })
      .execute();
    await emitView(tx, "project_view", id, null, args);
    return viewOutcome(tx, id);
  },

  async "project_view.update"(tx, args) {
    const view = await requireOwned(tx, args.view);
    if (view.version !== args.version) {
      throw new SignalError(
        "version_conflict",
        tr("项目视图已被修改", "The project view has been changed"),
        {
          version: view.version,
          current: await load(tx, view.id),
        },
      );
    }
    const before = await load(tx, view.id);
    await tx.db
      .updateTable("project_view")
      .set({
        name: args.name ?? view.name,
        visibility: args.visibility ?? view.visibility,
        filter: args.filter
          ? JSON.stringify(await resolveProjectFilter(tx.db, args.filter, tx.member))
          : view.filter,
        display: args.display ? JSON.stringify(args.display) : view.display,
        version: view.version + 1,
        updated_at: tx.at,
      })
      .where("id", "=", view.id)
      .execute();
    const fields = ({ name, visibility, filter, display }: typeof before) => ({
      name,
      visibility,
      filter,
      display,
    });
    const after = await load(tx, view.id);
    await emitView(tx, "project_view", view.id, fields(before), fields(after));
    return viewOutcome(tx, view.id);
  },

  async "project_view.delete"(tx, args) {
    const view = await requireOwned(tx, args.view);
    await tx.db.deleteFrom("project_view_favorite").where("view_id", "=", view.id).execute();
    await tx.db.deleteFrom("project_view").where("id", "=", view.id).execute();
    await emitView(tx, "project_view", view.id, { ...view }, null);
    return { data: async () => ({ id: view.id }) };
  },

  async "project_view.favorite"(tx, args) {
    const view = await readProjectView(tx.db, args.view, tx.member.id);
    const key = { member_id: tx.member.id, view_id: view.id };
    if (args.favorite) {
      await tx.db
        .insertInto("project_view_favorite")
        .values(key)
        .onConflict((c) => c.doNothing())
        .execute();
    } else {
      await tx.db
        .deleteFrom("project_view_favorite")
        .where("member_id", "=", key.member_id)
        .where("view_id", "=", key.view_id)
        .execute();
    }
    return viewOutcome(tx, view.id);
  },
};
