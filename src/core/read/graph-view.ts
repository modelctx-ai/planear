import { sql } from "kysely";
import type { GraphLink, GraphNode, QueryArgs } from "../../contract/index.ts";
import type { Db } from "../../db/open.ts";
import { required, unique } from "../lookup.ts";
import type { Readers } from "./context.ts";
import { findGraph, liveLinks, loadNodes, lookupNodes } from "./graph.ts";

/** 画得下的一片图谱，直接从数据库取。网页的画面用它，图谱再大也不必先载入查询引擎。 */

export const SHOWN_NODES = 500;
const SHOWN_LINKS = 2000;

/** 这些节点（已删除的不算），以及它们之间的关系。 */
export async function loadView(db: Db, ids: string[]) {
  const rows = ids.length
    ? await db
        .selectFrom("graph_node")
        .selectAll()
        .where("id", "in", ids)
        .where("deleted_at", "is", null)
        .execute()
    : [];
  const byId = new Map(rows.map((row) => [row.id, row]));
  const nodes: GraphNode[] = await loadNodes(
    db,
    ids.flatMap((id) => byId.get(id) ?? []),
  );
  const found = [...byId.keys()];
  const links = found.length
    ? await db
        .selectFrom("graph_link as l")
        .innerJoin("graph_relation as r", "r.id", "l.relation_id")
        .selectAll("l")
        .select("r.name as relation")
        .where("l.from_id", "in", found)
        .where("l.to_id", "in", found)
        .orderBy("r.position")
        .orderBy("l.id")
        .limit(SHOWN_LINKS + 1)
        .execute()
    : [];
  return {
    nodes,
    links: links.slice(0, SHOWN_LINKS).map(
      (l): GraphLink => ({
        from: required(byId, l.from_id).key,
        relation: l.relation,
        to: required(byId, l.to_id).key,
        fields: JSON.parse(l.fields),
        source: l.source,
        confirmedAt: l.confirmed_at,
      }),
    ),
    truncated: links.length > SHOWN_LINKS,
  };
}

/** 关系最多的在前，同样多的按名称。没有关系的排在最后。 */
async function mostLinked(db: Db, graphId: string, limit: number): Promise<string[]> {
  const counts = liveLinks(db)
    .where("l.graph_id", "=", graphId)
    .select(["l.from_id as id", sql<number>`count(*)`.as("count")])
    .groupBy("l.from_id")
    .unionAll(
      liveLinks(db)
        .where("l.graph_id", "=", graphId)
        .whereRef("l.to_id", "<>", "l.from_id")
        .select(["l.to_id as id", sql<number>`count(*)`.as("count")])
        .groupBy("l.to_id"),
    );
  const linked = await db
    .selectFrom(counts.as("c"))
    .innerJoin("graph_node as n", "n.id", "c.id")
    .select("n.id")
    .groupBy("n.id")
    .orderBy(sql`sum(c.count)`, "desc")
    .orderBy("n.name")
    .orderBy("n.id")
    .limit(limit)
    .execute();
  const ids = linked.map(({ id }) => id);
  if (ids.length === limit) return ids;
  const alone = await db
    .selectFrom("graph_node")
    .select("id")
    .where("graph_id", "=", graphId)
    .where("deleted_at", "is", null)
    .where("id", "not in", ids)
    .orderBy("name")
    .orderBy("id")
    .limit(limit - ids.length)
    .execute();
  return [...ids, ...alone.map(({ id }) => id)];
}

/** 与这些直接相连的，同样是关系多的在前。 */
async function around(db: Db, ids: string[], limit: number): Promise<string[]> {
  const ends = liveLinks(db)
    .where("l.from_id", "in", ids)
    .select("l.to_id as id")
    .union(liveLinks(db).where("l.to_id", "in", ids).select("l.from_id as id"));
  const rows = await db
    .selectFrom("graph_node as n")
    .select("n.id")
    .where("n.id", "in", ends)
    .where("n.id", "not in", ids)
    .orderBy(
      sql`(select count(*) from graph_link where from_id = n.id)
        + (select count(*) from graph_link where to_id = n.id)`,
      "desc",
    )
    .orderBy("n.name")
    .orderBy("n.id")
    .limit(limit)
    .execute();
  return rows.map(({ id }) => id);
}

async function view(db: Db, args: QueryArgs<"graph.view">) {
  const graph = await findGraph(db, args.graph);
  const { limit } = args;
  let ids: string[];
  if (args.nodes) {
    const found = await lookupNodes(db, graph.id, args.nodes);
    const live = args.nodes.map((ref) => found.get(ref)).filter((node) => !node?.deleted_at);
    ids = unique(live.map((node) => node?.id));
    if (args.around && ids.length) ids.push(...(await around(db, ids, limit + 1)));
  } else ids = await mostLinked(db, graph.id, limit + 1);
  const { nodes, links, truncated } = await loadView(db, ids.slice(0, limit));
  return { nodes, links, truncated: truncated || ids.length > limit };
}

export const graphViewReaders: Readers<"graph.view"> = {
  "graph.view": ({ db }, args) => view(db, args),
};
