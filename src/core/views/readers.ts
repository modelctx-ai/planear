import type { organizeQueries } from "../../contract/index.ts";
import { compileFilter, explainFilter, pageIssues, pageWhere } from "../filter/index.ts";
import { loadIssues } from "../read.ts";
import type { QueryContext, Readers } from "../readers.ts";
import { findIssue, findProject } from "../refs.ts";
import { loadOverview } from "./overview.ts";
import { countCompletion, groupIssues } from "./summary.ts";
import { allViews, loadViews, readView, readWorkspace } from "./view.ts";

const viewer = ({ me, now }: QueryContext) => ({ memberId: me.id, now });

export const organizeReaders: Readers<keyof typeof organizeQueries> = {
  "workspace.get": ({ db }) => readWorkspace(db),

  "label_group.list": async ({ db }) => {
    const rows = await db.selectFrom("label_group").selectAll().orderBy("name").execute();
    return rows.map((g) => ({ ...g, exclusive: g.exclusive === 1 }));
  },

  "view.list": async ({ db, me }, args) => {
    const project = args.project ? await findProject(db, args.project) : null;
    const visible = (await allViews(db)).filter(
      (view) =>
        (view.visibility === "shared" || view.ownerId === me.id) &&
        (!project || (view.projects.length === 1 && view.projects[0] === project.id)),
    );
    const views = await loadViews(db, visible, me.id);
    return args.favorite === undefined
      ? views
      : views.filter((view) => view.favorite === args.favorite);
  },

  "view.get": async ({ db, me }, args) => {
    const [view] = await loadViews(db, [await readView(db, args.view, me.id)], me.id);
    if (!view) throw new Error(`视图不存在：${args.view}`);
    return view;
  },

  "view.issues": async (context, args) => {
    const { db, me, now } = context;
    const view = await readView(db, args.view, me.id);
    const query = { filter: view.filter, narrow: args.filter };
    const page = await pageIssues(
      db,
      { ...query, sort: args.sort ?? view.display.sort, limit: args.limit, cursor: args.cursor },
      viewer(context),
    );
    return {
      items: await loadIssues(db, page.ids, now),
      total: page.total,
      completion: await countCompletion(db, await pageWhere(db, query, viewer(context))),
      nextCursor: page.nextCursor,
    };
  },

  "view.explain": async (context, args) => {
    const view = await readView(context.db, args.view, context.me.id);
    const issue = await findIssue(context.db, args.issue);
    return explainFilter(context.db, view.filter, viewer(context), issue.id);
  },

  "issue.groups": async (context, args) => {
    const where = await compileFilter(context.db, args.filter, viewer(context));
    const { total } = await context.db
      .selectFrom("issue")
      .select((eb) => eb.fn.countAll<number>().as("total"))
      .where(where)
      .executeTakeFirstOrThrow();
    return { groups: await groupIssues(context.db, where, args.groupBy), total: Number(total) };
  },

  overview: (context, args) => loadOverview(context.db, viewer(context), args.since),
};
