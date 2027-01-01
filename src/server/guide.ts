import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { originOf } from "./origin.ts";

/** 公开的接入说明，即 docs/connect.md，其中的示例地址换成访问者所用的。Agent 读它就能自己接入。 */
export const GUIDE_PATH = "/connect.md";
const EXAMPLE = "https://signal.example.com";
const file = new URL("../../docs/connect.md", import.meta.url);

export async function sendGuide(req: IncomingMessage, res: ServerResponse) {
  const text = await readFile(file, "utf8");
  const origin = originOf(req.headers);
  res.writeHead(200, {
    "content-type": "text/markdown; charset=utf-8",
    "x-content-type-options": "nosniff",
    "cache-control": "no-cache",
  });
  res.end(origin ? text.replaceAll(EXAMPLE, origin) : text);
}
