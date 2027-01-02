import { keepPreviousData } from "@tanstack/react-query";
import { ArrowDown, SquareTerminal } from "lucide-react";
import { useState } from "react";
import { Link } from "wouter";
import type { GraphDetail } from "../../../src/contract/index.ts";
import { read, useQuery } from "../lib/api.ts";
import { duration, number, tr } from "../lib/i18n.ts";
import { Time } from "../ui/bits.tsx";
import { Empty, Loading } from "../ui/page.tsx";
import { queryPath } from "./links.ts";

/** 最近的查询各用了多久，点开再执行一次。 */
export function GraphQueries({ graph }: { graph: GraphDetail }) {
  const [order, setOrder] = useState<"latest" | "slowest">("latest");
  const input = { graph: graph.id, order, limit: 200 };
  const { data, error } = useQuery({
    queryKey: ["graph.queries", input],
    queryFn: () => read("graph.queries", input),
    placeholderData: keepPreviousData,
  });
  if (!data) return <Loading error={error} />;
  if (!data.length)
    return <Empty icon={<SquareTerminal />}>{tr("还没有查询", "No queries yet")}</Empty>;
  const sortable = (by: typeof order, name: string) => (
    <th className="number" aria-sort={order === by ? "descending" : "none"}>
      <button type="button" className="bare" onClick={() => setOrder(by)}>
        {order === by && <ArrowDown />}
        {name}
      </button>
    </th>
  );
  return (
    <div className="table queries">
      <table>
        <thead>
          <tr>
            <th>{tr("语句", "Query")}</th>
            <th className="number wide">{tr("记录", "Records")}</th>
            <th className="number wide">{tr("载入", "Loading")}</th>
            {sortable("slowest", tr("耗时", "Took"))}
            {sortable("latest", tr("时间", "When"))}
          </tr>
        </thead>
        <tbody>
          {data.map(({ seq, query, records, ms, loadMs, error, at }) => (
            <tr key={seq}>
              <td>
                <Link href={queryPath(graph.id, query)} title={query}>
                  {query}
                </Link>
                {error && <span className="query-error">{error}</span>}
              </td>
              <td className="number wide">{error ? null : number(records)}</td>
              <td className="number wide">{loadMs > 0 && duration(loadMs)}</td>
              <td className="number">{duration(ms)}</td>
              <td className="number">
                <Time at={at} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
