import {
  GraphQLError,
  type GraphQLFieldConfig,
  type GraphQLFieldConfigArgumentMap,
  GraphQLInt,
  GraphQLNonNull,
  GraphQLObjectType,
  GraphQLSchema,
  GraphQLString,
} from "graphql";
import type { ZodType } from "zod";
import {
  type Actor,
  Notices,
  type OperationName,
  operations,
  type QueryName,
  queries,
  SignalError,
  type SignalService,
  type WriteOptions,
} from "../contract/index.ts";
import { TypeBuilder } from "./types.ts";

type Field = GraphQLFieldConfig<unknown, Actor>;
type InputArgs = { input?: Record<string, unknown> };

/** 每个操作生成一个 mutation，每个查询生成一个 query，不含业务规则。 */
export function createGraphqlSchema(service: SignalService): GraphQLSchema {
  const types = new TypeBuilder();
  const unread = { type: new GraphQLNonNull(GraphQLInt), description: "收件箱未读数" };
  const position = { type: new GraphQLNonNull(GraphQLInt), description: "响应所反映的事件位置" };

  const queryFields: Record<string, Field> = {};
  for (const [name, definition] of Object.entries(queries)) {
    const typeName = pascal(name);
    queryFields[camel(name)] = {
      description: definition.summary,
      args: inputArgument(types, typeName, definition.input),
      type: new GraphQLNonNull(
        new GraphQLObjectType<unknown, Actor>({
          name: `${typeName}Payload`,
          fields: {
            data: types.outputField(definition.output, `${typeName}Data`),
            position,
            unread,
          },
        }),
      ),
      resolve: (_source, args: InputArgs, actor) =>
        call(() => service.query(actorOf(actor), name as QueryName, (args.input ?? {}) as never)),
    };
  }

  const mutationFields: Record<string, Field> = {};
  for (const [name, definition] of Object.entries(operations)) {
    const typeName = pascal(name);
    mutationFields[camel(name)] = {
      description: definition.summary,
      args: {
        ...inputArgument(types, typeName, definition.input),
        idempotencyKey: { type: GraphQLString, description: "用同一键重试得到原来的结果" },
        readUpTo: { type: GraphQLInt, description: "确认已读到的位置，取自响应的 position" },
      },
      type: new GraphQLNonNull(
        new GraphQLObjectType<unknown, Actor>({
          name: `${typeName}Payload`,
          fields: {
            data: types.outputField(definition.output, `${typeName}Data`),
            commitId: { type: GraphQLString, description: "没有产生变化时为空" },
            position,
            notices: {
              ...types.outputField(Notices.nullable(), "Notices"),
              description: "仅当操作者持有该 Issue 的有效领取时给出",
            },
            unread,
          },
        }),
      ),
      resolve: (_source, args: InputArgs & WriteOptions, actor) =>
        call(() =>
          service.execute(actorOf(actor), name as OperationName, (args.input ?? {}) as never, {
            idempotencyKey: args.idempotencyKey ?? undefined,
            readUpTo: args.readUpTo ?? undefined,
          }),
        ),
    };
  }

  return new GraphQLSchema({
    query: new GraphQLObjectType<unknown, Actor>({ name: "Query", fields: queryFields }),
    mutation: new GraphQLObjectType<unknown, Actor>({ name: "Mutation", fields: mutationFields }),
  });
}

function inputArgument(
  types: TypeBuilder,
  typeName: string,
  schema: ZodType,
): GraphQLFieldConfigArgumentMap {
  const input = types.inputObject(schema, `${typeName}Input`);
  return input ? { input: { type: input } } : {};
}

const actorOf = ({ memberId, session }: Actor): Actor => ({ memberId, session });

/** 业务拒绝原样返回，其他异常只记日志。 */
async function call<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof SignalError) {
      throw new GraphQLError(error.message, {
        extensions: { code: error.code, facts: error.facts },
      });
    }
    console.error(error);
    throw new GraphQLError("服务内部错误", { extensions: { code: "internal_error", facts: {} } });
  }
}

const pascal = (name: string) =>
  name.replace(/(?:^|[._])([a-z])/g, (_, letter: string) => letter.toUpperCase());
const camel = (name: string) => name.replace(/[._]([a-z])/g, (_, l: string) => l.toUpperCase());
