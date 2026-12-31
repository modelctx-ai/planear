import type { ServerResponse } from "node:http";
import type { SignalService } from "../contract/index.ts";

/** 可以在浏览器中直接显示的类型，其余一律下载。 */
const INLINE = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/svg+xml",
  "video/mp4",
  "video/webm",
  "application/pdf",
]);

/** 内容不可修改，因此长期缓存。上传者可能放入 HTML 或带脚本的 SVG，用沙箱禁止其执行。 */
export async function sendFile(
  service: SignalService,
  actor: Parameters<SignalService["query"]>[0],
  id: string,
  res: ServerResponse,
) {
  const { file, data } = (await service.query(actor, "file.get", { file: id })).data;
  const body = Buffer.from(data ?? "", "base64");
  const disposition = INLINE.has(file.type) ? "inline" : "attachment";
  res
    .writeHead(200, {
      "content-type": file.type,
      "content-length": body.length,
      "content-disposition": `${disposition}; filename*=UTF-8''${encodeRfc5987(file.name)}`,
      "cache-control": "private, max-age=31536000, immutable",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      "cross-origin-resource-policy": "same-origin",
      "x-content-type-options": "nosniff",
    })
    .end(body);
}

const encodeRfc5987 = (name: string) =>
  encodeURIComponent(name.toWellFormed()).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16)}`,
  );
