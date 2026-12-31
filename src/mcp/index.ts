import type { IncomingMessage, ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import { toNodeHandler } from "@modelcontextprotocol/node";
import {
  type AuthInfo,
  createMcpHandler as createSdkHandler,
  type Transport,
} from "@modelcontextprotocol/server";
import { loadSkills } from "@modelcontextprotocol/server/ext/skills/node";
import { type StdioServerHandle, serveStdio } from "@modelcontextprotocol/server/stdio";
import { DEFAULT_LOCALE } from "../contract/locale.ts";
import { createMcpServer, type McpOptions } from "./server.ts";
import type { Caller } from "./tools.ts";

export type { McpOptions } from "./server.ts";
export type { Caller } from "./tools.ts";
export { createWaits } from "./waits.ts";

/** 随服务下发的工作方法，每种语言各有一份。 */
export const loadSignalSkills = () =>
  loadSkills(fileURLToPath(new URL(`./skills/${DEFAULT_LOCALE}`, import.meta.url)), {
    strict: true,
    cacheHint: { ttlMs: 300_000, cacheScope: "public" },
  });

export type McpHandler = (
  req: IncomingMessage,
  res: ServerResponse,
  caller: Caller,
) => Promise<void>;

/** HTTP 入口。凭据由调用方校验，身份经 authInfo.extra.caller 传到每次请求。 */
export function createMcpHandler(options: McpOptions): McpHandler {
  const { onerror = console.error } = options;
  const handler = toNodeHandler(
    createSdkHandler(
      ({ authInfo }) => createMcpServer(options, authInfo?.extra?.caller as Caller),
      { onerror },
    ),
    { onerror },
  );
  return (req, res, caller) => {
    const auth: AuthInfo = {
      token: "",
      clientId: caller.memberId,
      scopes: [],
      extra: { caller },
    };
    return handler(Object.assign(req, { auth }), res);
  };
}

/** stdio 入口。整个进程只服务一个身份。 */
export function serveMcpStdio(
  options: McpOptions & { caller: Caller; transport?: Transport },
): StdioServerHandle {
  const { caller, transport, onerror = console.error } = options;
  return serveStdio(() => createMcpServer(options, caller), {
    onerror,
    ...(transport && { transport }),
  });
}
