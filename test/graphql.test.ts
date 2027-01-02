import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { type GraphQLOutputType, type GraphQLSchema, getNamedType, isObjectType } from "graphql";
import { type Actor, SignalError, type SignalService } from "../src/contract/index.ts";
import { issueCredential } from "../src/core/credentials.ts";
import type { Db } from "../src/db/open.ts";
import { createGraphqlSchema } from "../src/graphql/schema.ts";
import { createHttpServer } from "../src/server/http.ts";
import { World } from "./core/world.ts";

/** 经真实 HTTP、令牌认证和 GraphQL 调用，并取回全部字段。 */
function overGraphql(service: SignalService, db: Db): SignalService {
  const server = createHttpServer({ db, service });
  server.on("connection", (socket) => socket.unref());
  const listening = new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const schema = createGraphqlSchema(service);
  const tokens = new Map<string, Promise<{ token: string }>>();

  async function send(
    kind: "query" | "mutation",
    { memberId, session }: Actor,
    name: string,
    args: Record<string, unknown>,
  ) {
    await listening;
    server.unref();
    // 推演逐步核对事件，因此不经会留下记录的操作签发。
    const credential =
      tokens.get(memberId) ?? issueCredential(db, memberId, "测试", new Date().toISOString());
    tokens.set(memberId, credential);
    const { token } = await credential;
    const headers: Record<string, string> = {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
      "signal-session": session.key,
    };
    if (session.name) headers["signal-session-name"] = session.name;
    const field = name.replace(/[._](\w)/g, (_, letter: string) => letter.toUpperCase());
    const { port } = server.address() as AddressInfo;
    const response = await fetch(`http://127.0.0.1:${port}/graphql`, {
      method: "POST",
      headers,
      body: JSON.stringify({ query: documentFor(schema, kind, field), variables: args }),
    });
    const { data, errors } = (await response.json()) as {
      data?: Record<string, never>;
      errors?: { message: string; extensions: { code: never; facts: Record<string, unknown> } }[];
    };
    const error = errors?.[0];
    if (error)
      throw new SignalError(error.extensions.code, error.message, error.extensions.facts as never);
    return data?.[field] as never;
  }

  return {
    execute: (actor, name, input, options) => send("mutation", actor, name, { input, ...options }),
    query: (actor, name, input) => send("query", actor, name, { input }),
  };
}

function documentFor(schema: GraphQLSchema, kind: "query" | "mutation", name: string): string {
  const root = kind === "query" ? schema.getQueryType() : schema.getMutationType();
  const field = root?.getFields()[name];
  assert.ok(field, `GraphQL 缺少字段 ${name}`);
  const { args, type } = field;
  const declared = args.map((arg) => `$${arg.name}: ${arg.type}`).join(", ");
  const passed = args.map((arg) => `${arg.name}: $${arg.name}`).join(", ");
  const call = args.length > 0 ? `${name}(${passed})` : name;
  return `${kind} ${declared && `(${declared})`} { ${call} ${selection(type)} }`;
}

function selection(type: GraphQLOutputType): string {
  const named = getNamedType(type);
  if (!isObjectType(named)) return "";
  const fields = Object.values(named.getFields());
  return `{ ${fields.map((field) => `${field.name} ${selection(field.type)}`).join(" ")} }`;
}

// 同一组推演场景和规则测试改经 GraphQL 再跑一遍，对应 docs/requirements.md 的 R13。
World.transport = overGraphql;
await import("./core/simulations.test.ts");
await import("./core/rules.test.ts");
