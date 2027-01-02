import type { Database, ParamValue } from "@relate/relate";
import { type GraphLink, invalidInput, type QueryArgs } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import type { Db } from "../../db/open.ts";
import { required, unique } from "../lookup.ts";
import type { Row } from "../tx.ts";
import type { Readers } from "./context.ts";
import { findGraph, liveLinks, loadFields, loadNodes, relationsOf, typesOf } from "./graph.ts";

/**
 * Cypher 查询。数据以 SQLite 为准，查询时把整个图谱载入内存中的 Relate（Neo4j 的嵌入式引擎），
 * 图谱再写入时重新载入。引擎不能写回，也读不到文件和网络。
 */

/** 用到才加载：没有对应平台的原生库时，只有查询不可用，服务照常启动。 */
const relate = () => import("@relate/relate");

const NODES = 500;
const LINKS = 2000;
const ROWS = 1000;
const TIMEOUT = 5000;
const BATCH = 5000;
/** 同时留在内存里的图谱数。 */
const KEPT = 4;

interface Loaded {
  revision: number;
  db: Promise<Database>;
  /** 正在用它的查询数。换下来之后，最后一个用完才释放。 */
  users: number;
  dropped: boolean;
}
/** 按数据库区分，测试里同时开着几个。最近用过的排在最后。 */
const loaded = new WeakMap<Db, Map<string, Loaded>>();

async function release(entry: Loaded) {
  if (entry.dropped && !entry.users) (await entry.db.catch(() => null))?.close();
}
async function drop(entries: Map<string, Loaded>, id: string) {
  const entry = entries.get(id);
  if (!entry) return;
  entries.delete(id);
  entry.dropped = true;
  await release(entry);
}

/** 用载入好的图谱做一件事。 */
async function withGraph<T>(db: Db, graph: Row<"graph">, run: (engine: Database) => Promise<T>) {
  const entries = loaded.get(db) ?? new Map<string, Loaded>();
  loaded.set(db, entries);
  let entry = entries.get(graph.id);
  if (!entry || entry.revision !== graph.revision) {
    void drop(entries, graph.id);
    entry = { revision: graph.revision, db: load(db, graph.id), users: 0, dropped: false };
  }
  entries.delete(graph.id);
  entries.set(graph.id, entry);
  const [oldest] = entries.keys();
  if (oldest && entries.size > KEPT) void drop(entries, oldest);
  entry.users += 1;
  try {
    return await run(await entry.db);
  } catch (error) {
    // 载入失败的不留着，下次重来。
    await entry.db.catch(() => drop(entries, graph.id));
    throw error;
  } finally {
    entry.users -= 1;
    await release(entry);
  }
}

async function load(db: Db, graphId: string): Promise<Database> {
  const types = new Map((await typesOf(db, graphId)).map((t) => [t.id, t.name]));
  const relations = new Map((await relationsOf(db, graphId)).map((r) => [r.id, r.name]));
  const engine = (await relate()).Database.open(":memory:");
  const connection = engine.connect();
  const insert = async (statement: string, rows: object[]) => {
    const returned = [];
    for (let at = 0; at < rows.length; at += BATCH) {
      const batch = rows.slice(at, at + BATCH) as ParamValue[];
      returned.push(...(await connection.queryAsync(statement, { rows: batch })).rows);
    }
    return returned;
  };
  try {
    const nodes = await db
      .selectFrom("graph_node")
      .select(["id", "key", "name", "type_id", "body", "source", "confirmed_at"])
      .where("graph_id", "=", graphId)
      .where("deleted_at", "is", null)
      .execute();
    const fields = await loadFields(
      db,
      nodes.map(({ id }) => id),
    );
    const created = await insert(
      `UNWIND $rows AS row CREATE (n:$(row.type)) SET n = row.properties
       RETURN n._id AS id, elementId(n) AS element`,
      nodes.map((n) => ({
        type: required(types, n.type_id),
        properties: {
          ...fields.get(n.id),
          ...{ _id: n.id, key: n.key, name: n.name, body: n.body || null },
          ...{ source: n.source, confirmedAt: n.confirmed_at },
        },
      })),
    );
    const elements = new Map(created.map(({ id, element }) => [id, element]));
    const links = await liveLinks(db)
      .select(["l.id", "l.from_id", "l.to_id", "l.relation_id", "l.fields"])
      .select(["l.source", "l.confirmed_at"])
      .where("l.graph_id", "=", graphId)
      .execute();
    await insert(
      `UNWIND $rows AS row
       MATCH (a) WHERE elementId(a) = row.from MATCH (b) WHERE elementId(b) = row.to
       CREATE (a)-[r:$(row.relation)]->(b) SET r = row.properties`,
      links.map((l) => ({
        from: elements.get(l.from_id),
        to: elements.get(l.to_id),
        relation: required(relations, l.relation_id),
        properties: { ...JSON.parse(l.fields), source: l.source, confirmedAt: l.confirmed_at },
      })),
    );
    return engine;
  } catch (error) {
    engine.close();
    throw error;
  } finally {
    connection.close();
  }
}

const isEntity = (value: unknown, kind: "node" | "relationship"): value is Entity =>
  typeof value === "object" && value !== null && "kind" in value && value.kind === kind;
interface Entity {
  elementId: string;
  startElementId: string;
  endElementId: string;
  properties: Record<string, unknown>;
}
/** 值里的节点与关系，路径和列表逐个展开。 */
function entitiesIn(value: unknown): Entity[] {
  if (isEntity(value, "node") || isEntity(value, "relationship")) return [value];
  if (Array.isArray(value)) return value.flatMap(entitiesIn);
  return value && typeof value === "object" ? Object.values(value).flatMap(entitiesIn) : [];
}
/** 只含节点、关系和路径。 */
const isGraphOnly = (value: unknown): boolean =>
  value === null ||
  isEntity(value, "node") ||
  isEntity(value, "relationship") ||
  (Array.isArray(value) && value.length > 0 && value.every(isGraphOnly));

async function query(
  db: Db,
  { graph: ref, query: statement, parameters }: QueryArgs<"graph.query">,
) {
  const graph = await findGraph(db, ref);
  const types = await typesOf(db, graph.id);
  const defined = [...types, ...(await relationsOf(db, graph.id))];
  const known = [
    ...["body", "source"],
    ...defined.map(({ name }) => name),
    ...types.flatMap(({ fields }) => (JSON.parse(fields) as { name: string }[]).map((f) => f.name)),
  ];
  const { columns, records, warnings, ends } = await withGraph(db, graph, async (engine) => {
    const connection = engine.connect();
    try {
      connection.setStatementTimeout(TIMEOUT);
      const values = parameters as Record<string, ParamValue>;
      const plan = await connection.classifyAsync(statement, values);
      const result = await connection.readOnly(() => connection.queryAsync(statement, values));
      const records = result.rows.map((row) => result.columns.map((column) => row[column]));
      // 只返回关系时，把两端也找出来。
      const found = records.slice(0, ROWS).flatMap(entitiesIn);
      const missing = unique(
        found.flatMap((e) =>
          isEntity(e, "relationship") ? [e.startElementId, e.endElementId] : [],
        ),
      );
      const ends = missing.length
        ? connection.query("MATCH (n) WHERE elementId(n) IN $ids RETURN n._id AS id", {
            ids: missing,
          }).rows
        : [];
      return {
        columns: result.columns,
        records,
        ends: ends.map(({ id }) => String(id)),
        warnings: plan.notifications
          .filter(({ category }) => category === "UNRECOGNIZED")
          .map(({ description }) => description)
          // 定义过、还没有数据的不算写错。
          .filter((text) => !known.some((name) => text.includes(`\`${name}\``))),
      };
    } catch (error) {
      if (!(error instanceof (await relate()).RelateError) || error.stage === "internal")
        throw error;
      throw invalidInput(
        [{ path: "query", message: error.message }],
        [
          tr(
            `只能读。类型和关系有 ${defined.map(({ name }) => name).join("、")}`,
            `Read-only. Types and relations: ${defined.map(({ name }) => name).join(", ")}`,
          ),
        ],
      );
    } finally {
      connection.close();
    }
  });

  const kept = records.slice(0, ROWS);
  const all = unique([
    ...kept
      .flatMap(entitiesIn)
      .flatMap((e) => (isEntity(e, "node") ? String(e.properties._id) : [])),
    ...ends,
  ]);
  const ids = all.slice(0, NODES);
  const rows = ids.length
    ? await db.selectFrom("graph_node").selectAll().where("id", "in", ids).execute()
    : [];
  const byId = new Map(rows.map((row) => [row.id, row]));
  // 载入之后刚好被删掉的不算。
  const nodes = await loadNodes(
    db,
    ids.flatMap((id) => byId.get(id) ?? []),
  );
  const links = ids.length
    ? await db
        .selectFrom("graph_link as l")
        .innerJoin("graph_relation as r", "r.id", "l.relation_id")
        .selectAll("l")
        .select("r.name as relation")
        .where("l.from_id", "in", ids)
        .where("l.to_id", "in", ids)
        .orderBy("r.position")
        .orderBy("l.id")
        .limit(LINKS + 1)
        .execute()
    : [];
  const refs = new Map(nodes.map(({ id, key, name, type }) => [id, { key, name, type }]));
  const shown = (value: unknown): unknown => {
    if (isEntity(value, "node")) return refs.get(String(value.properties._id)) ?? null;
    if (isEntity(value, "relationship")) {
      const { source: _, confirmedAt: __, ...fields } = value.properties;
      return { relation: (value as unknown as { type: string }).type, fields };
    }
    if (typeof value === "bigint") return String(value);
    if (Array.isArray(value)) return value.map(shown);
    if (!value || typeof value !== "object") return value ?? null;
    return Object.fromEntries(
      Object.entries(value).flatMap(([name, v]) => (name === "_id" ? [] : [[name, shown(v)]])),
    );
  };
  const plain = kept.every(isGraphOnly);
  return {
    nodes,
    links: links.slice(0, LINKS).map(
      (l): GraphLink => ({
        from: required(byId, l.from_id).key,
        relation: l.relation,
        to: required(byId, l.to_id).key,
        fields: JSON.parse(l.fields),
        source: l.source,
        confirmedAt: l.confirmed_at,
      }),
    ),
    columns: plain ? [] : columns,
    rows: plain ? [] : kept.map((row) => row.map(shown)),
    truncated: records.length > ROWS || all.length > NODES || links.length > LINKS,
    warnings,
  };
}

export const graphQueryReaders: Readers<"graph.query"> = {
  "graph.query": ({ db }, args) => query(db, args),
};
