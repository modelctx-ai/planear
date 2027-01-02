import type { CallToolResult } from "@modelcontextprotocol/server";
import { type Caller, type RecordCall, SignalError, type StepRecord } from "../contract/index.ts";

/** 把每次工具调用整理成轨迹的一条记录，见 docs/design/traces.md。 */

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** 核对未通过时，错在第几步。 */
const positions = new WeakMap<object, number>();
export function pointTo(error: unknown, index: number) {
  if (typeof error === "object" && error) positions.set(error, index);
}

/** 错在第几步，从 0 数起。 */
export const positionOf = (error: object) => positions.get(error);

export const failure = (error: unknown): { code: string; message: string } =>
  error instanceof SignalError
    ? { code: error.code, message: error.message }
    : { code: "internal_error", message: error instanceof Error ? error.message : String(error) };

export function withoutSession({ session: _, ...input }: Record<string, unknown>) {
  return input;
}

/** 整次调用都没有执行：错误记在出错的那一步，其余为跳过。 */
export function blame(
  log: StepRecord[],
  tool: string,
  given: Record<string, unknown>,
  error: SignalError | { code: string; message: string },
) {
  if (!log.length) {
    // 连各步都没认出来，尽量按写的样子记。
    const calls = Array.isArray(given.calls) ? given.calls : [withoutSession(given)];
    for (const call of calls.slice(0, 30)) {
      const named = isObject(call) && typeof call.operation === "string";
      log.push({
        operation: named ? String(call.operation) : tool,
        input: named && "input" in call ? call.input : call,
      });
    }
    if (!log.length) log.push({ operation: tool, input: withoutSession(given) });
  }
  const wrong = log[positions.get(error) ?? 0] ?? log[0];
  for (const step of log) {
    if (step === wrong) step.error = { code: error.code, message: error.message };
    else step.skipped = true;
  }
}

const lengthOf = ({ content = [] }: Partial<CallToolResult>) =>
  content.reduce((sum, block) => sum + (block.type === "text" ? block.text.length : 0), 0);

/** 执行并记下用时和返回大小。读取资源时大小写在那一步里。 */
export async function recording<T extends object>(
  record: RecordCall | undefined,
  about: { caller: () => Caller; client: string | undefined; tool: string },
  run: (log: StepRecord[]) => Promise<T>,
): Promise<T> {
  const log: StepRecord[] = [];
  if (!record) return run(log);
  const at = new Date();
  const started = performance.now();
  let chars = 0;
  try {
    const result = await run(log);
    chars = log[0]?.chars ?? 0;
    if ("content" in result) chars = lengthOf(result as Partial<CallToolResult>);
    return result;
  } finally {
    const ms = performance.now() - started;
    const [only] = log;
    if (only && log.length === 1) {
      only.ms ??= ms;
      only.chars ??= chars;
    }
    const { client, tool } = about;
    if (only) record({ caller: about.caller(), client, tool, at, ms, chars, steps: log });
  }
}
