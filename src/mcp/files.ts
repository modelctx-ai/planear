import { readFile, realpath, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, extname, isAbsolute, parse, relative, sep } from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { type File, MAX_FILE_BYTES, SignalError } from "../contract/index.ts";
import { tr } from "../contract/locale.ts";

const TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".pdf": "application/pdf",
  ".txt": "text/plain",
  ".log": "text/plain",
  ".md": "text/markdown",
  ".csv": "text/csv",
  ".json": "application/json",
};

/**
 * 读取本机文件供上传。只限启动目录和临时目录内的非隐藏文件：
 * 客户端对读取文件的限制管不到这个进程，不能让它成为绕过的途径。
 */
export async function readLocalFile(path: string) {
  const refuse = (message: string) => new SignalError("invalid_input", message);
  if (!isAbsolute(path)) throw refuse(tr("path 须为绝对路径", "path must be absolute"));
  const file = await realpath(path).catch(() => null);
  if (!file) throw refuse(tr(`没有这个文件：${path}`, `No such file: ${path}`));
  const roots = await Promise.all([process.cwd(), tmpdir()].map((root) => realpath(root)));
  const allowed = roots.some((root) => {
    const inside = relative(root, file);
    return (
      root !== parse(root).root &&
      inside !== "" &&
      !isAbsolute(inside) &&
      !inside.split(sep).some((part) => part.startsWith("."))
    );
  });
  if (!allowed)
    throw refuse(
      tr(
        "只能上传启动目录或临时目录内的非隐藏文件，请先把它复制过去",
        "Only non-hidden files in the start directory or the temp directory can be uploaded. Copy the file there first",
      ),
    );
  const { size } = await stat(file);
  if (size > MAX_FILE_BYTES) throw refuse(tr("文件超过 20 MB", "The file is larger than 20 MB"));
  return {
    name: basename(path),
    type: TYPES[extname(path).toLowerCase()] ?? "application/octet-stream",
    data: (await readFile(file)).toString("base64"),
  };
}

const IMAGES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const isText = (type: string) => type.startsWith("text/") || type === "application/json";

/** 图片和文字以模型能直接读的形式返回，不放 base64。其他类型只返回说明。 */
export function fileResult(result: Record<string, unknown>): CallToolResult {
  const { file, data } = result.data as { file: File; data: string | null };
  const body = { ...result, data: { file, data: null } };
  const content: CallToolResult["content"] = [{ type: "text", text: JSON.stringify(body) }];
  if (data === null) return { content, structuredContent: body };
  if (IMAGES.has(file.type)) content.push({ type: "image", data, mimeType: file.type });
  if (isText(file.type)) {
    content.push({ type: "text", text: Buffer.from(data, "base64").toString("utf8") });
  }
  return { content, structuredContent: body };
}
