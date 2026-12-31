import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { MAX_FILE_BYTES, SignalError, type SignalService } from "../contract/index.ts";
import { localeOf, tr, withLocale } from "../contract/locale.ts";
import type { Db } from "../db/open.ts";
import { createGraphqlHandler } from "../graphql/handler.ts";
import {
  authenticate,
  type Caller,
  type CredentialSource,
  LOGOUT_COOKIES,
  login,
  sameOrigin,
} from "./auth.ts";
import { sendFile } from "./files.ts";
import { sendWeb } from "./static.ts";

const MAX_BODY = 1024 * 1024;

/** 认证后的处理函数。请求体尚未读取。 */
export type RouteHandler = (
  req: IncomingMessage,
  res: ServerResponse,
  caller: Caller,
) => Promise<void>;

export interface ServerOptions {
  db: Db;
  service: SignalService;
  /** 挂在 /mcp，接收全部 HTTP 方法。 */
  mcp?: RouteHandler;
  /** 网页构建结果所在目录。 */
  web?: string;
}

export function createHttpServer({ db, service, mcp, web }: ServerOptions): Server {
  const routes = new Map<string, { accepts: CredentialSource[]; handle: RouteHandler }>([
    ["/graphql", { accepts: ["bearer", "cookie"], handle: graphqlRoute(service) }],
  ]);
  if (mcp) routes.set("/mcp", { accepts: ["bearer"], handle: mcp });

  const files: { accepts: CredentialSource[]; handle: RouteHandler } = {
    accepts: ["bearer", "cookie"],
    handle: filesRoute(service),
  };

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const path = (req.url ?? "/").split("?", 1)[0] as string;
    if (path === "/health") return sendJson(res, 200, { status: "ok" });
    if (path === "/session") return session(db, req, res);
    const route = path === "/files" || path.startsWith("/files/") ? files : routes.get(path);
    if (!route) {
      if (web && req.method === "GET" && (await sendWeb(web, path, res))) return;
      return sendError(res, 404, "not_found", tr("没有这个地址", "Not found"));
    }
    const caller = await authenticate(
      db,
      req.headers,
      route.accepts,
      route === files && req.method === "GET",
    );
    if (!caller) {
      res.setHeader("www-authenticate", "Bearer");
      return sendError(
        res,
        401,
        "unauthenticated",
        tr("令牌缺失、错误或已撤销", "The token is missing, wrong or revoked"),
      );
    }
    await route.handle(req, res, caller);
  }

  return createServer((req, res) => {
    withLocale(localeOf(req.headers["accept-language"]), () => handle(req, res)).catch((error) => {
      console.error(error);
      if (res.headersSent) res.destroy();
      else sendError(res, 500, "internal_error", tr("服务内部错误", "Internal server error"));
    });
  });
}

/** POST 以人的令牌换 Cookie，DELETE 退出。 */
async function session(db: Db, req: IncomingMessage, res: ServerResponse) {
  if (!sameOrigin(req.headers))
    return sendError(res, 403, "not_allowed", tr("拒绝跨站请求", "Cross-site request refused"));
  if (req.method === "DELETE") {
    return res.writeHead(204, { "set-cookie": LOGOUT_COOKIES }).end();
  }
  if (req.method !== "POST")
    return sendError(
      res,
      405,
      "invalid_input",
      tr("只接受 POST 和 DELETE", "Only POST and DELETE are accepted"),
    );
  const token = (await readBody(req))?.trim() ?? "";
  // 由前置的 HTTPS 代理说明外层协议。
  const cookie = await login(db, token, req.headers["x-forwarded-proto"] === "https");
  if (!cookie)
    return sendError(
      res,
      401,
      "unauthenticated",
      tr("令牌无效，或不属于人", "The token is invalid or does not belong to a human"),
    );
  res.writeHead(204, { "set-cookie": cookie }).end();
}

function graphqlRoute(service: SignalService): RouteHandler {
  const handler = createGraphqlHandler(service);
  return async (req, res, { memberId, session }) => {
    if (!session) {
      return sendError(
        res,
        400,
        "invalid_input",
        tr(
          tr(
            "Agent 须用请求头 Signal-Session 声明会话标识",
            "Agents must state their session with the Signal-Session header",
          ),
          "An agent must declare its session in the Signal-Session header",
        ),
      );
    }
    const body = await readBody(req);
    if (body === null) {
      res.setHeader("connection", "close");
      return sendError(
        res,
        413,
        "invalid_input",
        tr("请求体超过 1 MB", "The request body exceeds 1 MB"),
      );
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

/** POST /files?name= 上传，请求体即文件内容；GET /files/<ID> 读取。 */
function filesRoute(service: SignalService): RouteHandler {
  return async (req, res, { memberId, session }) => {
    const { pathname, searchParams } = new URL(req.url ?? "/", "http://localhost");
    const id = pathname.slice("/files/".length);
    try {
      if (req.method === "GET" && id) {
        // 读取不涉及领取，不必声明会话。
        return await sendFile(service, { memberId, session: session ?? { key: "file" } }, id, res);
      }
      if (req.method !== "POST" || id) {
        return sendError(
          res,
          405,
          "invalid_input",
          tr(
            "上传用 POST /files，读取用 GET /files/<ID>",
            "Use POST /files to upload and GET /files/<ID> to read",
          ),
        );
      }
      if (!session) {
        return sendError(
          res,
          400,
          "invalid_input",
          tr(
            "Agent 须用请求头 Signal-Session 声明会话标识",
            "Agents must state their session with the Signal-Session header",
          ),
        );
      }
      const body = await readBytes(req, MAX_FILE_BYTES);
      if (body === null) {
        res.setHeader("connection", "close");
        return sendError(
          res,
          413,
          "invalid_input",
          tr("文件超过 20 MB", "The file is larger than 20 MB"),
        );
      }
      const type = req.headers["content-type"]?.split(";", 1)[0]?.trim();
      const { data } = await service.execute({ memberId, session }, "file.create", {
        name: searchParams.get("name") ?? "",
        type: type || "application/octet-stream",
        data: body.toString("base64"),
      });
      sendJson(res, 200, data);
    } catch (error) {
      if (!(error instanceof SignalError)) throw error;
      const status = error.code === "not_found" ? 404 : 400;
      sendError(res, status, error.code, error.message);
    }
  };
}

const readBody = async (req: IncomingMessage) =>
  (await readBytes(req, MAX_BODY))?.toString("utf8") ?? null;

/** 超过上限时返回空。 */
async function readBytes(req: IncomingMessage, limit: number): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

const sendError = (res: ServerResponse, status: number, code: string, message: string) =>
  sendJson(res, status, { errors: [{ message, extensions: { code, facts: {} } }] });
