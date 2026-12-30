import type { Filter, OperationArgs, ViewDisplay } from "../../contract/index.ts";
import { PlanearError } from "../../contract/index.ts";
import { resolveFilter } from "../filter/index.ts";
import { findProject } from "../refs.ts";
import { newId, type Tx } from "../tx.ts";
import { loadViews, readView, resolveGroupBy, type SavedView } from "../views/index.ts";
import type { Handlers } from "./shared.ts";

const viewOutcome = (tx: Tx, id: string) => ({
  data: async () => {
    const [view] = await loadViews(tx.db, [await readView(tx.db, id, tx.member.id)], tx.member.id);
    if (!view) throw new Error(`视图不存在：${id}`);
    return { view };
  },
});

async function resolveProjects(tx: Tx, refs: string[]) {
  const ids = new Set<string>();
  for (const ref of refs) ids.add((await findProject(tx.db, ref)).id);
  return [...ids].toSorted();
}

const resolveDisplay = async (tx: Tx, display: ViewDisplay): Promise<ViewDisplay> => ({
  ...display,
  groupBy: display.groupBy && (await resolveGroupBy(tx.db, display.groupBy)),
  subGroupBy: display.subGroupBy && (await resolveGroupBy(tx.db, display.subGroupBy)),
});

async function insertView(
  tx: Tx,
  view: Pick<OperationArgs<"view.create">, "name" | "visibility" | "display"> & {
    projects: string[];
    filter: Filter;
  },
) {
  const id = newId("viw");
  await tx.db
    .insertInto("saved_view")
    .values({
      id,
      name: view.name,
      visibility: view.visibility,
      owner_id: tx.member.id,
      projects: JSON.stringify(view.projects),
      filter: JSON.stringify(view.filter),
      display: JSON.stringify(view.display),
      query_version: 1,
      version: 1,
      created_at: tx.at,
      updated_at: tx.at,
      deleted_at: null,
    })
    .execute();
  return viewOutcome(tx, id);
}

async function requireOwned(tx: Tx, id: string): Promise<SavedView> {
  const view = await readView(tx.db, id, tx.member.id);
  if (view.ownerId !== tx.member.id) {
    const message = view.ownerId ? "只有创建者能修改视图，可另存为个人视图" : "内置视图不能修改";
    throw new PlanearError("not_allowed", message, view.ownerId ? { ownerId: view.ownerId } : {});
  }
  return view;
}

export const viewOps: Handlers<
  "view.create" | "view.update" | "view.copy" | "view.delete" | "view.favorite"
> = {
  async "view.create"(tx, args) {
    return insertView(tx, {
      name: args.name,
      visibility: args.visibility,
      projects: await resolveProjects(tx, args.projects),
      filter: await resolveFilter(tx.db, args.filter),
      display: await resolveDisplay(tx, args.display),
    });
  },

  async "view.update"(tx, args) {
    const view = await requireOwned(tx, args.view);
    if (view.version !== args.version) {
      throw new PlanearError("version_conflict", "视图已被修改", {
        version: view.version,
        current: (await loadViews(tx.db, [view], tx.member.id))[0],
      });
    }
    const projects = JSON.stringify(
      args.projects ? await resolveProjects(tx, args.projects) : view.projects,
    );
    const filter = JSON.stringify(
      args.filter ? await resolveFilter(tx.db, args.filter) : view.ownFilter,
    );
    const requeried =
      projects !== JSON.stringify(view.projects) || filter !== JSON.stringify(view.ownFilter);
    await tx.db
      .updateTable("saved_view")
      .set({
        name: args.name ?? view.name,
        visibility: args.visibility ?? view.visibility,
        projects,
        filter,
        display: JSON.stringify(
          args.display ? await resolveDisplay(tx, args.display) : view.display,
        ),
        query_version: view.queryVersion + (requeried ? 1 : 0),
        version: view.version + 1,
        updated_at: tx.at,
      })
      .where("id", "=", view.id)
      .execute();
    return viewOutcome(tx, view.id);
  },

  async "view.copy"(tx, args) {
    const view = await readView(tx.db, args.view, tx.member.id);
    return insertView(tx, {
      name: args.name,
      visibility: "private",
      projects: view.projects,
      filter: view.ownFilter,
      display: view.display,
    });
  },

  async "view.delete"(tx, args) {
    const view = await requireOwned(tx, args.view);
    await tx.db
      .updateTable("saved_view")
      .set({ deleted_at: tx.at })
      .where("id", "=", view.id)
      .execute();
    await tx.db.deleteFrom("view_favorite").where("view_id", "=", view.id).execute();
    return { data: async () => ({ id: view.id }) };
  },

  async "view.favorite"(tx, args) {
    const view = await readView(tx.db, args.view, tx.member.id);
    const key = { member_id: tx.member.id, view_id: view.id };
    if (args.favorite) {
      await tx.db
        .insertInto("view_favorite")
        .values(key)
        .onConflict((c) => c.doNothing())
        .execute();
    } else {
      await tx.db
        .deleteFrom("view_favorite")
        .where("member_id", "=", key.member_id)
        .where("view_id", "=", key.view_id)
        .execute();
    }
    return viewOutcome(tx, view.id);
  },
};
