import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from "node:http";
import { PasswordLogin, SignalError } from "../contract/index.ts";
import { tr } from "../contract/locale.ts";
import {
  changePassword,
  findReset,
  type Login,
  logIn,
  logOut,
  parse,
  previewInvite,
  register,
  resetPassword,
  verifyToken,
} from "../core/index.ts";
import type { Db } from "../db/open.ts";
import { authenticate, cookieToken, LOGOUT_COOKIES, loginCookie, sameOrigin } from "./auth.ts";
import { readBody, sendError, sendJson } from "./messages.ts";
import { createThrottle } from "./throttle.ts";

const ADDRESS_FAILURES = 30;
const ACCOUNT_FAILURES = 100;

const STATUS: Partial<Record<string, number>> = { not_found: 404, not_allowed: 403 };

/** 经 Cloudflare 隧道访问时，连接来自本机的隧道程序，来源在请求头里。 */
const addressOf = (req: IncomingMessage) =>
  String(req.headers["cf-connecting-ip"] ?? req.socket.remoteAddress);

/** 「Chrome · macOS」这样的名称，供本人在账号页辨认各处登录。 */
function deviceOf({ "user-agent": agent = "" }: IncomingHttpHeaders): string {
  const find = (names: Record<string, RegExp>) =>
    Object.keys(names).find((name) => names[name]?.test(agent));
  // 多数浏览器都自称 Chrome 或 Safari，先认特有的。
  const browser = find({
    Edge: /Edg/,
    Firefox: /Firefox|FxiOS/,
    Chrome: /Chrome|CriOS/,
    Safari: /Safari/,
  });
  const system = find({
    iOS: /iPhone|iPad/,
    Android: /Android/,
    macOS: /Mac OS X/,
    Windows: /Windows/,
    Linux: /Linux/,
  });
  return [browser, system].filter(Boolean).join(" · ");
}

/** 注册、登录与密码的 HTTP 入口。都要求同源，说明见 docs/design/accounts.md。 */
export function createAccountRoutes(db: Db) {
  const attempt = createThrottle();

  const signedIn = (req: IncomingMessage, res: ServerResponse, { token, expiresAt }: Login) =>
    res.writeHead(204, { "set-cookie": loginCookie(req.headers, token, expiresAt) }).end();

  const tooMany = (res: ServerResponse) =>
    sendError(
      res,
      429,
      "not_allowed",
      tr("失败次数过多，请 15 分钟后再试", "Too many failed attempts. Try again in 15 minutes"),
    );

  async function logInWithPassword(req: IncomingMessage, res: ServerResponse, body: unknown) {
    const input = parse<PasswordLogin>(PasswordLogin, body);
    const succeeded = attempt({
      [`address ${addressOf(req)}`]: ADDRESS_FAILURES,
      [`account ${input.handle}`]: ACCOUNT_FAILURES,
    });
    if (!succeeded) return tooMany(res);
    const login = await logIn(db, input, deviceOf(req.headers));
    if (!login)
      return sendError(
        res,
        401,
        "unauthenticated",
        tr("登录名或密码不正确", "Wrong username or password"),
      );
    succeeded();
    signedIn(req, res, login);
  }

  async function logInWithToken(req: IncomingMessage, res: ServerResponse, token: string) {
    const member = await verifyToken(db, token);
    // 密码登录产生的凭据只存在于 Cookie 中，不能当令牌用。
    if (member?.kind !== "human" || member.login)
      return sendError(
        res,
        401,
        "unauthenticated",
        tr("令牌无效，或不属于人", "The token is invalid or does not belong to a human"),
      );
    res.writeHead(204, { "set-cookie": loginCookie(req.headers, token) }).end();
  }

  async function updatePassword(req: IncomingMessage, res: ServerResponse, body: unknown) {
    const caller = await authenticate(db, req.headers, ["cookie"]);
    if (!caller)
      return sendError(res, 401, "unauthenticated", tr("请重新登录", "Please log in again"));
    const succeeded = attempt({ [`password ${caller.memberId}`]: ADDRESS_FAILURES });
    if (!succeeded) return tooMany(res);
    if (!(await changePassword(db, caller, body)))
      return sendError(
        res,
        400,
        "invalid_input",
        tr("当前密码不正确", "The current password is wrong"),
      );
    succeeded();
    res.writeHead(204).end();
  }

  type Route = (req: IncomingMessage, res: ServerResponse, body: unknown) => Promise<unknown>;
  const routes: Record<string, Route> = {
    "/session": logInWithPassword,
    "/account/password": updatePassword,
    "/account/invite": async (_req, res, body) => sendJson(res, 200, await previewInvite(db, body)),
    "/account/register": async (req, res, body) =>
      signedIn(req, res, await register(db, body, deviceOf(req.headers))),
    "/account/reset-link": async (_req, res, body) => sendJson(res, 200, await findReset(db, body)),
    "/account/reset": async (req, res, body) =>
      signedIn(req, res, await resetPassword(db, body, deviceOf(req.headers))),
  };

  async function handle(path: string, req: IncomingMessage, res: ServerResponse) {
    if (!sameOrigin(req.headers))
      return sendError(res, 403, "not_allowed", tr("拒绝跨站请求", "Cross-site request refused"));
    if (path === "/session" && req.method === "DELETE") {
      const token = cookieToken(req.headers);
      if (token) await logOut(db, token);
      return res.writeHead(204, { "set-cookie": LOGOUT_COOKIES }).end();
    }
    if (req.method !== "POST")
      return sendError(res, 405, "invalid_input", tr("只接受 POST", "Only POST is accepted"));
    const body = (await readBody(req)) ?? "";
    if (path === "/session" && !req.headers["content-type"]?.startsWith("application/json"))
      return logInWithToken(req, res, body.trim());
    try {
      await routes[path]?.(req, res, JSON.parse(body));
    } catch (error) {
      if (error instanceof SyntaxError)
        return sendError(res, 400, "invalid_input", tr("请求体须为 JSON", "The body must be JSON"));
      if (!(error instanceof SignalError)) throw error;
      sendError(res, STATUS[error.code] ?? 400, error.code, error.message);
    }
  }

  return { has: (path: string) => Object.hasOwn(routes, path), handle };
}
