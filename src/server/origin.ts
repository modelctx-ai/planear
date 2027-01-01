import type { IncomingHttpHeaders, IncomingMessage } from "node:http";

/**
 * 客户端访问本服务所用的地址。由前置的 HTTPS 代理说明外层协议。
 * 会写进给人运行的命令，因此只认普通的主机名。
 */
export function originOf({
  host = "",
  "x-forwarded-proto": protocol,
}: IncomingHttpHeaders): string | null {
  if (!/^[\w.:[\]-]+$/.test(host)) return null;
  return URL.parse(`${protocol === "https" ? "https" : "http"}://${host}`)?.origin ?? null;
}

/** 经 Cloudflare 隧道访问时，连接来自本机的隧道程序，来源在请求头里。 */
export const addressOf = (req: IncomingMessage) =>
  String(req.headers["cf-connecting-ip"] ?? req.socket.remoteAddress);
