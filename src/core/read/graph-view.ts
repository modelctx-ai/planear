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

/** 一个节点连同画出来的几个邻居。 */
const CLUSTER = 4;

/** 每个节点有几条关系，没有的不在其中。 */
const degrees = (db: Db, graphId: string) =>
  liveLinks(db)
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

/**
 * 没有指定节点时的画面。放得下就是全部；放不下时，各类型轮流取关系最多的，再各带几个相连的。
 * 只取关系最多的会是一片互不相连的点，还可能都是同一类。
 */
async function overview(db: Db, graphId: string, limit: number): Promise<string[]> {
  const ranked = await db
    .selectFrom("graph_node as n")
    .leftJoin(degrees(db, graphId).as("c"), "c.id", "n.id")
    .where("n.graph_id", "=", graphId)
    .where("n.deleted_at", "is", null)
    .groupBy("n.id")
    .select(["n.id", sql<number>`coalesce(sum(c.count), 0)`.as("count")])
    .select(
      sql<number>`row_number() over (
        partition by n.type_id order by coalesce(sum(c.count), 0) desc, n.name, n.id)`.as("place"),
    )
    .orderBy("place")
    .orderBy("count", "desc")
    .orderBy("n.name")
    .orderBy("n.id")
    .limit(limit + 1)
    .execute();
  const ids = ranked.map(({ id }) => id);
  if (ids.length <= limit) return ids;
  const hubs = ids.slice(0, Math.ceil(limit / CLUSTER));
  const near = liveLinks(db)
    .where("l.from_id", "in", hubs)
    .select(["l.from_id as hub", "l.to_id as id"])
    .union(
      liveLinks(db).where("l.to_id", "in", hubs).select(["l.to_id as hub", "l.from_id as id"]),
    );
  const close = await db
    .selectFrom(near.as("l"))
    .select("l.id")
    .select(sql<number>`row_number() over (partition by l.hub order by l.id)`.as("place"))
    .where("l.id", "not in", hubs)
    .orderBy("place")
    .orderBy("l.hub")
    .limit((CLUSTER - 1) * hubs.length)
    .execute();
  return unique([...hubs, ...close.map(({ id }) => id), ...ids]);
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
  } else ids = await overview(db, graph.id, limit);
  const { nodes, links, truncated } = await loadView(db, ids.slice(0, limit));
  return { nodes, links, truncated: truncated || ids.length > limit };
}

export const graphViewReaders: Readers<"graph.view"> = {
  "graph.view": ({ db }, args) => view(db, args),
};
