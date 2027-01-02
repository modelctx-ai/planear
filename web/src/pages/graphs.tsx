import { Archive, Ellipsis, Plus, Waypoints } from "lucide-react";
import { useState } from "react";
import { Link, useSearch } from "wouter";
import type { GraphDetail } from "../../../src/contract/index.ts";
import { createGraph, openGraphMenu } from "../graph/define.tsx";
import { Explorer } from "../graph/explorer.tsx";
import { GraphHistory } from "../graph/history.tsx";
import { Maintenance } from "../graph/maintenance.tsx";
import { NodeTable } from "../graph/nodes.tsx";
import { GraphQueries } from "../graph/queries.tsx";
import { keepSchema, Schema, schemaOpen } from "../graph/schema.tsx";
import { Structure } from "../graph/structure.tsx";
import { useRead } from "../lib/api.ts";
import { plural, tr } from "../lib/i18n.ts";
import { useVisited } from "../lib/recent.ts";
import { Time } from "../ui/bits.tsx";
import { IconButton } from "../ui/controls.tsx";
import { Crumbs, Empty, Loading, PageHeader, Tabs } from "../ui/page.tsx";

/** 全部图谱。规则见 docs/design/graph.md，页面见 docs/ui/graph.md。 */
export function Graphs() {
  const [archived, setArchived] = useState(false);
  const { data: graphs, error } = useRead("graph.list", { archived });
  return (
    <>
      <PageHeader
        title={<h1>{tr("图谱", "Graphs")}</h1>}
        actions={
          <button type="button" className="quiet" onClick={createGraph}>
            <Plus /> {tr("新建图谱", "New graph")}
          </button>
        }
        tools={
          <IconButton
            label={tr("已归档", "Archived")}
            pressed={archived}
            onClick={() => setArchived(!archived)}
          >
            <Archive />
          </IconButton>
        }
      />
      <Loading error={error} done={graphs !== undefined} />
      {graphs?.length === 0 && (
        <Empty
          icon={<Waypoints />}
          {...(!archived && {
            action: { name: tr("新建图谱", "New graph"), hint: "N G", run: createGraph },
          })}
        >
          {tr("没有图谱", "No graphs")}
        </Empty>
      )}
      {graphs?.map((graph) => (
        <Link key={graph.id} href={`/graph/${graph.id}`} className="row">
          <Waypoints className="muted" />
          <span className="row-title truncate">{graph.name}</span>
          <span className="grow" />
          <span className="muted">{tr(`${graph.nodes} 个节点`, plural(graph.nodes, "node"))}</span>
          <span className="updated">
            <Time at={graph.updatedAt} />
          </span>
        </Link>
      ))}
    </>
  );
}

function Header({
  graph,
  node,
  address = graph.id,
}: {
  graph: GraphDetail;
  node?: string;
  address?: string;
}) {
  const { data } = useRead("graph.problems", { graph: graph.id, limit: 1 });
  const problems = data?.counts.reduce((sum, { count }) => sum + count, 0);
  // 按名称打开时，页签沿用地址里的写法。
  const base = `/graph/${encodeURIComponent(address)}`;
  return (
    <PageHeader
      title={
        <>
          <Crumbs>
            <Link href="/graphs">{tr("图谱", "Graphs")}</Link>
            {node ? (
              <>
                <Link href={base}>{graph.name}</Link>
                <h1 className="truncate">{node}</h1>
              </>
            ) : (
              <h1 className="truncate">{graph.name}</h1>
            )}
          </Crumbs>
          {graph.archivedAt && <span className="muted">{tr("已归档", "Archived")}</span>}
        </>
      }
      actions={
        <IconButton
          label={tr("更多操作", "More actions")}
          onClick={(event) => openGraphMenu(graph, event.currentTarget)}
        >
          <Ellipsis />
        </IconButton>
      }
      {...(!node && {
        tabs: (
          <Tabs
            label={tr("图谱", "Graph")}
            items={[
              { href: base, name: tr("浏览", "Browse"), exact: true },
              { href: `${base}/nodes`, name: tr("节点", "Nodes"), count: graph.nodes },
              {
                href: `${base}/maintenance`,
                name: tr("待维护", "Maintenance"),
                count: problems || undefined,
              },
              { href: `${base}/structure`, name: tr("结构", "Structure") },
              { href: `${base}/history`, name: tr("改动", "History") },
              { href: `${base}/queries`, name: tr("查询", "Queries") },
            ]}
          />
        ),
      })}
    />
  );
}

/** 地址里可以写图谱的 ID 或名称，q 为 Cypher 语句。 */
export function GraphPage({ id, tab }: { id: string; tab?: string | undefined }) {
  const { data: graph, error } = useRead("graph.get", { graph: id });
  const query = new URLSearchParams(useSearch()).get("q") ?? "";
  useVisited(
    graph && { kind: "graph", id: graph.id, name: graph.name, href: `/graph/${graph.id}` },
  );
  if (!graph) return <Loading error={error} page />;
  return (
    <>
      <Header graph={graph} address={id} />
      {tab === "nodes" ? (
        <NodeTable graph={graph} />
      ) : tab === "maintenance" ? (
        <Maintenance graph={graph} />
      ) : tab === "structure" ? (
        <Structure graph={graph} />
      ) : tab === "history" ? (
        <GraphHistory graph={graph} />
      ) : tab === "queries" ? (
        <GraphQueries graph={graph} />
      ) : (
        <Browse graph={graph} query={query} />
      )}
    </>
  );
}

function Browse({ graph, query }: { graph: GraphDetail; query: string }) {
  const [open, setOpen] = useState(schemaOpen);
  const change = (next: boolean) => {
    setOpen(next);
    keepSchema(next);
  };
  return (
    <div className="graph-browse">
      {open && graph.nodes > 0 && (
        <>
          <Schema graph={graph} query={query} close={() => change(false)} />
          <button
            type="button"
            className="schema-scrim"
            aria-label={tr("收起", "Close")}
            onClick={() => change(false)}
          />
        </>
      )}
      <Explorer key={query} graph={graph} query={query} toggleSchema={() => change(!open)} />
    </div>
  );
}

/** 一个节点与它直接相连的。合并掉的节点打开保留的那个。 */
export function NodePage({ id }: { id: string }) {
  const { data: node, error } = useRead("graph.node", { node: id });
  const { data: graph } = useRead("graph.get", { graph: node?.graph.id ?? "" }, Boolean(node));
  useVisited(
    node && { kind: "graph_node", id: node.id, name: node.name, href: `/node/${node.id}` },
  );
  if (!node || !graph) return <Loading error={error} page />;
  return (
    <>
      <Header graph={graph} node={node.name} />
      <Explorer key={node.id} graph={graph} focus={node.id} />
    </>
  );
}
