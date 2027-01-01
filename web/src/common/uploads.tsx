import { Paperclip } from "lucide-react";
import type { ClipboardEvent, DragEvent } from "react";
import { linkSource } from "../../../src/contract/body-links.ts";
import { locale, tr } from "../lib/i18n.ts";
import { attempt } from "../ui/overlay.tsx";
import { link } from "./format.ts";
import { pastedLink, richText } from "./pasted.ts";

/** 粘贴、拖入或选择的文件上传后，以 Markdown 写进光标处。 */

/** 与服务端的 MAX_FILE_BYTES 一致。先在这里拒绝，不必传完才知道。 */
const MAX_BYTES = 20 * 1024 * 1024;

async function upload(file: File): Promise<string> {
  if (file.size > MAX_BYTES) throw new Error(tr("文件超过 20 MB", "The file is larger than 20 MB"));
  const response = await fetch(`/files?name=${encodeURIComponent(file.name)}`, {
    method: "POST",
    headers: {
      "content-type": file.type || "application/octet-stream",
      "accept-language": locale,
    },
    body: file,
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.errors[0].message);
  const { url, name } = body.file as { url: string; name: string };
  const label = name.replaceAll(/[[\]]/g, "");
  return file.type.startsWith("image/") ? `![${label}](${url})` : `[${label}](${url})`;
}

/** 替换一段文字，并让 React 与自动保存知道内容变了。 */
function replace(field: HTMLTextAreaElement, from: string, to: string) {
  const start = field.value.indexOf(from);
  if (start < 0) return;
  field.setRangeText(to, start, start + from.length, "end");
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

let count = 0;
export async function insertFiles(field: HTMLTextAreaElement, files: File[]) {
  field.dataset.uploading = "";
  await Promise.all(
    files.map((file) =>
      attempt(async () => {
        const mark = `![${tr("上传中", "Uploading")} ${file.name} ${++count}]()`;
        const before = field.value.slice(0, field.selectionStart);
        const gap = before && !before.endsWith("\n") ? "\n" : "";
        field.setRangeText(`${gap}${mark}\n`, field.selectionStart, field.selectionEnd, "end");
        field.dispatchEvent(new Event("input", { bubbles: true }));
        try {
          replace(field, mark, await upload(file));
        } catch (error) {
          replace(field, `${mark}\n`, "");
          throw error;
        }
      }),
    ),
  );
  delete field.dataset.uploading;
  field.focus();
}

const receive = (
  event: ClipboardEvent<HTMLTextAreaElement> | DragEvent<HTMLTextAreaElement>,
  data: DataTransfer,
) => {
  const files = [...data.files];
  if (!files.length) return;
  event.preventDefault();
  void insertFiles(event.currentTarget, files);
};

/** 展开到写 Markdown 的 textarea 上。 */
export const uploads = {
  onPaste: (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const { clipboardData: data, currentTarget: field } = event;
    // ⌘⇧V 只粘贴文字，浏览器此时不给出带格式的内容。
    const write = (text: string) => {
      event.preventDefault();
      // 这样写入可以撤销。
      document.execCommand("insertText", false, text);
    };
    const { selectionStart: start, selectionEnd: end, value } = field;
    const url = data.getData("text/plain").trim();
    if (start < end && /^https?:\/\/\S+$/.test(url) && URL.canParse(url))
      return write(link({ text: value, start, end }, url).insert);
    // 正在写链接的网址部分。
    if (value.slice(0, start).endsWith("](") && url) return write(url);
    const titled = pastedLink(data);
    if (titled) return write(linkSource(titled.title, titled.url));
    const html = richText(data);
    if (!html) return receive(event, data);
    event.preventDefault();
    void attempt(async () => {
      const { markdownOf } = await import("./from-html.ts");
      field.focus();
      document.execCommand("insertText", false, markdownOf(html));
    });
  },
  onDrop: (event: DragEvent<HTMLTextAreaElement>) => receive(event, event.dataTransfer),
  onDragOver: (event: DragEvent<HTMLTextAreaElement>) => {
    if (event.dataTransfer.types.includes("Files")) event.preventDefault();
  },
};

/** 上传后得到各文件的 Markdown，每个一行。 */
export const uploadAll = async (files: File[]) => (await Promise.all(files.map(upload))).join("\n");

export function AttachButton({
  field,
  take,
}: {
  /** 写进这个输入框的光标处。 */
  field?: () => HTMLTextAreaElement | null;
  /** 不在编辑时由调用者决定写到哪里。 */
  take?: (files: File[]) => void;
}) {
  return (
    <label className="attach" title={tr("添加图片或附件", "Attach files")}>
      <Paperclip />
      <input
        type="file"
        multiple
        aria-label={tr("添加图片或附件", "Attach files")}
        onChange={(event) => {
          const target = field?.();
          const files = [...(event.target.files ?? [])];
          event.target.value = "";
          if (!files.length) return;
          if (target) void insertFiles(target, files);
          else take?.(files);
        }}
      />
    </label>
  );
}
