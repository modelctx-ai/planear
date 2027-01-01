import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tr } from "../contract/locale.ts";
import { originOf } from "./origin.ts";

/** 公开的接入说明。Agent 读它就能自己接入。 */
export const GUIDE_PATH = "/connect.md";

/** 接入说明与登录脚本，其中的示例地址换成访问者所用的。 */
const FILES: Record<string, { file: URL; type: string }> = {
  [GUIDE_PATH]: {
    file: new URL("../../docs/connect.md", import.meta.url),
    type: "text/markdown; charset=utf-8",
  },
  "/connect.sh": {
    file: new URL("./connect.sh", import.meta.url),
    type: "text/x-shellscript; charset=utf-8",
  },
};
const EXAMPLE = "https://signal.example.com";

export const isGuide = (path: string) => Object.hasOwn(FILES, path);

export async function sendGuide(path: string, req: IncomingMessage, res: ServerResponse) {
  const { file, type } = FILES[path] as { file: URL; type: string };
  const text = await readFile(file, "utf8");
  res.writeHead(200, {
    "content-type": type,
    "x-content-type-options": "nosniff",
    "cache-control": "no-store",
  });
  res.end(
    text
      .replaceAll(EXAMPLE, originOf(req.headers) ?? EXAMPLE)
      .replace("locale='zh'", `locale='${tr("zh", "en")}'`),
  );
}
