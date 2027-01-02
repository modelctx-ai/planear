import {
  type Changes,
  type EventPayloads,
  type GraphAction,
  type ResultFields,
  SignalError,
} from "../../../contract/index.ts";
import { tr } from "../../../contract/locale.ts";
import { findGraph } from "../../read/graph.ts";
import type { Row, Tx } from "../../tx.ts";

/** 能写入的图谱。写入前加一次修订号，查询据此知道要重新载入。 */
export async function openGraph(tx: Tx, ref: string): Promise<Row<"graph">> {
  const graph = await findGraph(tx.db, ref);
  if (graph.archived_at) {
    throw new SignalError(
      "not_allowed",
      tr("图谱已归档，请先恢复", "The graph is archived. Restore it first"),
    );
  }
  const revision = graph.revision + 1;
  await tx.db.updateTable("graph").set({ revision }).where("id", "=", graph.id).execute();
  return { ...graph, revision };
}

export interface GraphEntry {
  node_id: string;
  other_id: string | null;
  relation: string | null;
}

/** 一次写入的改动，最后一并记入历史，并写一条带数目的事件。 */
export class GraphLog {
  readonly #tx: Tx;
  readonly #graph: Row<"graph">;
  readonly #rows: (GraphEntry & { action: GraphAction; changes: string })[] = [];

  constructor(tx: Tx, graph: Row<"graph">) {
    this.#tx = tx;
    this.#graph = graph;
  }

  node(action: GraphAction, id: string, changes: Changes = {}, other: string | null = null) {
    this.#rows.push({
      node_id: id,
      other_id: other,
      relation: null,
      action,
      changes: JSON.stringify(changes),
    });
  }

  link(action: GraphAction, from: string, relation: string, to: string, changes: Changes = {}) {
    this.#rows.push({
      node_id: from,
      other_id: to,
      relation,
      action,
      changes: JSON.stringify(changes),
    });
  }

  of(action: GraphAction) {
    return this.#rows.filter((row) => row.action === action);
  }

  async save(action: EventPayloads["graph.updated"]["action"]) {
    if (!this.#rows.length) return;
    const row = { graph_id: this.#graph.id, session_id: this.#tx.session.id };
    for (let at = 0; at < this.#rows.length; at += 500) {
      await this.#tx.db
        .insertInto("graph_change")
        .values(
          this.#rows
            .slice(at, at + 500)
            .map((change) => ({ ...row, ...change, created_at: this.#tx.at })),
        )
        .execute();
    }
    const links = this.#rows.filter((r) => r.relation !== null).length;
    await touch(this.#tx, this.#graph, action, this.#rows.length - links, links);
  }
}

/** 更新图谱的改动时间并写事件。 */
export async function touch(
  tx: Tx,
  graph: Pick<Row<"graph">, "id" | "name">,
  action: EventPayloads["graph.updated"]["action"],
  nodes = 0,
  links = 0,
) {
  await tx.db.updateTable("graph").set({ updated_at: tx.at }).where("id", "=", graph.id).execute();
  await tx.emit(
    "graph.updated",
    { projectId: null },
    { graphId: graph.id, name: graph.name, action, nodes, links },
  );
}

/** 摊平成一层，便于比较前后。 */
export const flat = (fields: ResultFields) =>
  Object.fromEntries(Object.entries(fields).map(([name, value]) => [`fields.${name}`, value]));

/** 两份内容的差异，含只在一边出现的。 */
export function changesBetween(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): Changes {
  const changes: Changes = {};
  for (const name of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const pair: [unknown, unknown] = [before[name] ?? null, after[name] ?? null];
    if (pair[0] !== pair[1]) changes[name] = pair;
  }
  return changes;
}

type GivenFields = Record<string, ResultFields[string] | null>;
/** 给出的属性并入已有的，null 为删除。 */
export function mergeFields(current: GivenFields, given: GivenFields): ResultFields {
  const merged = Object.entries({ ...current, ...given });
  return Object.fromEntries(merged.filter(([, value]) => value !== null)) as ResultFields;
}
