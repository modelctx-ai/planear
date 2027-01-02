import { type Kysely, sql } from "kysely";

const statements = [
  // 图谱，见 docs/design/graph.md。
  `create table graph (
    id text primary key,
    name text not null unique,
    description text not null,
    version integer not null,
    revision integer not null,
    session_id text not null references session (id),
    created_at text not null,
    updated_at text not null,
    archived_at text
  )`,
  `create table graph_type (
    id text primary key,
    graph_id text not null references graph (id),
    name text not null,
    color text not null,
    description text not null,
    fields text not null,
    stale_days integer,
    position integer not null,
    unique (graph_id, name)
  )`,
  `create table graph_relation (
    id text primary key,
    graph_id text not null references graph (id),
    name text not null,
    description text not null,
    from_types text not null,
    to_types text not null,
    position integer not null,
    unique (graph_id, name)
  )`,
  `create table graph_node (
    id text primary key,
    graph_id text not null references graph (id),
    key text not null,
    type_id text not null references graph_type (id),
    name text not null,
    body text not null,
    source text,
    confirmed_at text not null,
    version integer not null,
    created_at text not null,
    updated_at text not null,
    deleted_at text,
    merged_into text references graph_node (id),
    unique (graph_id, key),
    check (merged_into is null or deleted_at is not null)
  )`,
  `create index graph_node_name on graph_node (graph_id, name)`,
  `create index graph_node_type on graph_node (type_id)`,
  `create table graph_node_field (
    node_id text not null references graph_node (id),
    name text not null,
    value text not null,
    primary key (node_id, name)
  )`,
  `create table graph_link (
    id text primary key,
    graph_id text not null references graph (id),
    from_id text not null references graph_node (id),
    relation_id text not null references graph_relation (id),
    to_id text not null references graph_node (id),
    fields text not null,
    source text,
    confirmed_at text not null,
    unique (from_id, relation_id, to_id)
  )`,
  `create index graph_link_to on graph_link (to_id)`,
  `create index graph_link_graph on graph_link (graph_id)`,
  `create index graph_link_relation on graph_link (relation_id)`,
  `create table graph_change (
    seq integer primary key,
    graph_id text not null references graph (id),
    node_id text not null references graph_node (id),
    other_id text references graph_node (id),
    relation text,
    action text not null,
    changes text not null,
    session_id text not null references session (id),
    created_at text not null
  )`,
  `create index graph_change_graph on graph_change (graph_id, seq)`,
  `create index graph_change_node on graph_change (node_id, seq)`,
  `create index graph_change_other on graph_change (other_id, seq)`,

  // 正文引用的节点。
  `create table node_reference (
    source_kind text not null,
    source_id text not null,
    node_id text not null references graph_node (id),
    primary key (source_kind, source_id, node_id)
  )`,
  `create index node_reference_node on node_reference (node_id)`,
];

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const statement of statements) await sql.raw(statement).execute(db);
}
