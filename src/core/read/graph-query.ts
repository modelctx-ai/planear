import type { Connection, Database, ParamValue } from "@relate/relate";
import {
  invalidInput,
  type QueryArgs,
  type QueryOutput,
  SignalError,
} from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import { type Db, readOnly } from "../../db/open.ts";
import { required, unique } from "../lookup.ts";
import type { Row } from "../tx.ts";
import { findGraph, liveLinks, loadFields, relationsOf, typesOf } from "./graph.ts";
import { saveQuery } from "./graph-log.ts";
import { type Slice, sliceOf } from "./graph-slice.ts";
import { loadView, SHOWN_NODES } from "./graph-view.ts";

/**
 * Cypher 查询。数据以 SQLite 为准，查询时把整个图谱载入内存中的 Relate（Neo4j 的嵌入式引擎），
 * 之后有写入时只更新改动的部分。引擎不能写回，也读不到文件和网络。
 * 图谱页左侧生成的几种简单语句直接从数据库取，见 graph-slice.ts。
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
/** 改动超过这么多，或超过全部的一成，就重新载入整个图谱。 */
const PATCHED = 2000;

/** 内存里的内容取自哪个时刻。 */
interface Moment {
  revision: number;
  /** 读取的时间和当时最后一条改动，用来找出之后变过的。 */
  at: string;
  seq: number;
  /** 类型和关系的名称。改过名就重新载入。 */
  names: Map<string, string>;
}
interface Loaded extends Moment {
  engine: Database;
  /** 节点的 ID 对应引擎里的哪个元素。 */
  elements: Map<string, unknown>;
  /** 载入以来更新过的节点数。 */
  patched: number;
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

async function momentOf(db: Db, graphId: string, now: Date): Promise<Moment> {
  const { revision } = await findGraph(db, graphId);
  const last = await db
    .selectFrom("graph_change")
    .select("seq")
    .where("graph_id", "=", graphId)
    .orderBy("seq", "desc")
    .limit(1)
    .executeTakeFirst();
  const defined = [...(await typesOf(db, graphId)), ...(await relationsOf(db, graphId))];
  return {
    ...{ revision, at: now.toISOString(), seq: last?.seq ?? 0 },
    names: new Map(defined.map(({ id, name }) => [id, name])),
  };
}

/** 那一刻之后变过的节点，包括关系变过的两端。再次写入而内容没变的没有改动记录，按确认时间找。 */
async function touchedSince(db: Db, graphId: string, { at, seq }: Moment): Promise<string[]> {
  const changes = db
    .selectFrom("graph_change")
    .where("graph_id", "=", graphId)
    .where("seq", ">", seq);
  const links = db
    .selectFrom("graph_link")
    .where("graph_id", "=", graphId)
    .where("confirmed_at", ">=", at);
  const rows = await changes
    .select("node_id as id")
    .union(changes.select((eb) => eb.fn.coalesce("other_id", "node_id").as("id")))
    .union(
      db
        .selectFrom("graph_node")
        .where("graph_id", "=", graphId)
        .where("confirmed_at", ">=", at)
        .select("id"),
    )
    .union(links.select("from_id as id"))
    .union(links.select("to_id as id"))
    .execute();
  return rows.map(({ id }) => id);
}

/** 只更新变过的节点和它们的关系。改动太多、改过名时不适用，返回 false。 */
async function patch(db: Db, entry: Loaded, graphId: string, now: Date): Promise<boolean> {
  const fresh = await readOnly(db, async (tx) => {
    const moment = await momentOf(tx, graphId, now);
    if ([...entry.names].some(([id, name]) => moment.names.get(id) !== name)) return undefined;
    const touched = await touchedSince(tx, graphId, entry);
    if (entry.patched + touched.length > Math.max(PATCHED, entry.elements.size / 10))
      return undefined;
    return { moment, touched, rows: await readRows(tx, graphId, touched) };
  });
  if (!fresh) return false;
  const { moment, touched, rows } = fresh;
  entry.users += 1;
  const connection = entry.engine.connect();
  try {
    // 正在算的查询看不到改了一半的样子。
    connection.begin();
    const gone = touched.flatMap((id) => entry.elements.get(id) ?? []) as ParamValue[];
    await connection.queryAsync("MATCH (n) WHERE elementId(n) IN $gone DETACH DELETE n", { gone });
    const elements = new Map(entry.elements);
    for (const id of touched) elements.delete(id);
    await insertRows(connection, rows, elements);
    connection.commit();
    Object.assign(entry, moment, { elements, patched: entry.patched + touched.length });
    return true;
  } finally {
    connection.close();
    entry.users -= 1;
    release(entry);
  }
}

/** 让内存里的内容跟上数据库：能只更新改动的就更新，否则载入整份，换下旧的。 */
async function refresh(db: Db, memory: Memory, graphId: string, now: Date) {
  const old = memory.kept.get(graphId);
  // 更新不成时旧的那份没有变，载入整份即可。
  if (old && (await patch(db, old, graphId, now).catch(() => false))) return;
  const { moment, rows } = await readOnly(db, async (tx) => ({
    moment: await momentOf(tx, graphId, now),
    rows: await readRows(tx, graphId),
  }));
  const loaded = await load(rows);
  drop(memory, graphId);
  memory.kept.set(graphId, { ...moment, ...loaded, patched: 0, users: 0, dropped: false });
  const [oldest] = memory.kept.keys();
  if (oldest && memory.kept.size > KEPT) drop(memory, oldest);
}

/** 用载入好的图谱做一件事。内容不早于给出的修订；一直有人写入时，不追着最新的重新载入。 */
async function withGraph<T>(
  db: Db,
  graph: Row<"graph">,
  now: Date,
  run: (engine: Database) => Promise<T>,
) {
  const memory = memories.get(db) ?? { kept: new Map(), loading: new Map() };
  memories.set(db, memory);
  let entry = memory.kept.get(graph.id);
  while (!entry || entry.revision < graph.revision) {
    const others = memory.loading.get(graph.id);
    if (others) await others.catch(() => {});
    else {
      const loading = refresh(db, memory, graph.id, now).finally(() =>
        memory.loading.delete(graph.id),
      );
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
/** 整个图谱，或其中一些节点和它们的全部关系。 */
async function readRows(db: Db, graphId: string, only?: string[]) {
  let some = db
    .selectFrom("graph_node")
    .select(["id", "key", "name", "type_id", "body", "source", "confirmed_at"])
    .where("graph_id", "=", graphId)
    .where("deleted_at", "is", null);
  let links = liveLinks(db)
    .select(["l.from_id", "l.to_id", "l.relation_id", "l.fields"])
    .select(["l.source", "l.confirmed_at"])
    .where("l.graph_id", "=", graphId);
  if (only) {
    some = some.where("id", "in", only);
    links = links.where((eb) => eb.or([eb("l.from_id", "in", only), eb("l.to_id", "in", only)]));
  }
  const nodes = await some.execute();
  return {
    types: new Map((await typesOf(db, graphId)).map((t) => [t.id, t.name])),
    relations: new Map((await relationsOf(db, graphId)).map((r) => [r.id, r.name])),
    nodes,
    fields: await loadFields(
      db,
      nodes.map(({ id }) => id),
    ),
    links: await links.execute(),
  };
}

async function load(rows: Rows): Promise<Pick<Loaded, "engine" | "elements">> {
  const engine = (await relate()).Database.open(":memory:");
  const connection = engine.connect();
  const elements: Loaded["elements"] = new Map();
  try {
    await insertRows(connection, rows, elements);
    return { engine, elements };
  } catch (error) {
    engine.close();
    throw error;
  } finally {
    connection.close();
  }
}

/** 写入节点和关系，新节点记进 elements。 */
async function insertRows(
  connection: Connection,
  { types, relations, nodes, fields, links }: Rows,
  elements: Loaded["elements"],
) {
  /** 分批转换和写入，中间让出，不让别的请求久等。 */
  const insert = async <T>(statement: string, all: T[], toRow: (one: T) => object) => {
    const returned = [];
    for (let at = 0; at < all.length; at += BATCH) {
      const rows = all.slice(at, at + BATCH).map(toRow) as ParamValue[];
      returned.push(...(await connection.queryAsync(statement, { rows })).rows);
    }
    return returned;
  };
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
  for (const { id, element } of created) elements.set(String(id), element);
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

interface Asked {
  graph: Row<"graph">;
  types: Row<"graph_type">[];
  relations: Row<"graph_relation">[];
  statement: string;
  parameters: Record<string, ParamValue>;
}

/** 用引擎执行。 */
async function compute(
  db: Db,
  { graph, types, relations, statement, parameters }: Asked,
  now: Date,
) {
  const defined = [...types, ...relations];
  const known = [
    ...["body", "source"],
    ...defined.map(({ name }) => name),
    ...types.flatMap(({ fields }) => (JSON.parse(fields) as { name: string }[]).map((f) => f.name)),
  ];
  const started = performance.now();
  return withGraph(db, graph, now, async (engine) => {
    const loadMs = performance.now() - started;
    const connection = engine.connect();
    try {
      connection.setStatementTimeout(TIMEOUT);
      // 结果再多也只给这么些，先限制住，免得白白取出几万行。自己写了 LIMIT 的会不合语法，照原样执行。
      const bounded = `${statement}\nLIMIT ${ROWS + 1}`;
      const limits = await connection.classifyAsync(bounded, parameters).then(
        () => true,
        () => false,
      );
      const chosen = limits ? bounded : statement;
      const plan = await connection.classifyAsync(chosen, parameters);
      const result = await connection.readOnly(() => connection.queryAsync(chosen, parameters));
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
        loadMs,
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
}

/** 引擎给出的各行，节点换成名称和编号。 */
function answerOf({ records, columns, ends, warnings }: Awaited<ReturnType<typeof compute>>) {
  const kept = records.slice(0, ROWS);
  const plain = kept.every(isGraphOnly);
  const shown = (value: unknown, refs: Refs): unknown => {
    if (isEntity(value, "node")) return refs.get(String(value.properties._id)) ?? null;
    if (isEntity(value, "relationship")) {
      const { source: _, confirmedAt: __, ...fields } = value.properties;
      return { relation: (value as unknown as { type: string }).type, fields };
    }
    if (typeof value === "bigint") return String(value);
    if (Array.isArray(value)) return value.map((one) => shown(one, refs));
    if (!value || typeof value !== "object") return value ?? null;
    return Object.fromEntries(
      Object.entries(value).flatMap(([name, v]) =>
        name === "_id" ? [] : [[name, shown(v, refs)]],
      ),
    );
  };
  return {
    ids: unique([
      ...kept
        .flatMap(entitiesIn)
        .flatMap((e) => (isEntity(e, "node") ? String(e.properties._id) : [])),
      ...ends,
    ]),
    records: kept.length,
    cut: records.length > ROWS,
    columns: plain ? [] : columns,
    rowsWith: (refs: Refs) =>
      plain ? [] : kept.map((row) => row.map((value) => shown(value, refs))),
    warnings,
  };
}
type Refs = Map<string, { key: string; name: string; type: string }>;
type Answer = ReturnType<typeof answerOf>;

const answerFrom = ({ ids, records, columns, rows }: Slice): Answer => ({
  ...{ ids, records, columns, cut: false, warnings: [] },
  rowsWith: (refs) => rows.map(([id, value]) => [refs.get(id) ?? null, value]),
});

/** 自己分段读取数据库，不在 readOnly 里调用。每次执行都记下耗时。 */
export async function queryGraph(
  db: Db,
  { graph: ref, query: statement, parameters }: QueryArgs<"graph.query">,
  now: Date,
): Promise<QueryOutput<"graph.query">> {
  const started = performance.now();
  const passed = () => Math.round(performance.now() - started);
  const { slice, ...asked } = await readOnly(db, async (tx) => {
    const graph = await findGraph(tx, ref);
    const types = await typesOf(tx, graph.id);
    const relations = await relationsOf(tx, graph.id);
    const slice = await sliceOf(tx, graph.id, statement, types, relations);
    return { graph, types, relations, slice };
  });
  const graphId = asked.graph.id;
  let loadMs = 0;
  const save = (records: number, error: string | null) =>
    saveQuery(db, {
      ...{ graph_id: graphId, statement, records, error, ms: passed() },
      ...{ load_ms: Math.round(loadMs), created_at: now.toISOString() },
    });
  let answer: Answer;
  try {
    if (slice) answer = answerFrom(slice);
    else {
      const given = { ...asked, statement, parameters: parameters as Record<string, ParamValue> };
      const computed = await compute(db, given, now);
      loadMs = computed.loadMs;
      answer = answerOf(computed);
    }
  } catch (error) {
    if (error instanceof SignalError) await save(0, error.message);
    throw error;
  }
  const { ids, records, cut, columns, rowsWith, warnings } = answer;
  // 载入之后刚好被删掉的不算。
  const { nodes, links, truncated } = await readOnly(db, (tx) =>
    loadView(tx, ids.slice(0, SHOWN_NODES)),
  );
  const refs: Refs = new Map(nodes.map(({ id, key, name, type }) => [id, { key, name, type }]));
  const ms = passed();
  await save(records, null);
  return {
    ...{ nodes, links, columns, rows: rowsWith(refs), records, warnings, ms },
    truncated: truncated || cut || ids.length > SHOWN_NODES,
  };
}
