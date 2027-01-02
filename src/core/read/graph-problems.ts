import {
  type GraphField,
  GraphProblemKind,
  type QueryArgs,
  type ResultFields,
} from "../../contract/index.ts";
import type { Db } from "../../db/open.ts";
import { required } from "../lookup.ts";
import type { Row } from "../tx.ts";
import type { QueryContext, Readers } from "./context.ts";
import { findGraph, liveLinks, loadNodeRefs, relationsOf, typesOf } from "./graph.ts";

interface Problem {
  kind: GraphProblemKind;
  nodes: string[];
  fields?: string[];
  relation?: string;
  confirmedAt?: string;
}
interface Facts {
  types: Row<"graph_type">[];
  relations: Row<"graph_relation">[];
  nodes: (Pick<Row<"graph_node">, "id" | "name" | "type_id" | "confirmed_at"> & {
    fields: ResultFields;
  })[];
  links: Pick<Row<"graph_link">, "from_id" | "relation_id" | "to_id">[];
  now: Date;
}

const DAY = 24 * 60 * 60 * 1000;
/** 大小写、空格和标点不同的视为同名。全是标点的名称照原样比。 */
const plain = (name: string) => {
  const lower = name.normalize("NFKC").toLowerCase();
  return lower.replaceAll(/[\s\p{P}]+/gu, "") || lower;
};

/** 按数据本身就能判断的问题，不读写数据库。 */
export function problemsIn({ types, relations, nodes, links, now }: Facts): Problem[] {
  const problems: Problem[] = [];
  const typeOf = new Map(
    types.map((t) => [t.id, { ...t, fields: JSON.parse(t.fields) as GraphField[] }]),
  );
  const nodeTypes = new Map(nodes.map((n) => [n.id, n.type_id]));
  const linked = new Set(links.flatMap((l) => [l.from_id, l.to_id]));
  const alike = new Map<string, string[]>();
  for (const { id, name, type_id, confirmed_at, fields } of nodes) {
    const { fields: defined, stale_days } = required(typeOf, type_id);
    if (stale_days && now.getTime() - Date.parse(confirmed_at) > stale_days * DAY)
      problems.push({ kind: "stale", nodes: [id], confirmedAt: confirmed_at });
    const absent = defined.filter((f) => f.required && !Object.hasOwn(fields, f.name));
    if (absent.length)
      problems.push({ kind: "missing_field", nodes: [id], fields: absent.map((f) => f.name) });
    const extra = defined.length
      ? Object.keys(fields).filter((field) => !defined.some((f) => f.name === field))
      : [];
    if (extra.length) problems.push({ kind: "unknown_field", nodes: [id], fields: extra });
    if (!linked.has(id)) problems.push({ kind: "isolated", nodes: [id] });
    const same = `${type_id} ${plain(name)}`;
    alike.set(same, [...(alike.get(same) ?? []), id]);
  }
  for (const group of alike.values())
    if (group.length > 1) problems.push({ kind: "duplicate", nodes: group });

  const relationOf = new Map(
    relations.map((r) => [
      r.id,
      { name: r.name, from: JSON.parse(r.from_types), to: JSON.parse(r.to_types) },
    ]),
  );
  const allows = (allowed: string[], node: string) =>
    !allowed.length || allowed.includes(required(nodeTypes, node));
  for (const { from_id, relation_id, to_id } of links) {
    const { name, from, to } = required(relationOf, relation_id);
    if (!allows(from, from_id) || !allows(to, to_id))
      problems.push({ kind: "wrong_ends", nodes: [from_id, to_id], relation: name });
  }
  return problems;
}

async function readFacts(db: Db, graphId: string, now: Date): Promise<Facts> {
  const nodes = await db
    .selectFrom("graph_node")
    .select(["id", "name", "type_id", "confirmed_at"])
    .where("graph_id", "=", graphId)
    .where("deleted_at", "is", null)
    .orderBy("name")
    .orderBy("id")
    .execute();
  const fields = new Map<string, ResultFields>(nodes.map(({ id }) => [id, {}]));
  const values = await db
    .selectFrom("graph_node_field as f")
    .innerJoin("graph_node as n", "n.id", "f.node_id")
    .selectAll("f")
    .where("n.graph_id", "=", graphId)
    .where("n.deleted_at", "is", null)
    .execute();
  for (const { node_id, name, value } of values)
    required(fields, node_id)[name] = JSON.parse(value);
  return {
    types: await typesOf(db, graphId),
    relations: await relationsOf(db, graphId),
    nodes: nodes.map((node) => ({ ...node, fields: required(fields, node.id) })),
    links: await liveLinks(db)
      .select(["l.from_id", "l.relation_id", "l.to_id"])
      .where("l.graph_id", "=", graphId)
      .orderBy("l.id")
      .execute(),
    now,
  };
}

async function problems({ db, now }: QueryContext, args: QueryArgs<"graph.problems">) {
  const graph = await findGraph(db, args.graph);
  const all = problemsIn(await readFacts(db, graph.id, now));
  const order = GraphProblemKind.options;
  const shown = all
    .filter(({ kind }) => !args.kind || kind === args.kind)
    .toSorted((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))
    .slice(0, args.limit);
  const refs = await loadNodeRefs(
    db,
    shown.flatMap(({ nodes }) => nodes),
  );
  return {
    counts: order.flatMap((kind) => {
      const count = all.filter((problem) => problem.kind === kind).length;
      return count ? { kind, count } : [];
    }),
    items: shown.map(({ kind, nodes, fields, relation, confirmedAt }) => ({
      kind,
      nodes: nodes.map((id) => required(refs, id)),
      fields: fields ?? [],
      relation: relation ?? null,
      confirmedAt: confirmedAt ?? null,
    })),
  };
}

export const graphProblemReaders: Readers<"graph.problems"> = {
  "graph.problems": problems,
};
