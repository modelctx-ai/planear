import type { GraphDetail, GraphLink, GraphNode } from "../../../src/contract/index.ts";
import { read } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { attempt } from "../ui/overlay.tsx";
import { TypeDot } from "./define.tsx";
import { linkId } from "./links.ts";

type Ref = Pick<GraphNode, "key" | "name" | "type">;
const isNode = (value: unknown): value is Ref =>
  typeof value === "object" &&
  value !== null &&
  "key" in value &&
  "name" in value &&
  "type" in value;

/** 语句返回了数值或文字时，照它的列给出；否则列出画面上的节点和关系。 */
export function ResultTable({
  graph,
  columns,
  rows,
  nodes,
  links,
  open,
}: {
  graph: GraphDetail;
  columns: string[];
  rows: unknown[][];
  nodes: GraphNode[];
  links: GraphLink[];
  open: (id: string) => unknown;
}) {
  const show = (value: unknown) => {
    if (isNode(value))
      return (
        <button
          type="button"
          className="bare node-name"
          onClick={() =>
            void attempt(async () =>
              open((await read("graph.node", { graph: graph.id, node: value.key })).id),
            )
          }
        >
          <TypeDot type={graph.types.find(({ name }) => name === value.type)} />
          <span className="truncate">{value.name}</span>
        </button>
      );
    if (value === null || value === undefined) return null;
    return typeof value === "object" ? JSON.stringify(value) : String(value);
  };
  const table = (names: string[], lines: [key: string, cells: unknown[]][]) => (
    <table>
      <thead>
        <tr>
          {names.map((name) => (
            <th key={name}>{name}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {lines.map(([key, cells]) => (
          <tr key={key}>
            {names.map((name, at) => (
              <td key={name}>{show(cells[at])}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
  if (rows.length)
    return (
      <div className="table query-rows">
        {table(
          columns,
          rows.map((row, at) => [String(at), row]),
        )}
      </div>
    );
  const fieldsOf = (all: { fields: object }[]) => [
    ...new Set(all.flatMap(({ fields }) => Object.keys(fields))),
  ];
  const nodeFields = fieldsOf(nodes);
  const linkFields = fieldsOf(links);
  const byKey = new Map(nodes.map((node) => [node.key, node]));
  return (
    <div className="table query-rows">
      {table(
        [tr("节点", "Node"), tr("类型", "Type"), "key", ...nodeFields],
        nodes.map((node) => [
          node.id,
          [node, node.type, node.key, ...nodeFields.map((name) => node.fields[name])],
        ]),
      )}
      {links.length > 0 &&
        table(
          [tr("起点", "From"), tr("关系", "Link"), tr("终点", "To"), ...linkFields],
          links.map((link) => [
            linkId(link),
            [
              byKey.get(link.from),
              link.relation,
              byKey.get(link.to),
              ...linkFields.map((name) => link.fields[name]),
            ],
          ]),
        )}
    </div>
  );
}
