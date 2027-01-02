import type { GraphLink, GraphNode } from "../../../src/contract/index.ts";

/** 括号和引号也编码，写进 Markdown 链接不会断开。 */
const encoded = (text: string) =>
  encodeURIComponent(text).replaceAll(/[()'!*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);

/** 打开图谱并执行这条语句的地址。没有语句时为默认的画面。 */
export const queryPath = (graph: string, query = "") =>
  `/graph/${graph}${query ? `?q=${encoded(query)}` : ""}`;

/** 正好取出这些节点的语句，用于把当前画面变成地址。 */
export const queryFor = (nodes: GraphNode[]) =>
  `MATCH (n) WHERE n.key IN [${nodes.map(({ key }) => JSON.stringify(key)).join(", ")}] RETURN n`;

export const linkId = ({ from, relation, to }: Pick<GraphLink, "from" | "relation" | "to">) =>
  JSON.stringify([from, relation, to]);
