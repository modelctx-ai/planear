import { z } from "zod";
import { define, text } from "./define.ts";
import { tr } from "./locale.ts";
import { SessionRef, Timestamp } from "./types.ts";

export const MAX_FILE_BYTES = 20 * 1024 * 1024;

export const File = z.object({
  id: z.string(),
  name: z.string(),
  type: z.string().describe(tr("如 image/png", "Such as image/png")),
  size: z.number().int().describe(tr("字节数", "Size in bytes")),
  url: z
    .string()
    .describe(
      tr(
        "写进正文即可引用：图片用 ![说明](url)，其他用 [文件名](url)",
        "Write it into any text to reference the file: ![alt](url) for images, [name](url) for others",
      ),
    ),
  by: SessionRef,
  createdAt: Timestamp,
});
export type File = z.infer<typeof File>;

const FileKey = text.describe(
  tr("文件 ID，即正文中 /files/ 之后的部分", "File ID, the part after /files/ in the text"),
);

export const fileOperations = {
  "file.create": define(
    tr(
      "上传图片或附件。返回的 url 写进正文即可显示，如 ![说明](/files/ID)",
      "Upload an image or attachment. Put the returned url in any text to show it, e.g. ![caption](/files/ID)",
    ),
    z.object({
      name: text.max(200).describe(tr("带扩展名的文件名", "File name with its extension")),
      type: z.string().regex(/^[\w.+-]+\/[\w.+-]+$/, {
        error: () => tr("类型须写成 image/png 的形式", "The type must look like image/png"),
      }),
      data: z.string().min(1).describe("base64"),
    }),
    z.object({ file: File }),
  ),
  "file.delete": define(
    tr(
      "删除本人上传的文件，正文中的引用随之失效",
      "Delete a file you uploaded. References to it in texts stop working",
    ),
    z.object({ file: FileKey }),
    z.object({ id: z.string() }),
  ),
} as const;

export const fileQueries = {
  "file.get": define(
    tr("读取正文中引用的图片或附件", "Read an image or attachment referenced in a text"),
    z.object({
      file: FileKey,
      content: z
        .boolean()
        .optional()
        .describe(
          tr(
            "填 false 时不返回内容，只要名称、类型和大小",
            "Set to false to leave out the content and get only the name, type and size",
          ),
        ),
    }),
    z.object({ file: File, data: z.string().nullable().describe("base64") }),
  ),
} as const;
