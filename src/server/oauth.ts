import { createHash, randomBytes, randomInt } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import {
  AccessDecision,
  type AccessPreview,
  AccessRequest,
  type Caller,
  DeviceRequest,
  invalidInput,
  SignalError,
  type SignalService,
} from "../contract/index.ts";
import { tr } from "../contract/locale.ts";
import { parse, revokeToken } from "../core/index.ts";
import type { Db } from "../db/open.ts";
import { authenticate, sameOrigin } from "./auth.ts";
import { readBody, sendError, sendJson } from "./messages.ts";
import { addressOf, originOf } from "./origin.ts";
import { createThrottle } from "./throttle.ts";

/**
 * 客户端经浏览器接入（OAuth 2.1 授权码加 PKCE，没有浏览器的机器用设备码），说明见 docs/design/agent-access.md。
 * 得到的是 Agent 的普通令牌，签发与撤销都沿用 credential.*。
 */

/** 终端里没有浏览器时，人要手动把地址贴回去，留足时间。 */
const CODE_MS = 10 * 60 * 1000;
/** 设备码：人要换一台设备打开网页，也给足时间。 */
const DEVICE_MS = 15 * 60 * 1000;
const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";
const POLL_SECONDS = 5;
/** 申请设备码不需要身份，限制同一来源 15 分钟内的次数和总数，以免占满内存。 */
const DEVICES_PER_ADDRESS = 30;
const MAX_DEVICES = 1000;
/** 没有元音和容易看错的字母。 */
const CODE_LETTERS = "BCDFGHJKLMNPQRSTVWXZ";
const MAX_URIS = 10;
const MAX_LENGTH = 2000;

interface Client {
  name: string;
  redirectUris: string[];
}

type Decision = z.output<typeof AccessDecision>;

/** 已允许，等客户端来换令牌。 */
interface Approval {
  client: Client;
  /** 点「允许」的人，以其身份签发。 */
  approver: Caller;
  decision: Decision;
}

/** 以下两种只在内存中，重启后重新登录即可。 */
interface Grant extends Approval {
  request: AccessRequest;
  until: number;
}
interface Device {
  deviceCode: string;
  userCode: string;
  clientId: string;
  client: Client;
  until: number;
  polledAt: number;
  /** 人还没处理时为空。 */
  outcome?: Approval | "denied";
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
/** 浏览器会当作脚本或本地内容打开，不能作为返回地址。 */
const UNSAFE = new Set(["javascript:", "data:", "vbscript:", "blob:", "file:", "about:"]);

const isLoopback = (url: URL) => url.protocol === "http:" && LOOPBACK.has(url.hostname);

/** 允许 HTTPS、本机地址，以及桌面应用自己的协议，如 cursor://。 */
function redirectUrl(uri: string): URL | null {
  const url = uri.length <= MAX_LENGTH ? URL.parse(uri) : null;
  if (!url || url.hash || UNSAFE.has(url.protocol) || !uri.includes("://")) return null;
  return url.protocol === "http:" && !isLoopback(url) ? null : url;
}

/** 本机程序每次监听的端口可能不同，除端口外都要一致（RFC 8252 7.3）。 */
function sameRedirect(registered: string, given: string): boolean {
  if (registered === given) return true;
  const [a, b] = [redirectUrl(registered), redirectUrl(given)];
  if (!a || !b || !isLoopback(a) || !isLoopback(b)) return false;
  a.port = "";
  b.port = "";
  return a.href === b.href;
}

/**
 * 登记信息直接编进 client_id，不存库。登记本来就不需要身份，任何人都能登记任意名称，
 * 因此不签名也不降低安全；真正的把关是授权页上由人确认。
 */
const toClientId = (client: Client) => Buffer.from(JSON.stringify(client)).toString("base64url");

const ClientShape = z.object({
  name: z.string().trim().min(1).max(64),
  redirectUris: z.array(z.string().refine((uri) => redirectUrl(uri) !== null)).max(MAX_URIS),
});

function fromClientId(id: string): Client | null {
  try {
    return ClientShape.parse(JSON.parse(Buffer.from(id, "base64url").toString("utf8")));
  } catch {
    return null;
  }
}

const Registration = z
  .object({
    client_name: z.string().trim().max(64).optional(),
    redirect_uris: ClientShape.shape.redirectUris.default([]),
    grant_types: z.array(z.string()).default(["authorization_code"]),
  })
  .refine(
    ({ redirect_uris, grant_types }) => redirect_uris.length || grant_types.includes(DEVICE_GRANT),
    { path: ["redirect_uris"] },
  );

/** Claude Code 会附上它给本服务起的名字，如「Claude Code (signal)」，去掉。 */
const plainName = (name = "") => name.replace(/\s*\([^)]*\)$/, "") || "MCP";

const sha256 = (value: string) => createHash("sha256").update(value).digest("base64url");

/** 供客户端程序读的错误，格式由 OAuth 规定。 */
function sendOAuthError(res: ServerResponse, error: string, description: string, status = 400) {
  res.setHeader("cache-control", "no-store");
  sendJson(res, status, { error, error_description: description });
}

/** 告诉未认证的客户端到哪里登录。 */
export const challenge = (origin: string) =>
  `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`;

export function createOAuthRoutes(db: Db, service: SignalService) {
  const grants = new Map<string, Grant>();
  const devices = new Map<string, Device>();
  const attempt = createThrottle();

  function forgetExpired() {
    for (const store of [grants, devices])
      for (const [key, { until }] of store) if (until <= Date.now()) store.delete(key);
  }

  const resource = (origin: string) => ({
    resource: `${origin}/mcp`,
    authorization_servers: [origin],
    bearer_methods_supported: ["header"],
    resource_name: "Signal",
  });

  const metadata = (origin: string) => ({
    issuer: origin,
    authorization_endpoint: `${origin}/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    revocation_endpoint: `${origin}/oauth/revoke`,
    device_authorization_endpoint: `${origin}/oauth/device`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", DEVICE_GRANT],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    authorization_response_iss_parameter_supported: true,
  });

  function register(res: ServerResponse, body: string) {
    const parsed = Registration.safeParse(json(body));
    if (!parsed.success)
      return sendOAuthError(
        res,
        parsed.error.issues.some(({ path }) => path[0] === "redirect_uris")
          ? "invalid_redirect_uri"
          : "invalid_client_metadata",
        tr(
          "redirect_uris 须为 https、本机的 http 地址或应用自己的协议",
          "redirect_uris must use https, http on this machine, or the app's own scheme",
        ),
      );
    const { client_name, redirect_uris, grant_types } = parsed.data;
    res.setHeader("cache-control", "no-store");
    sendJson(res, 201, {
      client_id: toClientId({ name: plainName(client_name), redirectUris: redirect_uris }),
      ...(client_name && { client_name }),
      redirect_uris,
      grant_types: grant_types.filter((type) =>
        ["authorization_code", DEVICE_GRANT].includes(type),
      ),
      response_types: redirect_uris.length ? ["code"] : [],
      token_endpoint_auth_method: "none",
    });
  }

  /** 核对客户端打开授权页时带的参数。 */
  function check(input: unknown, origin: string): { request: AccessRequest; client: Client } {
    const request = parse<AccessRequest>(AccessRequest, input);
    const client = fromClientId(request.client_id);
    if (!client?.redirectUris.some((uri) => sameRedirect(uri, request.redirect_uri)))
      throw invalidInput([
        {
          path: "redirect_uri",
          message: tr("与客户端登记的地址不一致", "Does not match what the client registered"),
        },
      ]);
    const target = request.resource?.replace(/\/$/, "");
    if (target !== undefined && target !== origin && target !== `${origin}/mcp`)
      throw invalidInput([
        { path: "resource", message: tr("不是本服务的地址", "Not an address of this server") },
      ]);
    return { request, client };
  }

  /** 没有浏览器的机器申请代码（RFC 8628），由人在别处打开网页输入。 */
  function startDevice(req: IncomingMessage, res: ServerResponse, body: string, origin: string) {
    const clientId = new URLSearchParams(body).get("client_id") ?? "";
    const client = fromClientId(clientId);
    if (!client)
      return sendOAuthError(res, "invalid_client", tr("先登记客户端", "Register the client first"));
    forgetExpired();
    if (!attempt({ [addressOf(req)]: DEVICES_PER_ADDRESS }) || devices.size >= MAX_DEVICES)
      return sendOAuthError(
        res,
        "slow_down",
        tr("登录次数过多，请 15 分钟后再试", "Too many logins. Try again in 15 minutes"),
        429,
      );
    let userCode: string;
    do {
      const letter = () => CODE_LETTERS[randomInt(CODE_LETTERS.length)];
      userCode = Array.from({ length: 8 }, letter).join("");
    } while (devices.has(userCode));
    const deviceCode = randomBytes(32).toString("base64url");
    const until = Date.now() + DEVICE_MS;
    devices.set(userCode, { deviceCode, userCode, clientId, client, until, polledAt: 0 });
    const shown = readable(userCode);
    res.setHeader("cache-control", "no-store");
    sendJson(res, 200, {
      device_code: deviceCode,
      user_code: shown,
      verification_uri: `${origin}/device`,
      verification_uri_complete: `${origin}/device?code=${shown}`,
      expires_in: DEVICE_MS / 1000,
      interval: POLL_SECONDS,
    });
  }

  function findDevice(input: unknown): Device {
    const { user_code } = parse<z.output<typeof DeviceRequest>>(DeviceRequest, input);
    const device = devices.get(user_code);
    if (!device || device.outcome || device.until <= Date.now())
      throw new SignalError(
        "not_found",
        tr("代码不对、已过期或已用过", "This code is wrong, expired or already used"),
      );
    return device;
  }

  const isDevice = (input: unknown): input is DeviceRequest =>
    typeof input === "object" && input !== null && "user_code" in input;

  function preview(input: unknown, origin: string): AccessPreview {
    if (isDevice(input)) {
      const { client, userCode } = findDevice(input);
      return { client: client.name, host: null, code: readable(userCode) };
    }
    const { request, client } = check(input, origin);
    const url = new URL(request.redirect_uri);
    return {
      client: client.name,
      host: isLoopback(url)
        ? null
        : url.protocol === "https:"
          ? url.host
          : `${url.protocol}//${url.host}`,
      code: null,
    };
  }

  /** 返回浏览器接下来要去的地址，用代码登录的不必去哪里。这时还没有签发任何东西。 */
  async function decide(input: unknown, origin: string, approver: Caller): Promise<string | null> {
    const decision = parse<Decision>(AccessDecision, input);
    if (isDevice(decision.request)) {
      const device = findDevice(decision.request);
      const allowed = await chosen(decision, approver);
      // 查询成员期间可能已在别处处理。
      findDevice(decision.request);
      device.outcome = allowed ? { client: device.client, approver, decision } : "denied";
      return null;
    }
    const { request, client } = check(decision.request, origin);
    const back = new URL(request.redirect_uri);
    back.searchParams.set("iss", origin);
    if (request.state !== undefined) back.searchParams.set("state", request.state);
    if (!(await chosen(decision, approver))) {
      back.searchParams.set("error", "access_denied");
      return back.href;
    }
    forgetExpired();
    const code = randomBytes(32).toString("base64url");
    grants.set(code, { request, client, approver, decision, until: Date.now() + CODE_MS });
    back.searchParams.set("code", code);
    return back.href;
  }

  /** 核对所选的身份。拒绝时为假。 */
  async function chosen(decision: Decision, approver: Caller): Promise<boolean> {
    if (!decision.member && !decision.create) return false;
    const { data: members } = await service.query(human(approver), "member.list", {});
    if (decision.create) {
      const { handle } = decision.create;
      if (members.some((member) => member.handle === handle))
        throw new SignalError(
          "invalid_input",
          tr(`@${handle} 已存在`, `@${handle} already exists`),
        );
    } else {
      const agent = members.find(({ id }) => id === decision.member);
      if (agent?.kind !== "agent" || agent.disabled)
        throw new SignalError("not_allowed", tr("只能选未停用的 Agent", "Choose an active agent"));
    }
    return true;
  }

  /** 登录的机器每隔几秒来问一次。 */
  async function pollDevice(res: ServerResponse, form: URLSearchParams) {
    const deviceCode = form.get("device_code");
    const device = [...devices.values()].find((one) => one.deviceCode === deviceCode);
    if (!device || device.clientId !== form.get("client_id") || device.until <= Date.now())
      return sendOAuthError(
        res,
        "expired_token",
        tr("代码已过期，请重新登录", "The code has expired. Sign in again"),
      );
    const { outcome, polledAt } = device;
    if (!outcome) {
      device.polledAt = Date.now();
      // 网络有快慢，留一秒余量。
      const early = device.polledAt - polledAt < (POLL_SECONDS - 1) * 1000;
      return sendOAuthError(
        res,
        early ? "slow_down" : "authorization_pending",
        tr("等待人允许", "Waiting for a human to allow it"),
      );
    }
    devices.delete(device.userCode);
    if (outcome === "denied")
      return sendOAuthError(res, "access_denied", tr("登录被拒绝", "The login was denied"));
    return issue(res, outcome);
  }

  async function exchange(res: ServerResponse, form: URLSearchParams) {
    if (form.get("grant_type") === DEVICE_GRANT) return pollDevice(res, form);
    if (form.get("grant_type") !== "authorization_code")
      return sendOAuthError(res, "unsupported_grant_type", "authorization_code");
    const code = form.get("code") ?? "";
    const grant = grants.get(code);
    // 无论成败只能用一次。
    grants.delete(code);
    const valid =
      grant &&
      grant.until > Date.now() &&
      form.get("client_id") === grant.request.client_id &&
      form.get("redirect_uri") === grant.request.redirect_uri &&
      sha256(form.get("code_verifier") ?? "") === grant.request.code_challenge;
    if (!valid)
      return sendOAuthError(
        res,
        "invalid_grant",
        tr("授权无效、过期或已用过，请重新登录", "Invalid, expired or used. Sign in again"),
      );
    return issue(res, grant);
  }

  async function issue(res: ServerResponse, { decision, client, approver }: Approval) {
    const actor = human(approver);
    try {
      const { data } = decision.create
        ? await service.execute(actor, "member.create", {
            ...decision.create,
            kind: "agent",
            credentialName: client.name,
          })
        : await service.execute(actor, "credential.create", {
            member: decision.member as string,
            name: client.name,
          });
      res.setHeader("cache-control", "no-store");
      sendJson(res, 200, { access_token: data.token, token_type: "Bearer" });
    } catch (error) {
      if (!(error instanceof SignalError)) throw error;
      sendOAuthError(res, "invalid_grant", error.message);
    }
  }

  /** 只有网页上登录的人能授权。 */
  async function asHuman(
    req: IncomingMessage,
    res: ServerResponse,
    run: (caller: Caller, body: unknown) => unknown,
    body: string,
  ) {
    if (!sameOrigin(req.headers))
      return sendError(res, 403, "not_allowed", tr("拒绝跨站请求", "Cross-site request refused"));
    const caller = await authenticate(db, req.headers, ["cookie"]);
    if (caller?.kind !== "human")
      return sendError(res, 401, "unauthenticated", tr("请重新登录", "Please log in again"));
    try {
      sendJson(res, 200, await run(caller, json(body)));
    } catch (error) {
      if (!(error instanceof SignalError)) throw error;
      sendError(res, 400, error.code, error.message);
    }
  }

  async function handle(path: string, req: IncomingMessage, res: ServerResponse) {
    const origin = originOf(req.headers);
    if (!origin) return sendOAuthError(res, "invalid_request", "Host");
    if (path.startsWith("/.well-known/")) {
      const isResource = /^\/.well-known\/oauth-protected-resource(\/mcp)?$/.test(path);
      if (isResource) return sendJson(res, 200, resource(origin));
      if (path === "/.well-known/oauth-authorization-server")
        return sendJson(res, 200, metadata(origin));
      // 没有的要明确说没有，否则会得到网页，客户端当成 JSON 解析而出错。
      return sendError(res, 404, "not_found", tr("没有这个地址", "Not found"));
    }
    if (req.method !== "POST")
      return sendError(res, 405, "invalid_input", tr("只接受 POST", "Only POST is accepted"));
    const body = (await readBody(req)) ?? "";
    switch (path) {
      case "/oauth/register":
        return register(res, body);
      case "/oauth/token":
        return exchange(res, new URLSearchParams(body));
      case "/oauth/device":
        return startDevice(req, res, body, origin);
      case "/oauth/revoke":
        await revokeToken(db, new URLSearchParams(body).get("token") ?? "");
        return res.writeHead(200).end();
      case "/oauth/preview":
        return asHuman(req, res, (_, input) => preview(input, origin), body);
      case "/oauth/decide":
        return asHuman(
          req,
          res,
          async (caller, input) => ({ redirect: await decide(input, origin, caller) }),
          body,
        );
      default:
        return sendError(res, 404, "not_found", tr("没有这个地址", "Not found"));
    }
  }

  return {
    has: (path: string) => path.startsWith("/oauth/") || path.startsWith("/.well-known/"),
    handle,
  };
}

/** BCDFGHJK 显示为 BCDF-GHJK。 */
const readable = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;

const human = (caller: Caller) => ({ ...caller, session: { key: "web" } });

function json(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}
