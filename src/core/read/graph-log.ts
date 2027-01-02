import type { Insertable } from "kysely";
import type { GraphQueryRecord } from "../../contract/index.ts";
import type { Db } from "../../db/open.ts";
import type { Database } from "../../db/schema.ts";
import { safeMessage, safeText } from "../redact.ts";
import type { Readers } from "./context.ts";
import { findGraph } from "./graph.ts";

/** 每个图谱留下最近这么多次。 */
const KEPT = 1000;

/** 记下一次查询。只为看清快慢，不记是谁查的。 */
export async function saveQuery(db: Db, row: Insertable<Database["graph_query"]>): Promise<void> {
  await db
    .insertInto("graph_query")
    .values({
      ...row,
      statement: safeText(row.statement),
      error: row.error ? safeMessage(row.error) : null,
    })
    .execute();
  await db
    .deleteFrom("graph_query")
    .where("graph_id", "=", row.graph_id)
    .where("seq", "<=", (eb) =>
      eb
        .selectFrom("graph_query")
        .select("seq")
        .where("graph_id", "=", row.graph_id)
        .orderBy("seq", "desc")
        .limit(1)
        .offset(KEPT),
    )
    .execute();
}

export const graphLogReaders: Readers<"graph.queries"> = {
  "graph.queries": async ({ db }, { graph: ref, order, limit }) => {
    const graph = await findGraph(db, ref);
    const rows = await db
      .selectFrom("graph_query")
      .selectAll()
      .where("graph_id", "=", graph.id)
      .$if(order === "slowest", (query) => query.orderBy("ms", "desc"))
      .orderBy("seq", "desc")
      .limit(limit)
      .execute();
    return rows.map(
      ({ seq, statement, records, ms, load_ms, error, created_at }): GraphQueryRecord => ({
        ...{ seq, query: statement, records, ms, loadMs: load_ms, error, at: created_at },
      }),
    );
  },
};
