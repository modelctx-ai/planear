import type { Database, ParamValue } from "@relate/relate";
import { invalidInput, type QueryArgs, type QueryOutput } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import { type Db, readOnly } from "../../db/open.ts";
import { required, unique } from "../lookup.ts";
import type { Row } from "../tx.ts";
import { findGraph, liveLinks, loadFields, relationsOf, typesOf } from "./graph.ts";
import { loadView, SHOWN_NODES } from "./graph-view.ts";

/**
 * Cypher 查询。数据以 SQLite 为准，查询时把整个图谱载入内存中的 Relate（Neo4j 的嵌入式引擎），
 * 图谱再写入时重新载入。引擎不能写回，也读不到文件和网络。
 *
 * 数据库只有一条连接，载入和计算又可能要几秒，所以只在读数据时占用它，其余时间让给别的请求。
 */

/** 用到才加载：没有对应平台的原生库时，只有查询不可用，服务照常启动。 */
const relate = () => import("@relate/relate");

const ROWS = 1000;
const TIMEOUT = 5000;
const BATCH = 5000;
/** 同时留在内存里的图谱数。 */
const KEPT = 4;

interface Loaded {
  revision: number;
  engine: Database;
  /** 正在用它的查询数。换下来之后，最后一个用完才释放。 */
  users: number;
  dropped: boolean;
}
interface Memory {
  /** 最近用过的排在最后。 */
  kept: Map<string, Loaded>;
  /** 正在载入的。同一图谱一次只载入一份，期间到的查询等它。 */
  loading: Map<string, Promise<unknown>>;
}
/** 按数据库区分，测试里同时开着几个。 */
const memories = new WeakMap<Db, Memory>();

function release(entry: Loaded) {
  if (entry.dropped && !entry.users) entry.engine.close();
}
function drop({ kept }: Memory, id: string) {
  const entry = kept.get(id);
  if (!entry) return;
  kept.delete(id);
  entry.dropped = true;
  release(entry);
}

/** 载入当前的内容，换下旧的。 */
async function reload(db: Db, memory: Memory, graphId: string) {
  const { revision, rows } = await readOnly(db, async (tx) => ({
    revision: (await findGraph(tx, graphId)).revision,
    rows: await readRows(tx, graphId),
  }));
  const engine = await load(rows);
  drop(memory, graphId);
  memory.kept.set(graphId, { revision, engine, users: 0, dropped: false });
  const [oldest] = memory.kept.keys();
  if (oldest && memory.kept.size > KEPT) drop(memory, oldest);
}

/** 用载入好的图谱做一件事。内容不早于给出的修订；一直有人写入时，不追着最新的重新载入。 */
async function withGraph<T>(db: Db, graph: Row<"graph">, run: (engine: Database) => Promise<T>) {
  const memory = memories.get(db) ?? { kept: new Map(), loading: new Map() };
  memories.set(db, memory);
  let entry = memory.kept.get(graph.id);
  while (!entry || entry.revision < graph.revision) {
    const others = memory.loading.get(graph.id);
    if (others) await others.catch(() => {});
    else {
      const loading = reload(db, memory, graph.id).finally(() => memory.loading.delete(graph.id));
      memory.loading.set(graph.id, loading);
      await loading;
    }
    entry = memory.kept.get(graph.id);
  }
  memory.kept.delete(graph.id);
  memory.kept.set(graph.id, entry);
  entry.users += 1;
  try {
    return await run(entry.engine);
  } finally {
    entry.users -= 1;
    release(entry);
  }
}

type Rows = Awaited<ReturnType<typeof readRows>>;
async function readRows(db: Db, graphId: string) {
  const nodes = await db
    .selectFrom("graph_node")
    .select(["id", "key", "name", "type_id", "body", "source", "confirmed_at"])
    .where("graph_id", "=", graphId)
    .where("deleted_at", "is", null)
    .execute();
  return {
    types: new Map((await typesOf(db, graphId)).map((t) => [t.id, t.name])),
    relations: new Map((await relationsOf(db, graphId)).map((r) => [r.id, r.name])),
    nodes,
    fields: await loadFields(
      db,
      nodes.map(({ id }) => id),
    ),
    links: await liveLinks(db)
      .select(["l.from_id", "l.to_id", "l.relation_id", "l.fields"])
      .select(["l.source", "l.confirmed_at"])
      .where("l.graph_id", "=", graphId)
      .execute(),
  };
}

async function load({ types, relations, nodes, fields, links }: Rows): Promise<Database> {
  const engine = (await relate()).Database.open(":memory:");
  const connection = engine.connect();
  /** 分批转换和写入，中间让出，不让别的请求久等。 */
  const insert = async <T>(statement: string, all: T[], toRow: (one: T) => object) => {
    const returned = [];
    for (let at = 0; at < all.length; at += BATCH) {
      const rows = all.slice(at, at + BATCH).map(toRow) as ParamValue[];
      returned.push(...(await connection.queryAsync(statement, { rows })).rows);
    }
    return returned;
  };
  try {
    const created = await insert(
      `UNWIND $rows AS row CREATE (n:$(row.type)) SET n = row.properties
       RETURN n._id AS id, elementId(n) AS element`,
      nodes,
      (n) => ({
        type: required(types, n.type_id),
        properties: {
          ...fields.get(n.id),
          ...{ _id: n.id, key: n.key, name: n.name, body: n.body || null },
          ...{ source: n.source, confirmedAt: n.confirmed_at },
        },
      }),
    );
    const elements = new Map(created.map(({ id, element }) => [id, element]));
    await insert(
      `UNWIND $rows AS row
       MATCH (a) WHERE elementId(a) = row.from MATCH (b) WHERE elementId(b) = row.to
       CREATE (a)-[r:$(row.relation)]->(b) SET r = row.properties`,
      links,
      (l) => ({
        from: elements.get(l.from_id),
        to: elements.get(l.to_id),
        relation: required(relations, l.relation_id),
        properties: { ...JSON.parse(l.fields), source: l.source, confirmedAt: l.confirmed_at },
      }),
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

/** 自己分段读取数据库，不在 readOnly 里调用。 */
export async function queryGraph(
  db: Db,
  { graph: ref, query: statement, parameters }: QueryArgs<"graph.query">,
): Promise<QueryOutput<"graph.query">> {
  const { graph, types, relations } = await readOnly(db, async (tx) => {
    const graph = await findGraph(tx, ref);
    return {
      ...{ graph, types: await typesOf(tx, graph.id) },
      relations: await relationsOf(tx, graph.id),
    };
  });
  const defined = [...types, ...relations];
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
      // 结果再多也只给这么些，先限制住，免得白白取出几万行。自己写了 LIMIT 的会不合语法，照原样执行。
      const bounded = `${statement}\nLIMIT ${ROWS + 1}`;
      const limits = await connection.classifyAsync(bounded, values).then(
        () => true,
        () => false,
      );
      const chosen = limits ? bounded : statement;
      const plan = await connection.classifyAsync(chosen, values);
      const result = await connection.readOnly(() => connection.queryAsync(chosen, values));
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
  // 载入之后刚好被删掉的不算。
  const { nodes, links, truncated } = await readOnly(db, (tx) =>
    loadView(tx, all.slice(0, SHOWN_NODES)),
  );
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
    links,
    columns: plain ? [] : columns,
    rows: plain ? [] : kept.map((row) => row.map(shown)),
    truncated: truncated || records.length > ROWS || all.length > SHOWN_NODES,
    warnings,
  };
}
