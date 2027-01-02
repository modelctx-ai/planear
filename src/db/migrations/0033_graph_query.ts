import { type Kysely, sql } from "kysely";

/** 图谱查询的耗时记录，见 docs/design/graph.md。 */
const statements = [
  `create table graph_query (
    seq integer primary key,
    graph_id text not null references graph (id),
    statement text not null,
    records integer not null,
    ms integer not null,
    load_ms integer not null,
    error text,
    created_at text not null
  )`,
  `create index graph_query_graph on graph_query (graph_id, seq)`,
];

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const statement of statements) await sql.raw(statement).execute(db);
}
