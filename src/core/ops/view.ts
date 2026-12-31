import type { Filter, OperationArgs, ViewDisplay } from "../../contract/index.ts";
import { SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import { resolveFilter } from "../filter/index.ts";
import { resolveGroupBy } from "../read/issue-group.ts";
import { loadViews, readView, type SavedView } from "../read/view.ts";
import { findProject } from "../refs.ts";
import { newId, type Tx } from "../tx.ts";
import { dropFavorites } from "./shared/favorite.ts";
import type { Handlers } from "./shared/handlers.ts";
import { emitView } from "./shared/settings.ts";

const viewOutcome = (tx: Tx, id: string) => ({
  data: async () => {
    const [view] = await loadViews(tx.db, [await readView(tx.db, id, tx.member.id)]);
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
  view: Pick<OperationArgs<"view.create">, "name" | "icon" | "color" | "visibility" | "display"> & {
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
      icon: view.icon ?? null,
      color: view.color ?? null,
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
  await emitView(tx, "view", id, null, view);
  return viewOutcome(tx, id);
}

async function requireOwned(tx: Tx, id: string): Promise<SavedView> {
  const view = await readView(tx.db, id, tx.member.id);
  if (view.ownerId !== tx.member.id) {
    const message = view.ownerId
      ? tr(
          "只有创建者能修改视图，可另存为个人视图",
          "Only the creator can edit this view. Save a personal copy instead",
        )
      : tr("内置视图不能修改", "Built-in views cannot be edited");
    throw new SignalError("not_allowed", message, view.ownerId ? { ownerId: view.ownerId } : {});
  }
  return view;
}

export const viewOps: Handlers<"view.create" | "view.update" | "view.copy" | "view.delete"> = {
  async "view.create"(tx, args) {
    return insertView(tx, {
      name: args.name,
      icon: args.icon,
      color: args.color,
      visibility: args.visibility,
      projects: await resolveProjects(tx, args.projects),
      filter: await resolveFilter(tx.db, args.filter),
      display: await resolveDisplay(tx, args.display),
    });
  },

  async "view.update"(tx, args) {
    const view = await requireOwned(tx, args.view);
    if (view.version !== args.version) {
      throw new SignalError("version_conflict", tr("视图已被修改", "The view has been changed"), {
        version: view.version,
        current: (await loadViews(tx.db, [view]))[0],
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
    const next = {
      name: args.name ?? view.name,
      icon: args.icon === undefined ? view.icon : args.icon,
      color: args.color === undefined ? view.color : args.color,
      visibility: args.visibility ?? view.visibility,
      projects,
      filter,
      display: JSON.stringify(args.display ? await resolveDisplay(tx, args.display) : view.display),
    };
    await tx.db
      .updateTable("saved_view")
      .set({
        ...next,
        query_version: view.queryVersion + (requeried ? 1 : 0),
        version: view.version + 1,
        updated_at: tx.at,
      })
      .where("id", "=", view.id)
      .execute();
    const fields = ({ projects, filter, display, ...plain }: typeof next) => ({
      ...plain,
      projects: JSON.parse(projects),
      filter: JSON.parse(filter),
      display: JSON.parse(display),
    });
    const before = {
      name: view.name,
      icon: view.icon,
      color: view.color,
      visibility: view.visibility,
      projects: view.projects,
      filter: view.ownFilter,
      display: view.display,
    };
    await emitView(tx, "view", view.id, before, fields(next));
    return viewOutcome(tx, view.id);
  },

  async "view.copy"(tx, args) {
    const view = await readView(tx.db, args.view, tx.member.id);
    return insertView(tx, {
      name: args.name,
      icon: view.icon,
      color: view.color,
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
    await dropFavorites(tx, "view", view.id);
    await emitView(tx, "view", view.id, { ...view }, null);
    return { data: async () => ({ id: view.id }) };
  },
};
