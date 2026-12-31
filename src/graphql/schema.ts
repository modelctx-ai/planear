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
  type StepRecord,
  type WriteOptions,
} from "../contract/index.ts";
import { tr } from "../contract/locale.ts";
import { type GraphqlActor, TypeBuilder } from "./types.ts";

type Field = GraphQLFieldConfig<unknown, GraphqlActor>;
type InputArgs = { input?: Record<string, unknown> };

/** 每个操作生成一个 mutation，每个查询生成一个 query，不含业务规则。 */
export function createGraphqlSchema(service: SignalService): GraphQLSchema {
  const types = new TypeBuilder();
  const unread = {
    type: new GraphQLNonNull(GraphQLInt),
    description: tr("收件箱未读数", "Unread inbox count"),
  };
  const position = {
    type: new GraphQLNonNull(GraphQLInt),
    description: tr("响应所反映的事件位置", "The event position this response reflects"),
  };

  const queryFields: Record<string, Field> = {};
  for (const [name, definition] of Object.entries(queries)) {
    const typeName = pascal(name);
    queryFields[camel(name)] = {
      description: definition.summary,
      args: inputArgument(types, typeName, definition.input),
      type: new GraphQLNonNull(
        new GraphQLObjectType<unknown, GraphqlActor>({
          name: `${typeName}Payload`,
          fields: {
            data: types.outputField(definition.output, `${typeName}Data`),
            position,
            unread,
          },
        }),
      ),
      resolve: (_source, args: InputArgs, actor) =>
        call(actor, name, args.input, () =>
          service.query(actorOf(actor), name as QueryName, (args.input ?? {}) as never),
        ),
    };
  }

  const mutationFields: Record<string, Field> = {};
  for (const [name, definition] of Object.entries(operations)) {
    const typeName = pascal(name);
    mutationFields[camel(name)] = {
      description: definition.summary,
      args: {
        ...inputArgument(types, typeName, definition.input),
        idempotencyKey: {
          type: GraphQLString,
          description: tr(
            "用同一键重试得到原来的结果",
            "Retrying with the same key returns the original result",
          ),
        },
        readUpTo: {
          type: GraphQLInt,
          description: tr(
            "确认已读到的位置，取自响应的 position",
            "The position read so far, taken from position in a response",
          ),
        },
      },
      type: new GraphQLNonNull(
        new GraphQLObjectType<unknown, GraphqlActor>({
          name: `${typeName}Payload`,
          fields: {
            data: types.outputField(definition.output, `${typeName}Data`),
            commitId: {
              type: GraphQLString,
              description: tr("没有产生变化时为空", "Null when nothing changed"),
            },
            position,
            notices: {
              ...types.outputField(Notices.nullable(), "Notices"),
              description: tr(
                "仅当操作者持有该 Issue 的有效领取时给出",
                "Present only when the actor holds an active claim on the issue",
              ),
            },
            unread,
          },
        }),
      ),
      resolve: (_source, args: InputArgs & WriteOptions, actor) =>
        call(actor, name, args.input, () =>
          service.execute(actorOf(actor), name as OperationName, (args.input ?? {}) as never, {
            idempotencyKey: args.idempotencyKey ?? undefined,
            readUpTo: args.readUpTo ?? undefined,
          }),
        ),
    };
  }

  return new GraphQLSchema({
    query: new GraphQLObjectType<unknown, GraphqlActor>({ name: "Query", fields: queryFields }),
    mutation: new GraphQLObjectType<unknown, GraphqlActor>({
      name: "Mutation",
      fields: mutationFields,
    }),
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
async function call<T extends { data: unknown }>(
  { steps }: GraphqlActor,
  operation: string,
  input: Record<string, unknown> | undefined,
  run: () => Promise<T>,
): Promise<T> {
  const step: StepRecord = { operation, input };
  steps.push(step);
  const started = performance.now();
  try {
    const result = await run();
    step.result = result.data;
    return result;
  } catch (error) {
    if (error instanceof SignalError) {
      step.error = { code: error.code, message: error.message };
      throw new GraphQLError(error.message, {
        extensions: { code: error.code, facts: error.facts },
      });
    }
    console.error(error);
    step.error = { code: "internal_error", message: String(error) };
    throw new GraphQLError(tr("服务内部错误", "Internal server error"), {
      extensions: { code: "internal_error", facts: {} },
    });
  } finally {
    step.ms = performance.now() - started;
  }
}

const pascal = (name: string) =>
  name.replace(/(?:^|[._])([a-z])/g, (_, letter: string) => letter.toUpperCase());
const camel = (name: string) => name.replace(/[._]([a-z])/g, (_, l: string) => l.toUpperCase());
