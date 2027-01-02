import { createHash } from "node:crypto";
import {
  type GraphQLField,
  type GraphQLOutputType,
  getNamedType,
  isNonNullType,
  isObjectType,
} from "graphql";
import type { Plugin } from "vite";
import { operations, queries, type SignalService } from "../src/contract/index.ts";
import { createGraphqlSchema } from "../src/graphql/schema.ts";

const ID = "virtual:documents";

/** 选取返回类型的全部字段。契约中的递归类型都是标量，因此深度有限。 */
function selection(type: GraphQLOutputType): string {
  const named = getNamedType(type);
  if (!isObjectType(named)) return "";
  const fields = Object.values(named.getFields()).map((f) => `${f.name}${selection(f.type)}`);
  return `{${fields.join(" ")}}`;
}

/** 由服务端 schema 生成每个操作的查询语句，接口变化时构建随之更新。 */
export function createDocuments(): Record<string, string> {
  const schema = createGraphqlSchema({} as SignalService);
  const documents: Record<string, string> = {};
  const add = (kind: "query" | "mutation", name: string, field: GraphQLField<unknown, unknown>) => {
    const declared = field.args.map((a) => `$${a.name}:${a.type}`).join(",");
    const passed = field.args.map((a) => `${a.name}:$${a.name}`).join(",");
    const wrap = (text: string) => (text ? `(${text})` : "");
    documents[name] =
      `${kind}${wrap(declared)}{result:${field.name}${wrap(passed)}${selection(field.type)}}`;
  };
  const camel = (name: string) => name.replace(/[._]([a-z])/g, (_, l: string) => l.toUpperCase());
  for (const [kind, definitions, root] of [
    ["query", queries, schema.getQueryType()],
    ["mutation", operations, schema.getMutationType()],
  ] as const) {
    for (const name of Object.keys(definitions)) {
      const field = root?.getFields()[camel(name)];
      if (!field || !isNonNullType(field.type)) throw new Error(`GraphQL 中没有 ${name}`);
      add(kind, name, field);
    }
  }
  return documents;
}

export const documents = (): Plugin => ({
  name: "signal-documents",
  resolveId: (id) => (id === ID ? `\0${ID}` : undefined),
  load: (id) => {
    if (id !== `\0${ID}`) return;
    const text = JSON.stringify(createDocuments());
    const version = createHash("sha256").update(text).digest("hex").slice(0, 12);
    return `export default ${text};\nexport const version = "${version}";`;
  },
});
