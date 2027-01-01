import type { IncomingHttpHeaders } from "node:http";

/** 客户端访问本服务所用的地址。由前置的 HTTPS 代理说明外层协议。 */
export function originOf({
  host,
  "x-forwarded-proto": protocol,
}: IncomingHttpHeaders): string | null {
  return URL.parse(`${protocol === "https" ? "https" : "http"}://${host}`)?.origin ?? null;
}
