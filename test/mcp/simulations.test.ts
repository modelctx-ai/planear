import assert from "node:assert/strict";
import { Client, InMemoryTransport, type JsonSchemaValidator } from "@modelcontextprotocol/client";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/client/validators/ajv";
import { type Actor, Issue, PlanearError, type PlanearService } from "../../src/contract/index.ts";
import { createMcpServer } from "../../src/mcp/server.ts";
import { toolName } from "../../src/mcp/tools.ts";
import { World } from "../core/world.ts";

/** 编译全部 outputSchema 约需半秒，各连接共用结果。 */
class SharedValidator extends AjvJsonSchemaValidator {
  static readonly compiled = new Map<string, unknown>();

  override getValidator<T>(schema: Parameters<AjvJsonSchemaValidator["getValidator"]>[0]) {
    const key = JSON.stringify(schema);
    const validator = SharedValidator.compiled.get(key) ?? super.getValidator<T>(schema);
    SharedValidator.compiled.set(key, validator);
    return validator as JsonSchemaValidator<T>;
  }
}

/** 每个会话一个 MCP 连接。客户端会按 outputSchema 校验每次返回。 */
function throughMcp(service: PlanearService): PlanearService {
  const jsonSchemaValidator = new SharedValidator();
  const clients = new Map<string, Promise<Client>>();

  async function connect(actor: Actor) {
    const [near, far] = InMemoryTransport.createLinkedPair();
    await createMcpServer({ service }, actor).connect(far);
    const client = new Client({ name: "test", version: "1" }, { jsonSchemaValidator });
    await client.connect(near);
    await client.listTools();
    return client;
  }

  async function call(actor: Actor, name: string, args: Record<string, unknown>) {
    const id = `${actor.memberId}/${actor.session.key}`;
    const connecting = clients.get(id) ?? connect(actor);
    clients.set(id, connecting);
    const result = await (await connecting).callTool({ name: toolName(name), arguments: args });
    const [content] = result.content;
    assert.equal(content?.type, "text");
    const body = JSON.parse(content.text);
    if (result.isError) throw new PlanearError(body.code, body.message, body.facts);
    assert.deepEqual(result.structuredContent, body);
    return body;
  }

  return {
    execute: (actor, name, input, options) => call(actor, name, { ...options, ...input }),
    query: (actor, name, input) =>
      call(actor, name, {
        ...input,
        ...(name === "issue.list" && { fields: Object.keys(Issue.shape) }),
      }),
  };
}

// 同一组推演场景和规则测试改经 MCP 再跑一遍，对应 docs/requirements.md 的 R13。
World.transport = throughMcp;
await import("../core/simulations.test.ts");
await import("../core/rules.test.ts");
