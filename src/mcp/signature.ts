import { z } from "zod";
import { Filter } from "../contract/index.ts";

type Schema = z.core.JSONSchema.JSONSchema;

/** 筛选条件递归且很长，只写名称，另外给出一次定义。 */
const FILTER = "Filter";

/** 入参的 JSON Schema。小类型就地展开，已有 format 的不再附正则，校验仍由 zod 完成。 */
export function inputSchema(schema: z.ZodType, filter: Schema = { $ref: FILTER }): Schema {
  const { $schema: _, ...rest } = z.toJSONSchema(schema, {
    io: "input",
    reused: "inline",
    override: ({ zodSchema, jsonSchema, path }) => {
      if ((zodSchema as unknown) === Filter && path.length) {
        const { description } = jsonSchema;
        for (const key of Object.keys(jsonSchema)) delete jsonSchema[key];
        Object.assign(jsonSchema, { ...(description && { description }), ...filter });
      }
      if (jsonSchema.format) delete jsonSchema.pattern;
    },
  });
  return rest;
}

/** 写成 TypeScript 的样子，篇幅约为 JSON Schema 的三分之一。 */
function typeOf(schema: Schema, indent: string, inline: boolean): string {
  const union = schema.anyOf ?? schema.oneOf;
  if (schema.$ref) return FILTER;
  if (schema.const !== undefined) return JSON.stringify(schema.const);
  if (schema.enum) return schema.enum.map((value) => JSON.stringify(value)).join(" | ");
  if (union) return union.map((one) => typeOf(one as Schema, indent, inline)).join(" | ");
  if (schema.type === "array") {
    const items = (schema.items ?? {}) as Schema;
    const item = typeOf(items, indent, inline);
    return items.anyOf || items.oneOf || items.enum ? `(${item})[]` : `${item}[]`;
  }
  if (schema.type === "object") {
    if (!schema.properties) {
      const rest = schema.additionalProperties;
      return `Record<string, ${typeof rest === "object" ? typeOf(rest, indent, inline) : "unknown"}>`;
    }
    return fields(schema, indent, inline);
  }
  if (Array.isArray(schema.type)) return schema.type.join(" | ");
  if (!schema.type) return "unknown";
  return schema.format ? `${schema.type}(${schema.format})` : schema.type;
}

function fields(schema: Schema, indent: string, inline: boolean): string {
  const inner = `${indent}  `;
  const lines = Object.entries(schema.properties ?? {}).map(([name, value]) => {
    const property = value as Schema;
    const optional = schema.required?.includes(name) ? "" : "?";
    const fallback = property.default === undefined ? "" : ` = ${JSON.stringify(property.default)}`;
    const note = property.description;
    const field = `${name}${optional}: ${typeOf(property, inner, inline)}${fallback}`;
    if (inline) return note ? `${field} /* ${note} */` : field;
    return note ? `${inner}${field} // ${note.replaceAll("\n", " ")}` : `${inner}${field}`;
  });
  if (!lines.length) return "{}";
  return inline ? `{ ${lines.join(", ")} }` : `{\n${lines.join("\n")}\n${indent}}`;
}

/** 一个操作的入参写法。 */
export const signatureOf = (schema: z.ZodType): string =>
  typeOf(inputSchema(schema) as Schema, "", false);

/** 只有参数名的写法，如 { issue, note? }。 */
export function sketch(schema: z.ZodType): string {
  const names = (one: Schema): string => {
    if (one.items) return names(one.items as Schema) && `${names(one.items as Schema)}[]`;
    if (!one.properties) return "";
    const own = Object.entries(one.properties).map(
      ([name, value]) =>
        `${name}${one.required?.includes(name) ? "" : "?"}${names(value as Schema)}`,
    );
    return `{${own.join(",")}}`;
  };
  return names(inputSchema(schema));
}

/** 筛选条件的完整写法，每种条件一行。 */
export function filterGrammar(): string {
  const root = inputSchema(Filter) as Schema;
  const [definition = root] = Object.values(root.$defs ?? {}) as Schema[];
  const flatten = (schema: Schema): Schema[] =>
    ((schema.anyOf ?? schema.oneOf) as Schema[] | undefined)?.flatMap(flatten) ?? [schema];
  const lines = flatten(definition.anyOf ? definition : root).map(
    (one) => `  | ${typeOf(one, "", true)}`,
  );
  return `type ${FILTER} =\n${lines.join("\n")}`;
}
