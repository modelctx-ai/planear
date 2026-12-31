import type { IncomingHttpHeaders } from "node:http";
import type { Actor, Caller, SignalService } from "../contract/index.ts";
import { requireCredential, verifyToken } from "../core/index.ts";
import type { Db } from "../db/open.ts";

/** 长期连接的每次读写都复核凭据。已建立的推送和 stdio 进程因此随撤销停止。 */
export function withCredentials(db: Db, service: SignalService): SignalService {
  async function check({ credentialId }: Actor) {
    if (credentialId !== undefined) await requireCredential(db, credentialId);
  }
  return {
    async execute(actor, ...rest) {
      await check(actor);
      return service.execute(actor, ...rest);
    },
    async query(actor, ...rest) {
      await check(actor);
      return service.query(actor, ...rest);
    },
  };
}

const COOKIE = "signal_token";
/** 改名前登录留下的 Cookie，继续有效，退出时一并清除。 */
const OLD_COOKIE = "planear_token";
const COOKIE_ATTRIBUTES = "Path=/; HttpOnly; SameSite=Strict";
const COOKIE_SECONDS = 365 * 24 * 60 * 60;

/** 网页登录。Cookie 存放凭据本身，因此撤销凭据即退出。由前置的 HTTPS 代理说明外层协议。 */
export function loginCookie(headers: IncomingHttpHeaders, token: string, expiresAt?: Date) {
  const secure = headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
  const seconds = expiresAt
    ? Math.floor((expiresAt.getTime() - Date.now()) / 1000)
    : COOKIE_SECONDS;
  return `${COOKIE}=${token}; ${COOKIE_ATTRIBUTES}${secure}; Max-Age=${seconds}`;
}
export const LOGOUT_COOKIES = [COOKIE, OLD_COOKIE].map(
  (name) => `${name}=; ${COOKIE_ATTRIBUTES}; Max-Age=0`,
);

const bearerToken = (headers: IncomingHttpHeaders) =>
  /^Bearer +(\S+)$/i.exec(headers.authorization ?? "")?.[1];
export function cookieToken(headers: IncomingHttpHeaders) {
  const pairs = headers.cookie?.split(/; */) ?? [];
  const read = (name: string) =>
    pairs.find((pair) => pair.startsWith(`${name}=`))?.slice(name.length + 1);
  return read(COOKIE) || read(OLD_COOKIE);
}

/** 浏览器对跨站请求会带上 Origin。只有依靠 Cookie 的请求需要检查。 */
export function sameOrigin({ origin, host }: IncomingHttpHeaders): boolean {
  return origin !== undefined && URL.canParse(origin) && new URL(origin).host === host;
}

export type CredentialSource = "bearer" | "cookie";

export async function authenticate(
  db: Db,
  headers: IncomingHttpHeaders,
  accepts: readonly CredentialSource[] = ["bearer"],
  /** 浏览器加载图片时不带 Origin。只读请求改由 SameSite Cookie 防跨站。 */
  readOnly = false,
): Promise<Caller | null> {
  let token = bearerToken(headers);
  if (!token && accepts.includes("cookie") && (readOnly || sameOrigin(headers)))
    token = cookieToken(headers);
  const member = token ? await verifyToken(db, token) : null;
  if (!member) return null;
  return { ...member, session: member.kind === "human" ? { key: "web" } : sessionFrom(headers) };
}

function sessionFrom(headers: IncomingHttpHeaders): Actor["session"] | null {
  const key = headerText(headers["signal-session"] ?? headers["planear-session"]);
  if (!key) return null;
  const name = headerText(headers["signal-session-name"] ?? headers["planear-session-name"]);
  return name ? { key, name } : { key };
}

/** Node 按 latin1 解析请求头，还原成 UTF-8 才能使用中文名称。 */
function headerText(value: string | string[] | undefined): string | undefined {
  return typeof value === "string"
    ? Buffer.from(value, "latin1").toString("utf8").trim()
    : undefined;
}
