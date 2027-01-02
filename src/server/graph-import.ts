import type { IncomingMessage, ServerResponse } from "node:http";
import {
  type OperationInput,
  type RecordCall,
  SignalError,
  type SignalService,
  type StepRecord,
} from "../contract/index.ts";
import { tr } from "../contract/locale.ts";
import { findUpload, requireCredential, UPLOAD_PATH } from "../core/index.ts";
import type { Db } from "../db/open.ts";
import { readBytes, sendJson } from "./messages.ts";

const MAX_BYTES = 50 * 1024 * 1024;

const sendRefusal = (res: ServerResponse, status: number, error: SignalError) =>
  sendJson(res, status, error);

/** POST /graph-import/<令牌>，请求体为 graph.apply 的入参。令牌由 graph.import 给出，不必另外登录。 */
export async function importGraph(
  { db, service, record }: { db: Db; service: SignalService; record?: RecordCall | undefined },
  req: IncomingMessage,
  res: ServerResponse,
) {
  const path = (req.url ?? "").split("?", 1)[0] as string;
  const at = new Date();
  const found = await findUpload(db, path.slice(UPLOAD_PATH.length), at);
  if (!found) {
    const message = tr(
      "网址不对或已过期，用 graph.import 重新取一个",
      "The URL is wrong or has expired. Get a new one with graph.import",
    );
    return sendRefusal(res, 404, new SignalError("not_found", message));
  }
  const { graph, actor } = found;
  const step: StepRecord = { operation: "graph.apply", input: { graph } };
  try {
    if (actor.credentialId) await requireCredential(db, actor.credentialId);
    const input = await readInput(req, res);
    const { nodes, links, source, complete } = input;
    // 轨迹不留数据，只记条数。
    const count = (items: unknown) => (Array.isArray(items) ? items.length : undefined);
    step.input = { graph, source, complete, nodes: count(nodes), links: count(links) };
    const { data } = await service.execute(actor, "graph.apply", { ...input, graph });
    step.chars = JSON.stringify(data).length;
    sendJson(res, 200, data);
  } catch (error) {
    if (!(error instanceof SignalError)) throw error;
    step.error = { code: error.code, message: error.message };
    sendRefusal(res, 400, error);
  } finally {
    step.ms = Date.now() - at.getTime();
    record?.({
      caller: actor,
      client: req.headers["user-agent"],
      tool: "graph-import",
      at,
      ms: step.ms,
      chars: step.chars ?? 0,
      steps: [step],
    });
  }
}

async function readInput(req: IncomingMessage, res: ServerResponse) {
  const body = req.method === "POST" ? await readBytes(req, MAX_BYTES) : Buffer.alloc(0);
  if (body === null) {
    res.setHeader("connection", "close");
    throw new SignalError(
      "invalid_input",
      tr("文件超过 50 MB，分几次传", "The file is larger than 50 MB. Send it in parts"),
    );
  }
  let value: unknown;
  try {
    value = JSON.parse(body.toString("utf8"));
  } catch {}
  if (typeof value === "object" && value && !Array.isArray(value)) {
    return value as Omit<OperationInput<"graph.apply">, "graph">;
  }
  throw new SignalError(
    "invalid_input",
    tr(
      '用 POST 发送 UTF-8 的 JSON，形如 {"source":"erp.csv","complete":true,"nodes":[…],"links":[…]}',
      'POST JSON in UTF-8, like {"source":"erp.csv","complete":true,"nodes":[…],"links":[…]}',
    ),
  );
}
