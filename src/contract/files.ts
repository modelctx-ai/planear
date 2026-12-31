import { z } from "zod";
import { define, text } from "./define.ts";
import { SessionRef, Timestamp } from "./types.ts";

export const MAX_FILE_BYTES = 20 * 1024 * 1024;

export const File = z.object({
  id: z.string(),
  name: z.string(),
  type: z.string().describe("如 image/png"),
  size: z.number().int().describe("字节数"),
  url: z.string().describe("写进正文即可引用：图片用 ![说明](url)，其他用 [文件名](url)"),
  by: SessionRef,
  createdAt: Timestamp,
});
export type File = z.infer<typeof File>;

const FileKey = text.describe("文件 ID，即正文中 /files/ 之后的部分");

export const fileOperations = {
  "file.create": define(
    "上传图片或附件，返回可写进正文的地址",
    z.object({
      name: text.max(200).describe("带扩展名的文件名"),
      type: z.string().regex(/^[\w.+-]+\/[\w.+-]+$/, "类型须写成 image/png 的形式"),
      data: z.string().min(1).describe("base64"),
    }),
    z.object({ file: File }),
  ),
  "file.delete": define(
    "删除本人上传的文件，正文中的引用随之失效",
    z.object({ file: FileKey }),
    z.object({ id: z.string() }),
  ),
} as const;

export const fileQueries = {
  "file.get": define(
    "读取正文中引用的图片或附件",
    z.object({ file: FileKey }),
    z.object({ file: File, data: z.string().nullable().describe("base64") }),
  ),
} as const;
