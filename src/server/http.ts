import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { PlanearService } from "../contract/index.ts";
import type { Db } from "../db/open.ts";
import { createGraphqlHandler } from "../graphql/handler.ts";
import { authenticate, type Caller } from "./auth.ts";

const MAX_BODY = 1024 * 1024;

/** 认证后的处理函数。请求体尚未读取。 */
export type RouteHandler = (
  req: IncomingMessage,
  res: ServerResponse,
  caller: Caller,
) => Promise<void>;

export interface ServerOptions {
  db: Db;
  service: PlanearService;
  /** 挂在 /mcp，接收全部 HTTP 方法。 */
  mcp?: RouteHandler;
}

export function createHttpServer({ db, service, mcp }: ServerOptions): Server {
  const routes = new Map<string, RouteHandler>([["/graphql", graphqlRoute(service)]]);
  if (mcp) routes.set("/mcp", mcp);

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const path = (req.url ?? "/").split("?", 1)[0] as string;
    if (path === "/health") return sendJson(res, 200, { status: "ok" });
    const route = routes.get(path);
    if (!route) return sendError(res, 404, "not_found", "没有这个地址");
    const caller = await authenticate(db, req.headers);
    if (!caller) {
      res.setHeader("www-authenticate", "Bearer");
      return sendError(res, 401, "unauthenticated", "令牌缺失、错误或已撤销");
    }
    await route(req, res, caller);
  }

  return createServer((req, res) => {
    handle(req, res).catch((error) => {
      console.error(error);
      if (res.headersSent) res.destroy();
      else sendError(res, 500, "internal_error", "服务内部错误");
    });
  });
}

function graphqlRoute(service: PlanearService): RouteHandler {
  const handler = createGraphqlHandler(service);
  return async (req, res, { memberId, session }) => {
    if (!session) {
      return sendError(res, 400, "invalid_input", "Agent 须用请求头 Planear-Session 声明会话标识");
    }
    const body = await readBody(req);
    if (body === null) {
      res.setHeader("connection", "close");
      return sendError(res, 413, "invalid_input", "请求体超过 1 MB");
    }
    const [text, init] = await handler({
      method: req.method ?? "GET",
      url: req.url ?? "/",
      headers: req.headers,
      body,
      raw: req,
      context: { memberId, session },
    });
    res.writeHead(init.status, init.statusText, init.headers).end(text);
  };
}

/** 超过上限时返回空。 */
async function readBody(req: IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > MAX_BODY) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

const sendError = (res: ServerResponse, status: number, code: string, message: string) =>
  sendJson(res, status, { errors: [{ message, extensions: { code, facts: {} } }] });
