import type { IncomingHttpHeaders } from "node:http";
import { GraphQLError } from "graphql";
import { createHandler } from "graphql-http";
import type { Caller, RecordCall, SignalService, StepRecord } from "../contract/index.ts";
import { tr } from "../contract/locale.ts";
import { createGraphqlSchema } from "./schema.ts";
import type { GraphqlActor } from "./types.ts";

type GraphqlContext = GraphqlActor & Record<PropertyKey, unknown>;
type Request = { method: string; url: string; headers: IncomingHttpHeaders; body: string };
type Session = Caller & Pick<GraphqlActor, "session">;

/** 处理一次请求，操作者由调用方认证。record 记下每次请求，供复盘。 */
export function createGraphqlHandler(service: SignalService, record?: RecordCall) {
  const handler = createHandler<unknown, GraphqlActor, GraphqlContext>({
    schema: createGraphqlSchema(service),
    context: (req) => ({ ...req.context }),
    formatError,
  });
  return async (request: Request, caller: Session) => {
    const steps: StepRecord[] = [];
    const { memberId, session } = caller;
    const at = new Date();
    const started = performance.now();
    const response = await handler({
      ...request,
      raw: null,
      context: { memberId, session, steps },
    });
    if (record) {
      const ms = performance.now() - started;
      const chars = response[0]?.length ?? 0;
      if (!steps.length) steps.push(unresolved(request.body, response[0]));
      const [only] = steps;
      if (only && steps.length === 1) only.chars = chars;
      const client = request.headers["user-agent"];
      record({ caller, client, tool: "graphql", at, ms, chars, steps });
    }
    return response;
  };
}

/** 没有执行到任何操作：语法或字段写错，或只是读取结构。 */
function unresolved(body: string, response: string | null): StepRecord {
  const { errors: [error] = [] } = JSON.parse(response || "{}") as {
    errors?: { message: string }[];
  };
  return {
    operation: "graphql",
    input: { body },
    ...(error && { error: { code: "invalid_input", message: error.message } }),
  };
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
