import type { IncomingHttpHeaders } from "node:http";
import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";

const brotli = promisify(brotliCompress);
const zip = promisify(gzip);

/** 更短的压缩后省不了多少。 */
const WORTH = 1024;

/** 客户端能接受的压缩方式，都不接受时为空。 */
export function encodingOf(headers: IncomingHttpHeaders): "br" | "gzip" | null {
  const accepted = new Map(
    String(headers["accept-encoding"] ?? "")
      .split(",")
      .map((item) => {
        const [name = "", weight = ""] = item.split(";").map((part) => part.trim());
        return [name, !/^q=0(\.0*)?$/.test(weight)];
      }),
  );
  return accepted.get("br") ? "br" : accepted.get("gzip") ? "gzip" : null;
}

/** 压缩文字，并给出要加的响应头。still 为真时内容不会变，只压一次，用更慢但更小的级别。 */
export async function compress(
  headers: IncomingHttpHeaders,
  body: string | Buffer,
  still = false,
): Promise<{ body: string | Buffer; headers: Record<string, string> }> {
  if (Buffer.byteLength(body) < WORTH) return { body, headers: {} };
  const vary = { vary: "accept-encoding" };
  const encoding = encodingOf(headers);
  if (!encoding) return { body, headers: vary };
  const params = { [constants.BROTLI_PARAM_QUALITY]: still ? 9 : 4 };
  return {
    body: encoding === "br" ? await brotli(body, { params }) : await zip(body),
    headers: { ...vary, "content-encoding": encoding },
  };
}
