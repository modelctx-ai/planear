import { useInfiniteQuery } from "@tanstack/react-query";
import { Search, Trash2, Waypoints } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { navigate } from "wouter/use-browser-location";
import type { GraphDetail } from "../../../src/contract/index.ts";
import { read, write } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { Time } from "../ui/bits.tsx";
import { IconButton } from "../ui/controls.tsx";
import { attempt } from "../ui/overlay.tsx";
import { Empty, Failed } from "../ui/page.tsx";
import { TypeDot } from "./define.tsx";

const PAGE = 100;
/** 一类节点的属性较齐，最多列几个。 */
const COLUMNS = 5;

/** 全部节点的表格，可按类型和文字找。 */
export function NodeTable({ graph }: { graph: GraphDetail }) {
  const [type, setType] = useState("");
  const [text, setText] = useState("");
  const [deleted, setDeleted] = useState(false);
  const search = useDeferredValue(text.trim()).slice(0, 200);
  const input = {
    graph: graph.id,
    deleted,
    limit: PAGE,
    ...(type && { type }),
    ...(search && { search }),
  };
  const { data, error, hasNextPage, fetchNextPage } = useInfiniteQuery({
    queryKey: ["graph.nodes", input],
    queryFn: ({ pageParam }) =>
      read("graph.nodes", { ...input, ...(pageParam && { cursor: pageParam }) }),
    initialPageParam: "",
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const nodes = data?.pages.flatMap(({ items }) => items) ?? [];
  const columns = (graph.types.find(({ name }) => name === type)?.fields ?? []).slice(0, COLUMNS);
  return (
    <>
      <div className="node-filter">
        {graph.types.map((one) => (
          <button
            key={one.id}
            type="button"
            className="chip"
            aria-pressed={type === one.name}
            onClick={() => setType(type === one.name ? "" : one.name)}
          >
            <TypeDot type={one} />
            {one.name}
            <span className="count">{one.nodes}</span>
          </button>
        ))}
        <span className="grow" />
        <label className="search">
          <Search />
          <input
            type="search"
            aria-label={tr("查找节点", "Find nodes")}
            placeholder={tr("查找", "Find")}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        </label>
        <IconButton
          label={tr("已删除", "Deleted")}
          pressed={deleted}
          onClick={() => setDeleted(!deleted)}
        >
          <Trash2 />
        </IconButton>
      </div>
      <Failed error={error} />
      {data && !nodes.length && <Empty icon={<Waypoints />}>{tr("没有节点", "No nodes")}</Empty>}
      {nodes.length > 0 && (
        <div className="table nodes">
          <table>
            <thead>
              <tr>
                <th>{tr("名称", "Name")}</th>
                <th data-column="key">key</th>
                {columns.map(({ name }) => (
                  <th key={name} data-column="field">
                    {name}
                  </th>
                ))}
                <th data-column="degree" className="number">
                  {tr("关系", "Links")}
                </th>
                <th data-column="source">{tr("来源", "Source")}</th>
                <th className="number">{tr("确认", "Confirmed")}</th>
              </tr>
            </thead>
            <tbody>
              {nodes.map((node) => (
                <tr key={node.id}>
                  <td>
                    <button
                      type="button"
                      className="bare node-name"
                      onClick={() => navigate(`/node/${node.id}`)}
                    >
                      <TypeDot type={graph.types.find(({ name }) => name === node.type)} />
                      <span className="truncate">{node.name}</span>
                    </button>
                  </td>
                  <td data-column="key">{node.key !== node.name && node.key}</td>
                  {columns.map(({ name }) => (
                    <td key={name} data-column="field">
                      {node.fields[name] === undefined ? "" : String(node.fields[name])}
                    </td>
                  ))}
                  <td data-column="degree" className="number">
                    {node.degree}
                  </td>
                  <td data-column="source">{node.source}</td>
                  <td className="number">
                    {deleted && !graph.archivedAt ? (
                      <button
                        type="button"
                        onClick={() =>
                          void attempt(() =>
                            write("graph_node.restore", { graph: graph.id, nodes: [node.id] }),
                          )
                        }
                      >
                        {tr("恢复", "Restore")}
                      </button>
                    ) : (
                      <Time at={node.confirmedAt} />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {hasNextPage && (
        <button type="button" className="quiet more" onClick={() => void fetchNextPage()}>
          {tr("显示更多", "Show more")}
        </button>
      )}
    </>
  );
}
