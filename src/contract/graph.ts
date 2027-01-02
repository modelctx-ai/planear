import { z } from "zod";
import { ColorName } from "./appearance.ts";
import { type Definition, define, FieldName, page, text } from "./define.ts";
import { Changes } from "./events.ts";
import { tr } from "./locale.ts";
import { textReference } from "./text.ts";
import {
  GraphNodeRef,
  GraphRef,
  ResultFields,
  ResultValue,
  SessionRef,
  Timestamp,
} from "./types.ts";

/** 图谱，规则见 docs/design/graph.md。 */

const Name = text.max(200);
const GraphKey = text.describe(tr("图谱的 ID 或名称", "Graph ID or name"));
const NodeKey = text.describe(tr("节点的 key 或 ID", "Node key or ID"));
const TypeName = text.describe(tr("类型的名称", "Type name"));
const RelationName = text.describe(tr("关系的名称", "Relation name"));
const Source = text
  .max(500)
  .describe(tr("数据出自哪里，如文件名或网址", "Where the data comes from, such as a file or URL"));

export const GraphField = z.object({
  name: FieldName,
  description: z.string().default(""),
  required: z
    .boolean()
    .default(false)
    .describe(tr("缺少时列为待维护", "Missing values are reported by graph.problems")),
});
export type GraphField = z.output<typeof GraphField>;

export const GraphType = z.object({
  id: z.string(),
  name: z.string(),
  color: ColorName,
  description: z.string(),
  fields: z.array(GraphField),
  staleDays: z
    .number()
    .int()
    .nullable()
    .describe(
      tr(
        "多少天内须再确认一次，为空则不要求",
        "Days before a node must be confirmed again. Null when not required",
      ),
    ),
  nodes: z.number().int().describe(tr("该类型的节点数", "Nodes of this type")),
});
export type GraphType = z.infer<typeof GraphType>;

export const GraphRelation = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  from: z.array(z.string()).describe(tr("起点允许的类型，空为不限", "Types allowed as the start")),
  to: z.array(z.string()).describe(tr("终点允许的类型，空为不限", "Types allowed as the end")),
  links: z.number().int(),
});
export type GraphRelation = z.infer<typeof GraphRelation>;

export const Graph = GraphRef.extend({
  description: z.string(),
  nodes: z.number().int(),
  links: z.number().int(),
  version: z.number().int(),
  updatedAt: Timestamp.describe(tr("最近一次改动的时间", "Time of the last change")),
  archivedAt: Timestamp.nullable(),
});
export type Graph = z.infer<typeof Graph>;

export const GraphDetail = Graph.extend({
  types: z.array(GraphType),
  relations: z.array(GraphRelation),
});
export type GraphDetail = z.infer<typeof GraphDetail>;

export const GraphNode = GraphNodeRef.extend({
  fields: ResultFields,
  source: z.string().nullable(),
  confirmedAt: Timestamp.describe(
    tr("最近一次写入时间，内容没变也算", "Last time it was written, even without changes"),
  ),
  degree: z.number().int().describe(tr("关系的条数", "Number of links")),
  version: z.number().int(),
  updatedAt: Timestamp,
  deletedAt: Timestamp.nullable(),
});
export type GraphNode = z.infer<typeof GraphNode>;

export const GraphLink = z.object({
  from: z.string().describe(tr("起点的 key", "Key of the start node")),
  relation: z.string(),
  to: z.string().describe(tr("终点的 key", "Key of the end node")),
  fields: ResultFields,
  source: z.string().nullable(),
  confirmedAt: Timestamp,
});
export type GraphLink = z.infer<typeof GraphLink>;

/** 节点的一条关系，只写另一端。 */
export const GraphNeighbor = GraphLink.omit({ from: true, to: true }).extend({
  direction: z.enum(["out", "in"]),
  node: GraphNodeRef,
});
export type GraphNeighbor = z.infer<typeof GraphNeighbor>;

export const GraphNodeDetail = GraphNode.extend({
  body: z.string().describe("Markdown"),
  links: z
    .array(GraphNeighbor)
    .describe(tr("至多 200 条，更多用 graph.query", "At most 200. Use graph.query to get more")),
  mentions: z.array(z.object(textReference)).describe(tr("引用它的正文", "Texts that refer to it")),
});
export type GraphNodeDetail = z.infer<typeof GraphNodeDetail>;

export const GraphProblemKind = z
  .enum(["stale", "missing_field", "unknown_field", "wrong_ends", "duplicate", "isolated"])
  .describe(
    tr(
      "过期未确认、缺少必填属性、属性未定义、关系两端类型不符、疑似重复、没有关系",
      "Not confirmed in time, required field missing, field not defined, link between the wrong types, likely duplicates, no links",
    ),
  );
export type GraphProblemKind = z.infer<typeof GraphProblemKind>;

export const GraphProblem = z.object({
  kind: GraphProblemKind,
  nodes: z
    .array(GraphNodeRef)
    .describe(
      tr(
        "有问题的节点。疑似重复时为同一组，两端不符时依次为起点和终点",
        "The nodes concerned: the whole group for duplicates, start then end for wrong_ends",
      ),
    ),
  fields: z.array(z.string()),
  relation: z.string().nullable(),
  confirmedAt: Timestamp.nullable(),
});
export type GraphProblem = z.infer<typeof GraphProblem>;

export const GraphAction = z.enum(["created", "updated", "deleted", "restored", "merged"]);
export type GraphAction = z.infer<typeof GraphAction>;

export const GraphChange = z.object({
  seq: z.number().int(),
  action: GraphAction,
  node: GraphNodeRef,
  relation: z
    .string()
    .nullable()
    .describe(tr("改动的是关系时给出", "Given for a change to a link")),
  other: GraphNodeRef.nullable().describe(
    tr("关系的终点，或合并到的节点", "End of the link, or the node it was merged into"),
  ),
  changes: Changes,
  by: SessionRef,
  at: Timestamp,
});
export type GraphChange = z.infer<typeof GraphChange>;

const typeInput = z.object({
  name: Name,
  rename: Name.optional(),
  description: z.string().optional(),
  color: ColorName.optional(),
  fields: z
    .array(GraphField)
    .max(100)
    .optional()
    .describe(tr("整体替换。写入时不强制", "Replaces all. Not enforced when writing nodes")),
  staleDays: z.number().int().min(1).max(3650).nullable().optional(),
});
const relationInput = z.object({
  name: Name,
  rename: Name.optional(),
  description: z.string().optional(),
  from: z
    .array(TypeName)
    .optional()
    .describe(tr("起点允许的类型，空为不限", "Types allowed as the start. Empty allows any")),
  to: z.array(TypeName).optional(),
});
const definitions = {
  types: z
    .array(typeInput)
    .max(100)
    .default([])
    .describe(tr("节点类型。没有就新建，已有就修改", "Node types, created or changed by name")),
  relations: z
    .array(relationInput)
    .max(200)
    .default([])
    .describe(
      tr(
        "关系，用动词命名，如 供应、依赖。没有就新建，已有就修改",
        "Relations, named with a verb such as supplies. Created or changed by name",
      ),
    ),
};

const fields = z
  .record(FieldName, ResultValue.nullable())
  .default({})
  .describe(
    tr("只改给出的，值为 null 则删除", "Changes only the given ones. null removes a value"),
  );

const nodeInput = z.object({
  key: text
    .max(200)
    .optional()
    .describe(
      tr(
        "业务系统里的编号，按它识别同一个节点。省略时用名称",
        "Identifier in the business system, used to recognize the node. Defaults to the name",
      ),
    ),
  type: TypeName.optional().describe(tr("新建时必填", "Required for a new node")),
  name: Name.optional().describe(tr("新建时省略则用 key", "Defaults to the key for a new node")),
  body: z.string().optional().describe(tr("说明，Markdown", "Description in Markdown")),
  fields,
  source: Source.optional(),
  version: z
    .number()
    .int()
    .optional()
    .describe(
      tr("给出时，与现有版本不符就拒绝", "When given, a different current version is rejected"),
    ),
});
const linkEnds = { from: NodeKey, relation: RelationName, to: NodeKey };

const Written = z.object({
  created: z.number().int(),
  updated: z.number().int(),
  unchanged: z.number().int().describe(tr("只更新了确认时间", "Only confirmed")),
});
const nodeKeys = z.array(NodeKey).min(1).max(500);
const GraphResult = z.object({ graph: GraphDetail });

export const graphOperations = {
  "graph.create": define(
    tr(
      "新建图谱，存放业务数据的节点和关系，如客户、产品、系统。可同时定义类型和关系",
      "Create a graph for business data as nodes and links, such as customers, products or systems. Types and relations can be defined at once",
    ),
    z.object({
      name: Name,
      description: z
        .string()
        .default("")
        .describe(
          tr(
            "Markdown。写明放什么、数据从哪来、怎样维护",
            "Markdown. What it holds, where the data comes from and how to maintain it",
          ),
        ),
      ...definitions,
    }),
    GraphResult,
  ),

  "graph.update": define(
    tr("修改图谱的名称和说明", "Edit the name and description of a graph"),
    z.object({
      graph: GraphKey,
      version: z.number().int().describe(tr("读取时的版本", "The version you read")),
      name: Name.optional(),
      description: z.string().optional(),
    }),
    GraphResult,
  ),

  "graph.archive": define(
    tr("归档图谱", "Archive a graph"),
    z.object({ graph: GraphKey }),
    GraphResult,
  ),

  "graph.restore": define(
    tr("恢复已归档的图谱", "Restore an archived graph"),
    z.object({ graph: GraphKey }),
    GraphResult,
  ),

  "graph.define": define(
    tr(
      "新增或修改图谱的节点类型和关系，只改给出的项。先用 graph.get 看已有的，不要建同义的",
      "Add or change the node types and relations of a graph. Only the given parts change. Check graph.get first and avoid synonyms",
    ),
    z.object({
      graph: GraphKey,
      ...definitions,
      removeTypes: z
        .array(TypeName)
        .default([])
        .describe(tr("只能移除没有节点的", "Only types without nodes")),
      removeRelations: z
        .array(RelationName)
        .default([])
        .describe(tr("只能移除没有用到的", "Only relations not in use")),
    }),
    GraphResult,
  ),

  "graph.apply": define(
    tr(
      "写入图谱的节点和关系，没有就新建，已有就合并，可以反复执行。整批成功或整批不变。没有提到的不受影响",
      "Write nodes and links to a graph. Creates missing ones and merges into existing ones, so it is safe to repeat. All or nothing. Anything not mentioned stays",
    ),
    z.object({
      graph: GraphKey,
      nodes: z.array(nodeInput).max(500).default([]),
      links: z
        .array(z.object({ ...linkEnds, fields, source: Source.optional() }))
        .max(1000)
        .default([]),
      source: Source.optional().describe(
        tr("没有单独写明来源的都用它", "Used for everything without its own source"),
      ),
    }),
    z.object({ nodes: Written, links: Written }),
  ),

  "graph_node.merge": define(
    tr(
      "把重复的节点合并到保留的那个。关系和引用一并移过去，旧 key 以后也指向它",
      "Merge duplicate nodes into the one to keep. Links and mentions move to it, and the old keys keep pointing to it",
    ),
    z.object({ graph: GraphKey, from: z.array(NodeKey).min(1).max(50), into: NodeKey }),
    z.object({ node: GraphNode }),
  ),

  "graph_node.delete": define(
    tr("删除图谱节点，连同它的关系，可恢复", "Delete graph nodes with their links. Can be undone"),
    z.object({ graph: GraphKey, nodes: nodeKeys }),
    z.object({ deleted: z.number().int() }),
  ),

  "graph_node.restore": define(
    tr("恢复已删除的图谱节点", "Restore deleted graph nodes"),
    z.object({ graph: GraphKey, nodes: nodeKeys }),
    z.object({ restored: z.number().int() }),
  ),

  "graph_link.delete": define(
    tr("删除图谱中的关系", "Delete links from a graph"),
    z.object({ graph: GraphKey, links: z.array(z.object(linkEnds)).min(1).max(1000) }),
    z.object({ deleted: z.number().int() }),
  ),
} as const satisfies Record<string, Definition>;

export const graphQueries = {
  "graph.list": define(
    tr("图谱清单", "List graphs"),
    z.object({
      archived: z.boolean().default(false).describe(tr("只看已归档的", "Only archived ones")),
    }),
    z.array(Graph),
  ),

  "graph.get": define(
    tr(
      "图谱的说明、节点类型和关系定义，写入前先读",
      "Get the description, node types and relations of a graph. Read it before writing",
    ),
    z.object({ graph: GraphKey }),
    GraphDetail,
  ),

  "graph.nodes": define(
    tr("查找图谱节点，按名称排列", "Find graph nodes, ordered by name"),
    z.object({
      graph: GraphKey.optional().describe(tr("省略时查全部图谱", "All graphs when omitted")),
      type: TypeName.optional(),
      search: text
        .max(200)
        .optional()
        .describe(
          tr("名称、key、属性或说明包含的文字", "Text in the name, key, fields or description"),
        ),
      fields: ResultFields.optional().describe(tr("属性等于这些值", "Fields equal these values")),
      source: Source.optional(),
      confirmedBefore: text
        .optional()
        .describe(
          tr(
            "在此时间之后没有再写入过，ISO 8601。同步完用它找出业务系统里已没有的",
            "Not written since this time, ISO 8601. After a sync, finds what the source no longer has",
          ),
        ),
      deleted: z.boolean().default(false).describe(tr("只看已删除的", "Only deleted ones")),
      ...page,
    }),
    z.object({
      items: z.array(GraphNode),
      total: z.number().int(),
      nextCursor: z.string().nullable(),
    }),
  ),

  "graph.node": define(
    tr(
      "图谱节点的属性、说明、关系，以及提到它的任务和文档",
      "Get a graph node with its fields, description and links, and the issues and documents that mention it",
    ),
    z.object({
      node: NodeKey,
      graph: GraphKey.optional().describe(tr("用 key 时必填", "Required with a key")),
    }),
    GraphNodeDetail,
  ),

  "graph.query": define(
    tr(
      "用只读的 Cypher 查询图谱，如展开周围、找路径、统计。类型是标签，关系是关系类型；属性除自定义的外有 key、name、source、confirmedAt",
      "Query a graph with read-only Cypher, such as neighbours, paths or counts. Types are labels and relations are relationship types. Besides your own fields, properties are key, name, source and confirmedAt",
    ),
    z.object({
      graph: GraphKey,
      query: text
        .max(10_000)
        .describe(
          tr(
            "一条语句，如 MATCH (s {key:'S1'})-[r*1..2]-(n) RETURN s, r, n",
            "One statement, e.g. MATCH (s {key:'S1'})-[r*1..2]-(n) RETURN s, r, n",
          ),
        ),
      parameters: z
        .record(z.string(), z.unknown())
        .default({})
        .describe(tr("语句中 $名称 的值", "Values for $name in the statement")),
    }),
    z.object({
      nodes: z.array(GraphNode).describe(tr("结果里的节点", "Nodes in the result")),
      links: z
        .array(GraphLink)
        .describe(
          tr(
            "这些节点之间的全部关系",
            "All links between these nodes, returned by the query or not",
          ),
        ),
      columns: z.array(z.string()),
      rows: z
        .array(z.array(z.unknown()))
        .describe(
          tr(
            "各列的值。结果只有节点和关系时为空",
            "Values by column. Empty when the result has only nodes and links",
          ),
        ),
      truncated: z
        .boolean()
        .describe(
          tr(
            "超过 500 个节点、2,000 条关系或 1,000 行，没有给全",
            "Cut at 500 nodes, 2,000 links or 1,000 rows",
          ),
        ),
      warnings: z
        .array(z.string())
        .describe(tr("如用到不存在的类型或属性", "Such as a type or property that does not exist")),
    }),
  ),

  "graph.problems": define(
    tr(
      "检查图谱哪里需要维护：过期、缺属性、疑似重复、没有关系等",
      "Check what needs maintenance in a graph: stale nodes, missing fields, likely duplicates, nodes without links",
    ),
    z.object({
      graph: GraphKey,
      kind: GraphProblemKind.optional(),
      limit: z.number().int().min(1).max(500).default(100),
    }),
    z.object({
      counts: z.array(z.object({ kind: GraphProblemKind, count: z.number().int() })),
      items: z.array(GraphProblem),
    }),
  ),

  "graph.history": define(
    tr(
      "图谱或其中一个节点的改动，最近的在前",
      "Changes to a graph or one of its nodes, latest first",
    ),
    z.object({ graph: GraphKey, node: NodeKey.optional(), ...page }),
    z.object({ items: z.array(GraphChange), nextCursor: z.string().nullable() }),
  ),
} as const satisfies Record<string, Definition>;
