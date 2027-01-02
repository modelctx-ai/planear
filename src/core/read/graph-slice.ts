import { sql } from "kysely";
import type { Db } from "../../db/open.ts";
import type { Row } from "../tx.ts";
import { lookupNodes } from "./graph.ts";

/**
 * 图谱页左侧和复制链接生成的语句，直接从数据库取，不必先载入查询引擎。
 * 取出的须符合语句本身的意思；认不出的、用到未定义名称的交给引擎。
 */

export interface Slice {
  /** 涉及的节点。 */
  ids: string[];
  records: number;
  /** 除节点外还返回了属性值时，各行的节点 ID 和值。 */
  columns: string[];
  rows: [id: string, value: unknown][];
}

const NAME = "(?:`((?:[^`]|``)+)`|([\\p{L}_][\\p{L}\\p{N}_]*))";
const form = (source: string) => new RegExp(`^${source}$`, "u");
const LIMIT = "LIMIT (\\d{1,3})";
const NODES = form(`MATCH \\(n(?::${NAME})?\\) RETURN n ${LIMIT}`);
const LINKS = form(`MATCH p=\\(\\)(?:-\\[:${NAME}\\]-|--)>\\(\\) RETURN p ${LIMIT}`);
const FIELD = form(`MATCH \\(n\\) WHERE n\\.${NAME} IS NOT NULL RETURN n, n\\.${NAME} ${LIMIT}`);
const KEYS = form("MATCH \\(n\\) WHERE n\\.key IN (\\[.*\\]) RETURN n");
/** 不在属性表里的。 */
const BUILT_IN = new Set(["_id", "key", "name", "body", "source", "confirmedAt"]);

const unquote = (quoted?: string, plain?: string) => quoted?.replaceAll("``", "`") ?? plain;

function keysIn(list: string): string[] | undefined {
  try {
    const keys: unknown = JSON.parse(list);
    if (Array.isArray(keys) && keys.every((key) => typeof key === "string")) return keys;
  } catch {
    // 不是这种写法。
  }
  return undefined;
}

/** 关系多的在前，画出来才有得看。 */
const byDegree = sql`(select count(*) from graph_link where from_id = n.id)
  + (select count(*) from graph_link where to_id = n.id) desc, n.name, n.id`;

export async function sliceOf(
  db: Db,
  graphId: string,
  statement: string,
  types: Row<"graph_type">[],
  relations: Row<"graph_relation">[],
): Promise<Slice | undefined> {
  const text = statement.trim();
  const only = (ids: string[]): Slice => ({ ids, records: ids.length, columns: [], rows: [] });
  const live = db
    .selectFrom("graph_node as n")
    .where("n.graph_id", "=", graphId)
    .where("n.deleted_at", "is", null);

  const nodes = NODES.exec(text);
  if (nodes) {
    const name = unquote(nodes[1], nodes[2]);
    const type = types.find((one) => one.name === name);
    if (name && !type) return undefined;
    const some = type ? live.where("n.type_id", "=", type.id) : live;
    const rows = await some.select("n.id").orderBy(byDegree).limit(Number(nodes[3])).execute();
    return only(rows.map(({ id }) => id));
  }

  const links = LINKS.exec(text);
  if (links) {
    const name = unquote(links[1], links[2]);
    const relation = relations.find((one) => one.name === name);
    if (name && !relation) return undefined;
    // 每个终点先取五条，不让一个终点占满。
    const { rows } = await sql<{ from_id: string; to_id: string }>`
      select from_id, to_id from (
        select l.from_id, l.to_id,
          (row_number() over (partition by l.to_id order by l.id) - 1) / 5 as round
        from graph_link l
        where l.graph_id = ${graphId}
          ${relation ? sql`and l.relation_id = ${relation.id}` : sql``}
          and l.from_id not in (select id from graph_node where deleted_at is not null)
          and l.to_id not in (select id from graph_node where deleted_at is not null)
      ) order by round, to_id, from_id limit ${Number(links[3])}`.execute(db);
    const ids = [...new Set(rows.flatMap((row) => [row.from_id, row.to_id]))];
    return { ...only(ids), records: rows.length };
  }

  const field = FIELD.exec(text);
  if (field) {
    const name = unquote(field[1], field[2]);
    if (!name || name !== unquote(field[3], field[4]) || BUILT_IN.has(name)) return undefined;
    const rows = await live
      .innerJoin("graph_node_field as f", "f.node_id", "n.id")
      .where("f.name", "=", name)
      .select(["n.id", "f.value"])
      .orderBy(byDegree)
      .limit(Number(field[5]))
      .execute();
    if (!rows.length) return undefined;
    return {
      ...only(rows.map(({ id }) => id)),
      columns: ["n", text.slice(text.indexOf(", ") + 2, text.lastIndexOf(" LIMIT"))],
      rows: rows.map(({ id, value }) => [id, JSON.parse(value)]),
    };
  }

  const keys = keysIn(KEYS.exec(text)?.[1] ?? "");
  if (!keys) return undefined;
  const found = await lookupNodes(db, graphId, keys);
  // 引擎里没有合并掉的 key，也不认 ID。
  return only(
    [...new Set(keys)].flatMap((key) => {
      const node = found.get(key);
      return node?.key === key && !node.deleted_at ? node.id : [];
    }),
  );
}
