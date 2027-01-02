import { type SqlBool, sql } from "kysely";
import {
  type Graph,
  type GraphChange,
  type GraphDetail,
  type GraphField,
  type GraphNode,
  type GraphNodeDetail,
  type GraphNodeRef,
  innerPathsIn,
  invalidInput,
  linksIn,
  type QueryArgs,
  type ResultFields,
  readInner,
  SignalError,
} from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import type { Db } from "../../db/open.ts";
import { decodeCursor, encodeCursor } from "../cursor.ts";
import { containsWords } from "../filter/index.ts";
import { required, unique } from "../lookup.ts";
import type { Row } from "../tx.ts";
import type { Readers } from "./context.ts";
import { sessionsById } from "./member.ts";
import { loadTextReferences } from "./text.ts";

type NodeRow = Row<"graph_node">;

const NODE_LINK = /^(?:https?:\/\/[^/]+)?\/node\/(nod_[0-9a-f]{32})(?:[/?#]|$)/;
/** 正文所指的节点，没写成链接的 ID 也算。 */
export const nodeIdsIn = (texts: string[]) =>
  unique(
    texts
      .filter((text) => text.includes("nod_"))
      .flatMap((text) => [
        ...linksIn(text).map(({ url }) => readInner(url)?.path ?? url),
        ...innerPathsIn(text),
      ])
      .map((url) => NODE_LINK.exec(url)?.[1]),
  );

export async function findGraph(db: Db, ref: string): Promise<Row<"graph">> {
  const row = await db
    .selectFrom("graph")
    .selectAll()
    .where((eb) => eb.or([eb("id", "=", ref), eb("name", "=", ref)]))
    .executeTakeFirst();
  if (row) return row;
  const names = await db.selectFrom("graph").select("name").orderBy("name").limit(50).execute();
  const known = names.map(({ name }) => name).join(tr("、", ", "));
  throw new SignalError(
    "not_found",
    known
      ? tr(`图谱不存在：${ref}。已有：${known}`, `Graph not found: ${ref}. Available: ${known}`)
      : tr(`图谱不存在：${ref}`, `Graph not found: ${ref}`),
    { ref },
  );
}

/** 已合并的换成最终保留的节点。 */
export async function followMerges(db: Db, rows: NodeRow[]): Promise<NodeRow[]> {
  const current = [...rows];
  for (;;) {
    const ids = unique(current.map((row) => row.merged_into));
    if (!ids.length) return current;
    const targets = await db.selectFrom("graph_node").selectAll().where("id", "in", ids).execute();
    const byId = new Map(targets.map((row) => [row.id, row]));
    current.forEach((row, i) => {
      if (row.merged_into) current[i] = required(byId, row.merged_into);
    });
  }
}

/** 一条语句能带的参数有限，也不宜太长。 */
export function* inChunks<T>(all: T[], size = 5000) {
  for (let at = 0; at < all.length; at += size) yield all.slice(at, at + size);
}

/** 按 key 或 ID 取节点，含已删除的。返回原来的写法对应的行，找不到的不在其中。 */
export async function lookupNodes(db: Db, graphId: string, refs: string[]) {
  const rows: NodeRow[] = [];
  for (const wanted of inChunks(unique(refs))) {
    const found = await db
      .selectFrom("graph_node")
      .selectAll()
      .where("graph_id", "=", graphId)
      .where((eb) => eb.or([eb("key", "in", wanted), eb("id", "in", wanted)]))
      .execute();
    rows.push(...found);
  }
  const final = await followMerges(db, rows);
  const found = new Map<string, NodeRow>();
  // 后写入的优先：key 恰好是别的节点的 ID 时以 key 为准。
  rows.forEach((row, i) => {
    found.set(row.id, final[i] ?? row);
  });
  rows.forEach((row, i) => {
    found.set(row.key, final[i] ?? row);
  });
  return found;
}

/** 都须存在且没有删除。 */
export async function findNodes(db: Db, graphId: string, refs: string[]): Promise<NodeRow[]> {
  const found = await lookupNodes(db, graphId, refs);
  const missing = refs.filter((ref) => !found.get(ref) || found.get(ref)?.deleted_at);
  if (missing.length) throw missingNodes(missing);
  return [
    ...new Map(refs.map((ref) => required(found, ref)).map((node) => [node.id, node])).values(),
  ];
}
export const missingNodes = (missing: string[]) =>
  new SignalError(
    "not_found",
    tr(
      `图谱中没有这些节点：${missing.slice(0, 20).join("、")}`,
      `Not in the graph: ${missing.slice(0, 20).join(", ")}`,
    ),
    { missing },
  );

export async function loadNodeRefs(db: Db, ids: (string | null)[]) {
  const wanted = unique(ids);
  const rows = wanted.length
    ? await db
        .selectFrom("graph_node as n")
        .innerJoin("graph_type as t", "t.id", "n.type_id")
        .innerJoin("graph as g", "g.id", "n.graph_id")
        .select(["n.id", "n.key", "n.name", "t.name as type"])
        .select(["g.id as graphId", "g.name as graphName"])
        .where("n.id", "in", wanted)
        .execute()
    : [];
  return new Map<string, GraphNodeRef>(
    rows.map(({ graphId, graphName, ...row }) => [
      row.id,
      { ...row, graph: { id: graphId, name: graphName } },
    ]),
  );
}

export async function loadFields(db: Db, ids: string[]): Promise<Map<string, ResultFields>> {
  const fields = new Map<string, ResultFields>(ids.map((id) => [id, {}]));
  for (const wanted of inChunks(ids)) {
    const rows = await db
      .selectFrom("graph_node_field")
      .selectAll()
      .where("node_id", "in", wanted)
      .orderBy("name")
      .execute();
    for (const { node_id, name, value } of rows) {
      required(fields, node_id)[name] = JSON.parse(value);
    }
  }
  return fields;
}

/** 两端都没有删除的关系，每个端点各算一条。 */
const ENDS = sql`(
  select l.graph_id, l.from_id as id, l.to_id as other from graph_link l
  union all
  select l.graph_id, l.to_id as id, l.from_id as other from graph_link l where l.to_id <> l.from_id
)`;
async function loadDegrees(db: Db, ids: string[]): Promise<Map<string, number>> {
  if (!ids.length) return new Map();
  const { rows } = await sql<{ id: string; degree: number }>`
    select e.id, count(*) as degree from ${ENDS} e
    join graph_node o on o.id = e.other and o.deleted_at is null
    where e.id in (${sql.join(ids)}) group by e.id`.execute(db);
  return new Map(rows.map((row) => [row.id, Number(row.degree)]));
}

/** 按给出的次序。 */
export async function loadNodes(db: Db, rows: NodeRow[]): Promise<GraphNode[]> {
  const ids = rows.map(({ id }) => id);
  const refs = await loadNodeRefs(db, ids);
  const fields = await loadFields(db, ids);
  const degrees = await loadDegrees(db, ids);
  return rows.map((row) => ({
    ...required(refs, row.id),
    fields: required(fields, row.id),
    source: row.source,
    confirmedAt: row.confirmed_at,
    degree: degrees.get(row.id) ?? 0,
    version: row.version,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
  }));
}

async function toGraphs(db: Db, rows: Row<"graph">[]): Promise<Graph[]> {
  const nodes = await db
    .selectFrom("graph_node")
    .select((eb) => ["graph_id", eb.fn.countAll<number>().as("count")])
    .where("deleted_at", "is", null)
    .groupBy("graph_id")
    .execute();
  const links = await liveLinks(db)
    .select((eb) => ["l.graph_id", eb.fn.countAll<number>().as("count")])
    .groupBy("l.graph_id")
    .execute();
  const countOf = (counts: { graph_id: string; count: number }[], id: string) =>
    Number(counts.find((c) => c.graph_id === id)?.count ?? 0);
  return rows.map((g) => ({
    id: g.id,
    name: g.name,
    description: g.description,
    nodes: countOf(nodes, g.id),
    links: countOf(links, g.id),
    version: g.version,
    updatedAt: g.updated_at,
    archivedAt: g.archived_at,
  }));
}

/** 按名称取出定义，写错时列出已有的。 */
export function named<T extends { name: string }>(
  path: string,
  known: readonly T[],
  names: readonly string[],
): T[] {
  const unknown = names.filter((name) => !known.some((one) => one.name === name));
  if (!unknown.length) return known.filter((one) => names.includes(one.name));
  const have = known.map((one) => one.name);
  throw invalidInput(
    [
      {
        path,
        message: tr(
          `没有定义 ${[...new Set(unknown)].join("、")}`,
          `Not defined: ${[...new Set(unknown)].join(", ")}`,
        ),
      },
    ],
    [
      have.length
        ? tr(
            `已有 ${have.join("、")}。都不合适时用 graph.define 新增`,
            `Available: ${have.join(", ")}. If none fits, add one with graph.define`,
          )
        : tr("先用 graph.define 定义", "Define it with graph.define first"),
    ],
  );
}

/** 两端都没有删除的关系。 */
export function liveLinks(db: Db) {
  const deleted = db.selectFrom("graph_node").select("id").where("deleted_at", "is not", null);
  return db
    .selectFrom("graph_link as l")
    .where("l.from_id", "not in", deleted)
    .where("l.to_id", "not in", deleted);
}

export const typesOf = (db: Db, graphId: string) =>
  db
    .selectFrom("graph_type")
    .selectAll()
    .where("graph_id", "=", graphId)
    .orderBy("position")
    .orderBy("name")
    .execute();
export const relationsOf = (db: Db, graphId: string) =>
  db
    .selectFrom("graph_relation")
    .selectAll()
    .where("graph_id", "=", graphId)
    .orderBy("position")
    .orderBy("name")
    .execute();

export async function loadGraph(db: Db, row: Row<"graph">): Promise<GraphDetail> {
  const [graph] = await toGraphs(db, [row]);
  const types = await typesOf(db, row.id);
  const relations = await relationsOf(db, row.id);
  const nodes = await db
    .selectFrom("graph_node")
    .select((eb) => ["type_id as id", eb.fn.countAll<number>().as("count")])
    .where("graph_id", "=", row.id)
    .where("deleted_at", "is", null)
    .groupBy("type_id")
    .execute();
  const links = await liveLinks(db)
    .select((eb) => ["l.relation_id as id", eb.fn.countAll<number>().as("count")])
    .where("l.graph_id", "=", row.id)
    .groupBy("l.relation_id")
    .execute();
  const countOf = (counts: { id: string; count: number }[], id: string) =>
    Number(counts.find((c) => c.id === id)?.count ?? 0);
  const names = new Map(types.map((t) => [t.id, t.name]));
  const namesIn = (ids: string) => (JSON.parse(ids) as string[]).map((id) => required(names, id));
  return {
    ...(graph as Graph),
    types: types.map((t) => ({
      id: t.id,
      name: t.name,
      color: t.color,
      description: t.description,
      fields: JSON.parse(t.fields) as GraphField[],
      staleDays: t.stale_days,
      nodes: countOf(nodes, t.id),
    })),
    relations: relations.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      from: namesIn(r.from_types),
      to: namesIn(r.to_types),
      links: countOf(links, r.id),
    })),
  };
}

/** 某条任务的描述、验收标准、评论和提问引用的节点。 */
export async function loadIssueNodes(db: Db, issueId: string) {
  const own = (table: "comment" | "question") =>
    db.selectFrom(table).select("id").where("issue_id", "=", issueId);
  const rows = await db
    .selectFrom("graph_node as n")
    .select(["n.id"])
    .where("n.deleted_at", "is", null)
    .where("n.id", "in", (q) =>
      q
        .selectFrom("node_reference")
        .select("node_id")
        .where((eb) =>
          eb.or([
            eb.and([eb("source_kind", "=", "issue"), eb("source_id", "=", issueId)]),
            eb.and([eb("source_kind", "=", "comment"), eb("source_id", "in", own("comment"))]),
            eb.and([eb("source_kind", "=", "question"), eb("source_id", "in", own("question"))]),
          ]),
        ),
    )
    .orderBy("n.name")
    .orderBy("n.id")
    .execute();
  const ids = rows.map(({ id }) => id);
  const refs = await loadNodeRefs(db, ids);
  const fields = await loadFields(db, ids);
  return ids.map((id) => ({ ...required(refs, id), fields: required(fields, id) }));
}

const SHOWN_LINKS = 200;
async function loadNode(db: Db, row: NodeRow): Promise<GraphNodeDetail> {
  const [node] = await loadNodes(db, [row]);
  const links = await db
    .selectFrom("graph_link as l")
    .innerJoin("graph_relation as r", "r.id", "l.relation_id")
    .innerJoin("graph_node as o", (j) =>
      j.on(
        sql<SqlBool>`o.id = case when l.from_id = ${row.id} then l.to_id else l.from_id end
          and o.deleted_at is null`,
      ),
    )
    .selectAll("l")
    .select(["r.name as relation", "o.id as other"])
    .where((eb) => eb.or([eb("l.from_id", "=", row.id), eb("l.to_id", "=", row.id)]))
    .orderBy("r.position")
    .orderBy("o.name")
    .limit(SHOWN_LINKS)
    .execute();
  const others = await loadNodeRefs(
    db,
    links.map((l) => l.other),
  );
  const mentions = await db
    .selectFrom("node_reference")
    .select(["source_kind", "source_id"])
    .where("node_id", "=", row.id)
    .orderBy("source_kind")
    .orderBy("source_id")
    .execute();
  return {
    ...(node as GraphNode),
    body: row.body,
    links: links.map((l) => ({
      direction: l.from_id === row.id ? "out" : "in",
      relation: l.relation,
      node: required(others, l.other),
      fields: JSON.parse(l.fields),
      source: l.source,
      confirmedAt: l.confirmed_at,
    })),
    mentions: await loadTextReferences(db, mentions),
  };
}

async function listNodes(db: Db, args: QueryArgs<"graph.nodes">) {
  const graph = args.graph ? await findGraph(db, args.graph) : null;
  const before = args.confirmedBefore && new Date(args.confirmedBefore);
  if (before && Number.isNaN(before.getTime())) {
    throw invalidInput([
      { path: "confirmedBefore", message: tr("不是有效的时间", "Not a valid time") },
    ]);
  }
  const where = sql.join(
    [
      graph
        ? sql`n.graph_id = ${graph.id}`
        : sql`n.graph_id in (select id from graph where archived_at is null)`,
      // 已合并的不能单独找回，不列在已删除里。
      args.deleted
        ? sql`n.deleted_at is not null and n.merged_into is null`
        : sql`n.deleted_at is null`,
      ...(args.type
        ? [
            sql`exists (select 1 from graph_type t where t.id = n.type_id and t.name = ${args.type})`,
          ]
        : []),
      ...(args.source ? [sql`n.source = ${args.source}`] : []),
      ...(before ? [sql`n.confirmed_at < ${before.toISOString()}`] : []),
      ...(args.search
        ? [containsWords(args.search, ["n.name", "n.key", "n.body", "n.terms"])]
        : []),
      ...Object.entries(args.fields ?? {}).map(
        ([name, value]) => sql`exists (select 1 from graph_node_field f
          where f.node_id = n.id and f.name = ${name} and f.value = ${JSON.stringify(value)})`,
      ),
    ],
    sql` and `,
  );
  // 名称或 key 命中的排在只有属性、说明命中的前面。
  const rank = args.search
    ? sql`case when ${containsWords(args.search, ["n.name", "n.key"])} then 0 else 1 end`
    : sql`0`;
  const source = args.search
    ? sql`(select g.*, (select string_agg(f.name || ' ' || f.value, ' ') from graph_node_field f
        where f.node_id = g.id) as terms from graph_node g) n`
    : sql`graph_node n`;
  const last = args.cursor && decodeCursor(args.cursor, ["number", "string", "string"]);
  const after = last
    ? sql`and (${rank}, n.name, n.id) > (${last[0]}, ${last[1]}, ${last[2]})`
    : sql``;
  const { rows: totals } = await sql<{ total: number }>`
    select count(*) as total from ${source} where ${where}`.execute(db);
  const { rows } = await sql<NodeRow & { rank: number }>`
    select n.*, ${rank} as rank from ${source} where ${where} ${after}
    order by rank, n.name, n.id limit ${args.limit + 1}`.execute(db);
  const shown = rows.slice(0, args.limit);
  const end = rows.length > args.limit ? shown.at(-1) : undefined;
  return {
    items: await loadNodes(db, shown),
    total: Number(totals[0]?.total ?? 0),
    nextCursor: end ? encodeCursor([Number(end.rank), end.name, end.id]) : null,
  };
}

async function history(db: Db, args: QueryArgs<"graph.history">) {
  const graph = await findGraph(db, args.graph);
  let query = db
    .selectFrom("graph_change")
    .selectAll()
    .where("graph_id", "=", graph.id)
    .orderBy("seq", "desc")
    .limit(args.limit + 1);
  if (args.node) {
    const node = (await lookupNodes(db, graph.id, [args.node])).get(args.node);
    if (!node) throw missingNodes([args.node]);
    query = query.where((eb) => eb.or([eb("node_id", "=", node.id), eb("other_id", "=", node.id)]));
  }
  if (args.cursor)
    query = query.where("seq", "<", Number(decodeCursor(args.cursor, ["number"])[0]));
  const rows = await query.execute();
  const shown = rows.slice(0, args.limit);
  const refs = await loadNodeRefs(
    db,
    shown.flatMap((c) => [c.node_id, c.other_id]),
  );
  const sessions = await sessionsById(
    db,
    shown.map((c) => c.session_id),
  );
  const items: GraphChange[] = shown.map((c) => ({
    seq: c.seq,
    action: c.action,
    node: required(refs, c.node_id),
    relation: c.relation,
    other: c.other_id ? required(refs, c.other_id) : null,
    changes: JSON.parse(c.changes),
    by: required(sessions, c.session_id),
    at: c.created_at,
  }));
  const last = rows.length > args.limit ? shown.at(-1) : undefined;
  return { items, nextCursor: last ? encodeCursor([last.seq]) : null };
}

export const graphReaders: Readers<
  "graph.list" | "graph.get" | "graph.nodes" | "graph.node" | "graph.history"
> = {
  "graph.list": async ({ db }, args) => {
    const rows = await db
      .selectFrom("graph")
      .selectAll()
      .where("archived_at", args.archived ? "is not" : "is", null)
      .orderBy("name")
      .execute();
    return toGraphs(db, rows);
  },

  "graph.get": async ({ db }, args) => loadGraph(db, await findGraph(db, args.graph)),

  "graph.nodes": ({ db }, args) => listNodes(db, args),

  "graph.node": async ({ db }, args) => {
    if (args.graph) {
      const graph = await findGraph(db, args.graph);
      const node = (await lookupNodes(db, graph.id, [args.node])).get(args.node);
      if (!node) throw missingNodes([args.node]);
      return loadNode(db, node);
    }
    const rows = await db
      .selectFrom("graph_node")
      .selectAll()
      .where("id", "=", args.node)
      .execute();
    const [node] = await followMerges(db, rows);
    if (node) return loadNode(db, node);
    throw args.node.startsWith("nod_")
      ? missingNodes([args.node])
      : invalidInput([
          { path: "graph", message: tr("用 key 时须写明图谱", "Required when node is a key") },
        ]);
  },

  "graph.history": ({ db }, args) => history(db, args),
};
