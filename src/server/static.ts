import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, resolve, sep } from "node:path";
import { compress, encodingOf } from "./compress.ts";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
};

/** 图片和字体本身已经压缩过。 */
const TEXTS = new Set([".html", ".js", ".css", ".svg"]);
/** 压缩过的资源文件，按路径和客户端接受的方式存。文件名含哈希，内容不变。 */
const compressed = new Map<string, ReturnType<typeof compress>>();

const HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "content-security-policy": [
    "default-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https:",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; "),
};

/** 提供构建好的网页。页面路径都返回 index.html，由浏览器端路由。没有文件时返回 false。 */
export async function sendWeb(
  root: string,
  path: string,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<boolean> {
  const extension = extname(path);
  const file = resolve(root, extension ? `.${path}` : "index.html");
  if (!file.startsWith(resolve(root) + sep)) return false;
  const type = TYPES[extname(file)];
  const body = type && (await readFile(file).catch(() => null));
  if (!type || !body) return false;
  // 资源文件名含内容哈希，可以长期缓存。
  const asset = path.startsWith("/assets/");
  const cache = asset ? "public, max-age=31536000, immutable" : "no-cache";
  const sent = TEXTS.has(extname(file))
    ? await (asset ? compressOnce(file, req, body) : compress(req.headers, body))
    : { body, headers: {} };
  res
    .writeHead(200, { ...HEADERS, "content-type": type, "cache-control": cache, ...sent.headers })
    .end(sent.body);
  return true;
}

function compressOnce(file: string, { headers }: IncomingMessage, body: Buffer) {
  const key = `${file} ${encodingOf(headers)}`;
  const found = compressed.get(key) ?? compress(headers, body, true);
  compressed.set(key, found);
  return found;
}
