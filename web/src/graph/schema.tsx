import type { ReactNode } from "react";
import { navigate } from "wouter/use-browser-location";
import type { GraphDetail } from "../../../src/contract/index.ts";
import { number, tr } from "../lib/i18n.ts";
import { isNarrow } from "../ui/screen.ts";
import { TypeDot } from "./define.tsx";
import { linksOf, nodesOf, nodesWith, queryPath } from "./links.ts";

const STORED = "graph-schema";
/** 窄屏时盖在画面上，默认收起，不记着。 */
export const schemaOpen = () => !isNarrow() && localStorage.getItem(STORED) !== "off";
export function keepSchema(open: boolean) {
  if (!isNarrow()) localStorage.setItem(STORED, open ? "on" : "off");
}

/** 图谱里有哪些类型、关系和属性，点一下看其中一小片。 */
export function Schema({
  graph,
  query,
  close,
}: {
  graph: GraphDetail;
  query: string;
  close: () => void;
}) {
  const item = (statement: string, children: ReactNode) => (
    <button
      key={statement}
      type="button"
      className="chip"
      aria-pressed={statement === query}
      onClick={() => {
        navigate(queryPath(graph.id, statement));
        if (isNarrow()) close();
      }}
    >
      {children}
    </button>
  );
  const types = graph.types.filter(({ nodes }) => nodes > 0);
  const relations = graph.relations.filter(({ links }) => links > 0);
  const fields = [...new Set(types.flatMap((type) => type.fields.map(({ name }) => name)))];
  return (
    <aside className="schema" aria-label={tr("图谱内容", "Graph contents")}>
      <section>
        <h3>{tr("节点", "Nodes")}</h3>
        {item(
          nodesOf(),
          <>
            {tr("全部", "All")} <span className="count">{number(graph.nodes)}</span>
          </>,
        )}
        {types.map((type) =>
          item(
            nodesOf(type.name),
            <>
              <TypeDot type={type} />
              <span className="truncate">{type.name}</span>
              <span className="count">{number(type.nodes)}</span>
            </>,
          ),
        )}
      </section>
      {relations.length > 0 && (
        <section>
          <h3>{tr("关系", "Links")}</h3>
          {item(
            linksOf(),
            <>
              {tr("全部", "All")} <span className="count">{number(graph.links)}</span>
            </>,
          )}
          {relations.map(({ name, links }) =>
            item(
              linksOf(name),
              <>
                <span className="truncate">{name}</span>
                <span className="count">{number(links)}</span>
              </>,
            ),
          )}
        </section>
      )}
      {fields.length > 0 && (
        <section>
          <h3>{tr("属性", "Fields")}</h3>
          {fields.map((name) => item(nodesWith(name), <span className="truncate">{name}</span>))}
        </section>
      )}
    </aside>
  );
}
