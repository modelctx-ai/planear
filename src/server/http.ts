import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import {
  type Caller,
  MAX_FILE_BYTES,
  type RecordCall,
  SignalError,
  type SignalService,
  type StepRecord,
} from "../contract/index.ts";
import { localeOf, tr, withLocale } from "../contract/locale.ts";
import { rememberAddresses, UPLOAD_PATH } from "../core/index.ts";
import type { Db } from "../db/open.ts";
import { createGraphqlHandler } from "../graphql/handler.ts";
import { createAccountRoutes } from "./account.ts";
import { authenticate, type CredentialSource } from "./auth.ts";
import { compress } from "./compress.ts";
import { sendFile } from "./files.ts";
import { importGraph } from "./graph-import.ts";
import { GUIDE_PATH, isGuide, sendGuide } from "./guide.ts";
import { readBody, readBytes, sendError, sendJson } from "./messages.ts";
import { challenge, createOAuthRoutes } from "./oauth.ts";
import { originOf } from "./origin.ts";
import { sendWeb } from "./static.ts";

/** 认证后的处理函数。请求体尚未读取。 */
type RouteHandler = (req: IncomingMessage, res: ServerResponse, caller: Caller) => Promise<void>;

interface ServerOptions {
  db: Db;
  service: SignalService;
  /** 挂在 /mcp，接收全部 HTTP 方法。 */
  mcp?: RouteHandler;
  /** 记下 Agent 的每次调用，供复盘。没有时不记。 */
  record?: RecordCall;
  /** 网页构建结果所在目录。 */
  web?: string;
}

export function createHttpServer({ db, service, mcp, record, web }: ServerOptions): Server {
  const routes = new Map<string, { accepts: CredentialSource[]; handle: RouteHandler }>([
    ["/graphql", { accepts: ["bearer", "cookie"], handle: graphqlRoute(service, record) }],
  ]);
  if (mcp) routes.set("/mcp", { accepts: ["bearer"], handle: mcp });

  const files: { accepts: CredentialSource[]; handle: RouteHandler } = {
    accepts: ["bearer", "cookie"],
    handle: filesRoute(service, record),
  };

  const accounts = createAccountRoutes(db);
  const oauth = createOAuthRoutes(db, service);
  const remember = rememberAddresses(db);

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const path = (req.url ?? "/").split("?", 1)[0] as string;
    if (path === "/health") return sendJson(res, 200, { status: "ok" });
    if (accounts.has(path)) return accounts.handle(path, req, res);
    if (oauth.has(path)) return oauth.handle(path, req, res);
    if (isGuide(path)) return sendGuide(path, req, res);
    if (path.startsWith(UPLOAD_PATH)) return importGraph({ db, service, record }, req, res);
    const route = path === "/files" || path.startsWith("/files/") ? files : routes.get(path);
    if (!route) {
      if (web && req.method === "GET" && (await sendWeb(web, path, req, res))) return;
      return sendError(res, 404, "not_found", tr("没有这个地址", "Not found"));
    }
    const caller = await authenticate(
      db,
      req.headers,
      route.accepts,
      route === files && req.method === "GET",
    );
    // 答复、验收和管理成员只认人，模型因此不能拿着人的令牌接入。
    const impersonating = path === "/mcp" && caller?.kind === "human";
    if (!caller || impersonating) {
      const origin = originOf(req.headers);
      const signIn = origin !== null && path === "/mcp";
      res.setHeader("www-authenticate", signIn ? challenge(origin) : "Bearer");
      const guide = `${origin ?? ""}${GUIDE_PATH}`;
      return sendError(
        res,
        401,
        "unauthenticated",
        impersonating
          ? tr(
              `这是人的令牌，MCP 只接受 Agent 的令牌。接入方法见 ${guide}`,
              `This token belongs to a human. MCP only accepts an agent's token. To connect, see ${guide}`,
            )
          : tr(
              `令牌缺失、错误或已撤销。接入方法见 ${guide}`,
              `The token is missing, wrong or revoked. To connect, see ${guide}`,
            ),
      );
    }
    const origin = originOf(req.headers) ?? undefined;
    if (origin) await remember(origin);
    await route.handle(req, res, { ...caller, origin });
  }

  return createServer((req, res) => {
    withLocale(localeOf(req.headers["accept-language"]), () => handle(req, res)).catch((error) => {
      console.error(error);
      if (res.headersSent) res.destroy();
      else sendError(res, 500, "internal_error", tr("服务内部错误", "Internal server error"));
    });
  });
}

const sessionRequired = (res: ServerResponse) =>
  sendError(
    res,
    400,
    "invalid_input",
    tr(
      "Agent 须用请求头 Signal-Session 声明会话标识",
      "An agent must declare its session in the Signal-Session header",
    ),
  );

function graphqlRoute(service: SignalService, record?: RecordCall): RouteHandler {
  const handler = createGraphqlHandler(service, record);
  return async (req, res, caller) => {
    const { session } = caller;
    if (!session) {
      return sessionRequired(res);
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
    const [text, init] = await handler(
      { method: req.method ?? "GET", url: req.url ?? "/", headers: req.headers, body },
      { ...caller, session },
    );
    const sent = await compress(req.headers, text ?? "");
    res
      .writeHead(init.status, init.statusText, { ...init.headers, ...sent.headers })
      .end(sent.body);
  };
}

/** POST /files?name= 上传，请求体即文件内容；GET /files/<ID> 读取。 */
function filesRoute(service: SignalService, record?: RecordCall): RouteHandler {
  return async (req, res, caller) => {
    const { memberId, session } = caller;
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
        return sessionRequired(res);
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
      const at = new Date();
      const input = {
        name: searchParams.get("name") ?? "",
        type: type || "application/octet-stream",
        data: body.toString("base64"),
      };
      const step: StepRecord = { operation: "file.create", input };
      try {
        const { data } = await service.execute({ memberId, session }, "file.create", input);
        step.chars = JSON.stringify(data).length;
        sendJson(res, 200, data);
      } catch (error) {
        if (error instanceof SignalError) step.error = { code: error.code, message: error.message };
        throw error;
      } finally {
        const ms = Date.now() - at.getTime();
        const client = req.headers["user-agent"];
        const sent = { ...step, ms };
        record?.({ caller, client, tool: "files", at, ms, chars: step.chars ?? 0, steps: [sent] });
      }
    } catch (error) {
      if (!(error instanceof SignalError)) throw error;
      const status = error.code === "not_found" ? 404 : 400;
      sendError(res, status, error.code, error.message);
    }
  };
}
