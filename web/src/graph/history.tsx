import { History } from "lucide-react";
import { Link } from "wouter";
import type { GraphChange, GraphDetail, GraphNodeRef } from "../../../src/contract/index.ts";
import { read, useInfiniteQuery } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { Avatar, sessionName, Time } from "../ui/bits.tsx";
import { Empty, Failed } from "../ui/page.tsx";

const VERBS: Record<GraphChange["action"], string> = {
  created: tr("新建了", "created"),
  updated: tr("修改了", "changed"),
  deleted: tr("删除了", "deleted"),
  restored: tr("恢复了", "restored"),
  merged: tr("合并了", "merged"),
};
const NAMES: Record<string, string> = {
  name: tr("名称", "name"),
  type: tr("类型", "type"),
  body: tr("说明", "description"),
  source: tr("来源", "source"),
};
const short = (value: unknown) => {
  if (value === null || value === "") return tr("空", "empty");
  const text = String(value);
  return text.length > 40 ? `${text.slice(0, 40)}…` : text;
};

const NodeLink = ({ node }: { node: GraphNodeRef }) => (
  <Link href={`/node/${node.id}`}>{node.name}</Link>
);

/** 每处改动：谁、什么时候、改了哪个节点或关系，改动前后的值。 */
export function GraphHistory({ graph }: { graph: GraphDetail }) {
  const { data, error, hasNextPage, fetchNextPage } = useInfiniteQuery({
    queryKey: ["graph.history", graph.id],
    queryFn: ({ pageParam }) =>
      read("graph.history", { graph: graph.id, ...(pageParam && { cursor: pageParam }) }),
    initialPageParam: "",
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const changes = data?.pages.flatMap(({ items }) => items);
  return (
    <>
      <Failed error={error} />
      {changes?.length === 0 && (
        <Empty icon={<History />}>{tr("还没有改动", "No changes yet")}</Empty>
      )}
      <ol className="activity page">
        {changes?.map(({ seq, by, at, action, node, relation, other, changes }) => (
          <li key={seq} className="event">
            <Avatar member={by.member} />
            <span>
              <Link href={`/member/${by.member.handle}`}>{sessionName(by)}</Link> {VERBS[action]}{" "}
              <NodeLink node={node} />
              {relation && ` ${relation}`}
              {other && (
                <>
                  {relation ? " " : tr("，并入", " into ")}
                  <NodeLink node={other} />
                </>
              )}
              {action === "updated" &&
                Object.entries(changes).map(([name, [before, after]]) => (
                  <span key={name} className="field-change">
                    {NAMES[name] ?? name.replace(/^fields\./, "")}
                    {name !== "body" && (
                      <>
                        {" "}
                        <del>{short(before)}</del> <ins>{short(after)}</ins>
                      </>
                    )}
                  </span>
                ))}
            </span>
            <span className="when">
              <Time at={at} />
            </span>
          </li>
        ))}
      </ol>
      {hasNextPage && (
        <button type="button" className="quiet more" onClick={() => void fetchNextPage()}>
          {tr("显示更多", "Show more")}
        </button>
      )}
    </>
  );
}
