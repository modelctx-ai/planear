import { z } from "zod";
import {
  LabelRef,
  MemberRef,
  type OperationName,
  type QueryName,
  SessionRef,
  StatusRef,
  TeamRef,
} from "../contract/index.ts";
import { tr } from "../contract/locale.ts";
import { ClaimResult } from "../contract/results.ts";

/**
 * 通用入口的返回要进入模型的上下文，这里负责压缩：引用写成一个词，去掉空值，
 * 写操作只回执，长列表只给常用字段。规则见 docs/mcp-tools.md「返回」。
 */

type Values = Record<string, unknown>;

const isObject = (value: unknown): value is Values =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const signature = (keys: Iterable<string>) => [...keys].sort().join();

/** 几种引用写成可以直接当入参用的样子。 */
const WRITTEN = new Map<string, (ref: never) => string>([
  [signature(Object.keys(MemberRef.shape)), (m: MemberRef) => `@${m.handle}`],
  [
    signature(Object.keys(SessionRef.shape)),
    (s: SessionRef) => `@${s.member.handle}${s.name ? ` (${s.name})` : ""}`,
  ],
  [
    signature(Object.keys(LabelRef.shape)),
    (l: LabelRef) => (l.group ? `${l.group.name}/${l.name}` : l.name),
  ],
  [signature(Object.keys(TeamRef.shape)), (t: TeamRef) => t.key],
  [signature(Object.keys(StatusRef.shape)), (s: StatusRef) => s.name],
]);
/** 状态的阶段在 Issue 上另有 phase。单独列出状态时保留阶段。 */
const STATUS = signature(Object.keys(StatusRef.shape));
const written = (keys: string, field: string) =>
  keys === STATUS && field !== "status" ? undefined : WRITTEN.get(keys);

const isEmpty = (value: unknown) =>
  value === null ||
  value === undefined ||
  value === "" ||
  (typeof value === "object" && Object.keys(value).length === 0);

/** 有编号就不必再给 ID，编号在哪里都能当入参用。 */
const redundant = (key: string, value: Values, field: string) =>
  (key === "id" && "identifier" in value) ||
  (key === "projectId" && "projectKey" in value) ||
  (key === "issueId" && (field !== "" || "identifier" in value));

/**
 * 引用写成一个词，去掉空值。field 为值所在的字段名，在最外层为空。
 * exact 为真时表示字段是调用者选的，不再去掉多余的 ID。
 */
export function compact(value: unknown, field = "", exact = false): unknown {
  if (Array.isArray(value)) return value.map((one) => compact(one, field, exact));
  if (!isObject(value)) return value;
  const write = field && written(signature(Object.keys(value)), field);
  if (write) return write(value as never);
  // 没有 id 的最外层是列表或结果的外壳，空列表本身就是答案。
  const shell = !field && !("id" in value);
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => exact || !redundant(key, value, field))
      .map(([key, one]) => [key, compact(one, key, exact)] as const)
      .filter(([, one]) => !isEmpty(one) || (shell && Array.isArray(one))),
  );
}

/** 列表里每条默认只给这些字段，其余的用 select 取。没有写在这里的列表给出全部字段。 */
const ISSUE = [
  "identifier",
  "title",
  "status",
  "priority",
  "labels",
  "assignee",
  "dueDate",
  "blockedBy.identifier",
  "blockedBy.assignee",
  "awaitingAnswerFrom",
  "reports",
  "version",
];
const under = (prefix: string, fields: string[]) => fields.map((field) => `${prefix}.${field}`);
const PROJECT = ["key", "name", "state", "priority", "health", "progress", "completion", "lead"];
const VIEW = ["id", "name", "visibility", "owner", "projects", "problems"];
const ROWS: Partial<Record<OperationName | QueryName, string[]>> = {
  "issue.list": under("items", ISSUE),
  "view.issues": under("items", ISSUE),
  "view.snapshot": under("items", ISSUE),
  "claim.mine": ["claim.id", "claim.startedAt", ...under("issue", ISSUE)],
  "project.list": [...PROJECT, "targetDate", "team"],
  "view.list": VIEW,
  "project_view.list": ["id", "name", "visibility", "owner"],
  "event.list": under("events", ["identifier", "type", "by", "at", "payload"]),
  "issue.history": ["type", "by", "at", "payload"],
  // 节点之间用 key 相互指称，所在的图谱是查询时给出的，不逐条重复。
  "graph.nodes": under("items", ["id", "key", "name", "type", "fields"]),
  "graph.node": [
    ...["id", "key", "name", "type", "graph.name", "fields", "body", "source", "confirmedAt"],
    ...["degree", "version", "deletedAt", "mentions"],
    ...under("links", ["direction", "relation", "node.key", "node.name", "node.type", "fields"]),
  ],
  "graph.view": [
    ...under("nodes", ["key", "name", "type", "fields"]),
    ...under("links", ["from", "relation", "to", "fields"]),
    "truncated",
  ],
  "graph.query": [
    ...under("nodes", ["key", "name", "type", "fields"]),
    ...under("links", ["from", "relation", "to", "fields"]),
    ...["columns", "rows", "truncated", "warnings"],
  ],
  "graph.queries": ["query", "records", "ms", "loadMs", "error", "at"],
  "graph.problems": [
    "counts",
    ...under("items", ["kind", "nodes.key", "nodes.name", "fields", "relation", "confirmedAt"]),
  ],
  "graph.history": under("items", [
    ...["action", "node.key", "node.name", "relation", "other.key", "changes", "by", "at"],
  ]),
  "trace.calls": under("items", [
    ...["seq", "trace", "at", "ms", "chars"],
    ...under("steps", ["operation", "input", "select", "error", "skipped"]),
  ]),
};

/** 写操作的回执保留这些字段，足够确认结果并继续下一步。 */
const RECEIPT = [
  "identifier",
  "key",
  "id",
  "handle",
  "number",
  "name",
  "title",
  "state",
  "status",
  "assignee",
  "dueDate",
  "nextDue",
  "url",
  "problems",
  "reports",
  "version",
];
const NAMED = ["identifier", "key"];
function receipt(value: unknown, field: string): unknown {
  if (Array.isArray(value)) {
    return value.map((one) => (isObject(one) ? (one.identifier ?? receipt(one, field)) : one));
  }
  if (!isObject(value) || !("id" in value)) return compact(value, field);
  const kept = RECEIPT.filter(
    (key) => key in value && !(key === "id" && NAMED.some((name) => name in value)),
  );
  // 自身就是引用时也按回执给，否则新建后拿不到 ID。
  return compact(Object.fromEntries(kept.map((key) => [key, value[key]])));
}

const unwrap = (schema: z.ZodType): z.ZodType =>
  schema instanceof z.ZodOptional ||
  schema instanceof z.ZodNullable ||
  schema instanceof z.ZodDefault
    ? unwrap(schema.unwrap() as z.ZodType)
    : schema;

/** 列表取其中一条的形状。 */
const single = (schema: z.ZodType): z.ZodType => {
  const inner = unwrap(schema);
  return inner instanceof z.ZodArray ? single(inner.element as z.ZodType) : inner;
};

/** 领取的响应含人的要求和历次退回原因，少看一项就会做错，因此不能只取一部分。 */
export const readsWhole = (output: z.ZodType) => unwrap(output) === ClaimResult;

/** 列表外壳上的总数、下一页等，选字段时也带上，否则看不出还有没有剩下的。 */
const paging = (data: unknown) =>
  isObject(data) && !("id" in data)
    ? Object.keys(data).filter((key) => typeof data[key] !== "object")
    : [];

function pick(value: unknown, paths: string[]): unknown {
  if (Array.isArray(value)) return value.map((one) => pick(one, paths));
  if (!isObject(value) || paths.includes("")) return value;
  const groups = Map.groupBy(paths, (path) => path.split(".", 1)[0] as string);
  return Object.fromEntries(
    [...groups]
      .filter(([key]) => key in value)
      .map(([key, own]) => [
        key,
        pick(
          value[key],
          own.map((path) => path.slice(key.length + 1)),
        ),
      ]),
  );
}

/**
 * 校对 select，返回改正后的路径。省略了唯一的上级时补上，如 issue.list 的 title 改成
 * items.title；多写了一层时去掉，如 issue.get 的 issue.title 改成 title。写错时返回可选的字段。
 */
export function resolvePaths(
  output: z.ZodType,
  select: string[],
): { paths: string[] } | { wrong: string; fields: string[] } {
  const paths: string[] = [];
  for (const path of select) {
    if (path === "*") return { paths: [""] };
    const wrong = check(output, path);
    const parents = Object.entries(shapeOf(output) ?? {})
      .filter(([, one]) => shapeOf(one) && !check(one as z.ZodType, path))
      .map(([key]) => key);
    const inner = path.slice(path.indexOf(".") + 1);
    if (!wrong) paths.push(path);
    else if (parents.length === 1) paths.push(`${parents[0]}.${path}`);
    else if (inner !== path && !check(output, inner)) paths.push(inner);
    else return { wrong: path, fields: wrong };
  }
  return { paths };
}

const shapeOf = (schema: unknown): z.ZodRawShape | undefined => {
  const inner = single(schema as z.ZodType);
  return inner instanceof z.ZodObject ? inner.shape : undefined;
};

/** 路径有效时返回空，否则返回那一层可选的字段。 */
function check(schema: z.ZodType, path: string): string[] | undefined {
  const [key = "", ...rest] = path.split(".");
  // $名称.items.0.identifier 中的下标。
  if (/^\d+$/.test(key) && unwrap(schema) instanceof z.ZodArray) {
    return rest.length ? check(single(schema), rest.join(".")) : undefined;
  }
  const shape = shapeOf(schema);
  // 联合与任意键值的内容不逐层核对。
  if (!shape) return single(schema) instanceof z.ZodString ? [] : undefined;
  if (!Object.hasOwn(shape, key)) return Object.keys(shape);
  return rest.length ? check(shape[key] as z.ZodType, rest.join(".")) : undefined;
}

/** 路径上的值。遇到列表而没有给下标时，逐条取，得到一个列表。 */
export function valueAt(value: unknown, path: string): unknown {
  if (!path) return value;
  const [key = "", ...rest] = path.split(".");
  if (Array.isArray(value) && !/^\d+$/.test(key)) return value.map((one) => valueAt(one, path));
  return valueAt((value as Values | null | undefined)?.[key], rest.join("."));
}

/** 一次操作或查询交给模型的内容。paths 来自 resolvePaths。 */
export function brief(
  { name, output, write }: { name: OperationName | QueryName; output: z.ZodType; write: boolean },
  data: unknown,
  paths?: string[],
): unknown {
  const picked = paths ?? ROWS[name];
  if (picked) {
    return compact(pick(data, [...picked, ...paging(data)]), "", true);
  }
  if (!write || readsWhole(output) || !isObject(data)) return compact(data);
  return Object.fromEntries(
    Object.entries(data)
      .map(([key, value]) => [key, receipt(value, key)] as const)
      .filter(([, value]) => value !== null),
  );
}

/** 字段名一览，供 select 使用。引用写成一个词，因此不展开。 */
function outline(schema: z.ZodType, field: string, depth: number): string {
  const inner = unwrap(schema);
  if (inner instanceof z.ZodArray) return `${outline(inner.element as z.ZodType, field, depth)}[]`;
  if (!(inner instanceof z.ZodObject) || written(signature(Object.keys(inner.shape)), field)) {
    return "";
  }
  if (!depth) return "{…}";
  const names = Object.entries(inner.shape).map(
    ([key, one]) => `${key}${outline(one as z.ZodType, key, depth - 1).replace(/^\[\]$/, "")}`,
  );
  return `{ ${names.join(", ")} }`;
}

/** 查询返回哪些字段，默认给哪些。 */
export function outputOf(name: OperationName | QueryName, output: z.ZodType): string {
  const rows = ROWS[name];
  // 嵌套太多时少展开一层。
  const shapes = [3, 2, 1].map((depth) => outline(output, "", depth));
  const shape = `output: ${shapes.find((one) => one.length <= 800) ?? shapes.at(-1)}`;
  if (!rows) return shape;
  return `${shape}\n${tr("默认只给", "Default fields")}${tr("：", ": ")}${rows.join(", ")}`;
}
