import {
  GraphQLBoolean,
  GraphQLEnumType,
  type GraphQLFieldConfig,
  GraphQLFloat,
  type GraphQLInputFieldConfig,
  GraphQLInputObjectType,
  type GraphQLInputType,
  GraphQLInt,
  GraphQLList,
  GraphQLNonNull,
  type GraphQLNullableInputType,
  type GraphQLNullableOutputType,
  GraphQLObjectType,
  GraphQLScalarType,
  GraphQLString,
} from "graphql";
import { z } from "zod";
import type { Actor } from "../contract/index.ts";
import * as contract from "../contract/index.ts";

/** describe 会复制 schema，但共用同一个 def，因此以 def 识别契约导出的类型。 */
const exportedNames = new Map<unknown, string>(
  Object.entries(contract).flatMap(([name, value]) =>
    value instanceof z.ZodType ? [[value.def, name] as const] : [],
  ),
);

interface Unwrapped {
  schema: z.ZodType;
  nullable: boolean;
  optional: boolean;
  defaultValue: unknown;
  description: string | undefined;
}

/** 去掉可空、可选、默认值几层包装。 */
function unwrap(outer: z.ZodType): Unwrapped {
  let schema = outer;
  let nullable = false;
  let optional = false;
  let defaultValue: unknown;
  let description = schema.description;
  while (
    schema instanceof z.ZodNullable ||
    schema instanceof z.ZodOptional ||
    schema instanceof z.ZodDefault
  ) {
    if (schema instanceof z.ZodNullable) nullable = true;
    else if (schema instanceof z.ZodOptional) optional = true;
    else defaultValue = schema.def.defaultValue;
    schema = schema.unwrap() as z.ZodType;
    description ??= schema.description;
  }
  return { schema, nullable, optional, defaultValue, description };
}

/**
 * 把契约中的 zod 类型转成 GraphQL 类型。契约导出的类型沿用原名，内联的按所在位置命名。
 * GraphQL 无法表达的联合与键值表成为标量，由业务层校验。遇到不认识的类型时启动失败。
 */
export class TypeBuilder {
  readonly #outputs = new Map<string, GraphQLObjectType<unknown, Actor>>();
  readonly #inputs = new Map<string, GraphQLInputObjectType>();
  readonly #enums = new Map<string, GraphQLEnumType>();
  readonly #scalars = new Map<string, GraphQLScalarType>();

  outputField(outer: z.ZodType, path: string): GraphQLFieldConfig<unknown, Actor> {
    const { schema, nullable, optional, description } = unwrap(outer);
    const type = this.#output(schema, path);
    return { type: nullable || optional ? type : new GraphQLNonNull(type), description };
  }

  /** 没有字段时返回空；全部字段可省略时，整个入参也可省略。 */
  inputObject(schema: z.ZodType, path: string): GraphQLInputType | null {
    if (!(schema instanceof z.ZodObject)) throw new Error(`${path} 的入参必须是对象`);
    const fields = Object.values(schema.shape as z.ZodRawShape) as z.ZodType[];
    if (fields.length === 0) return null;
    const type = this.#input(schema, path);
    return fields.every((field) => field._zod.optin === "optional")
      ? type
      : new GraphQLNonNull(type);
  }

  #output(schema: z.ZodType, path: string): GraphQLNullableOutputType {
    if (schema instanceof z.ZodArray) {
      return new GraphQLList(this.outputField(schema.element as z.ZodType, path).type);
    }
    if (!(schema instanceof z.ZodObject)) return this.#leaf(schema, path);
    const name = exportedNames.get(schema.def) ?? path;
    return remember(
      this.#outputs,
      name,
      () =>
        new GraphQLObjectType({
          name,
          fields: () => mapShape(schema, name, (field, at) => this.outputField(field, at)),
        }),
    );
  }

  #input(schema: z.ZodType, path: string): GraphQLNullableInputType {
    if (schema instanceof z.ZodArray) {
      return new GraphQLList(this.#inputField(schema.element as z.ZodType, path).type);
    }
    if (!(schema instanceof z.ZodObject)) return this.#leaf(schema, path);
    const exported = exportedNames.get(schema.def);
    const name = exported ? exported.replace(/(Input)?$/, "Input") : path;
    return remember(
      this.#inputs,
      name,
      () =>
        new GraphQLInputObjectType({
          name,
          fields: () => mapShape(schema, name, (field, at) => this.#inputField(field, at)),
        }),
    );
  }

  /** 可省略但不可为空的字段在 GraphQL 中只能标为可空，显式传入 null 时由业务层拒绝。 */
  #inputField(outer: z.ZodType, path: string): GraphQLInputFieldConfig {
    const { schema, nullable, optional, defaultValue, description } = unwrap(outer);
    const type = this.#input(schema, path);
    return {
      type: nullable || optional ? type : new GraphQLNonNull(type),
      description,
      ...(defaultValue === undefined ? {} : { default: { value: defaultValue } }),
    };
  }

  #leaf(schema: z.ZodType, path: string): GraphQLEnumType | GraphQLScalarType {
    if (schema instanceof z.ZodString || schema instanceof z.ZodStringFormat) return GraphQLString;
    if (schema instanceof z.ZodBoolean) return GraphQLBoolean;
    if (schema instanceof z.ZodNumber) return schema.isInt ? GraphQLInt : GraphQLFloat;
    if (schema instanceof z.ZodEnum) {
      // 取值相同的枚举共用一个类型，入参与返回因此一致。
      const values = schema.options.map(String);
      const name = exportedNames.get(schema.def) ?? path;
      return remember(
        this.#enums,
        values.join(),
        () =>
          new GraphQLEnumType({
            name,
            values: Object.fromEntries(values.map((value) => [value, { value }])),
          }),
      );
    }
    if (
      schema instanceof z.ZodUnion ||
      schema instanceof z.ZodLazy ||
      schema instanceof z.ZodRecord ||
      schema instanceof z.ZodUnknown
    ) {
      const name = exportedNames.get(schema.def) ?? "JSON";
      return remember(
        this.#scalars,
        name,
        () => new GraphQLScalarType({ name, description: schema.description ?? "JSON 值" }),
      );
    }
    throw new Error(`${path} 的类型 ${schema.def.type} 无法转成 GraphQL`);
  }
}

function mapShape<T>(
  schema: z.ZodObject,
  name: string,
  convert: (field: z.ZodType, path: string) => T,
): Record<string, T> {
  return Object.fromEntries(
    Object.entries(schema.shape).map(([key, field]) => [
      key,
      convert(field as z.ZodType, name + key.charAt(0).toUpperCase() + key.slice(1)),
    ]),
  );
}

function remember<T>(cache: Map<string, T>, key: string, create: () => T): T {
  const existing = cache.get(key);
  if (existing) return existing;
  const created = create();
  cache.set(key, created);
  return created;
}
