import { GraphQLError } from "graphql";
import { createHandler } from "graphql-http";
import type { Actor, SignalService } from "../contract/index.ts";
import { tr } from "../contract/locale.ts";
import { createGraphqlSchema } from "./schema.ts";

type GraphqlContext = Actor & Record<PropertyKey, unknown>;

/** 与 HTTP 框架无关的处理函数，操作者由调用方放入 context。 */
export function createGraphqlHandler(service: SignalService) {
  return createHandler<unknown, Actor, GraphqlContext>({
    schema: createGraphqlSchema(service),
    context: (req) => ({ ...req.context }),
    formatError,
  });
}

/** 解析函数抛出的错误都已带错误码。其余带路径的是返回值不符合契约，不带路径的是请求写错。 */
function formatError(error: Readonly<GraphQLError | Error>): GraphQLError | Error {
  if (!(error instanceof GraphQLError)) {
    return new GraphQLError(error.message, { extensions: { code: "invalid_input", facts: {} } });
  }
  if (error.extensions.code) return error;
  const { nodes, source, positions, path } = error;
  if (path) console.error(error);
  return new GraphQLError(path ? tr("服务内部错误", "Internal server error") : error.message, {
    nodes,
    source,
    positions,
    path,
    extensions: { code: path ? "internal_error" : "invalid_input", facts: {} },
  });
}
