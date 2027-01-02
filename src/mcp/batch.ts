import type { CallToolResult } from "@modelcontextprotocol/server";
import {
  type Actor,
  type Caller,
  type Notices,
  type OperationName,
  type QueryName,
  SignalError,
  type SignalService,
  type StepRecord,
} from "../contract/index.ts";
import { tr } from "../contract/locale.ts";
import { brief, compact, readsWhole, resolvePaths, valueAt } from "./brief.ts";
import { type Entry, parse, type Result } from "./entries.ts";
import { fileResult } from "./files.ts";
import { entryFor, type Gate, type Step, usage } from "./tools.ts";
import { failure, pointTo, positionOf } from "./trace.ts";

/** 一次调用中的一步，已核对过操作名、字段和引用。 */
interface Ready {
  entry: Entry;
  input: Record<string, unknown>;
  as?: string | undefined;
  paths?: string[] | undefined;
}

/** 参数写错的是哪个操作。返回时附上它的写法，不必再查一次。 */
const about = new WeakMap<SignalError, Entry>();

const invalid = (message: string) => new SignalError("invalid_input", message);
const REFERENCE = /^\$([A-Za-z_]\w*)\.([\w.]+)$/;

/** 把 input 中每个形如 $名称.字段 的字符串换掉。 */
function replace(value: unknown, by: (name: string, path: string) => unknown): unknown {
  if (typeof value === "string") {
    const [, name, path] = REFERENCE.exec(value) ?? [];
    return name && path ? by(name, path) : value;
  }
  if (Array.isArray(value)) return value.map((one) => replace(one, by));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, replace(one, by)]));
}

/** 全部步骤先核对一遍再执行，免得写错一个字段却已经做了一半。 */
export function prepare(caller: Caller, gate: Gate, steps: Step[]): Ready[] {
  const named = new Map<string, Entry>();
  const naming = steps.some((step) => step.as);
  const pathsOf = (entry: Entry, select: string[]) => {
    const found = resolvePaths(entry.output, select);
    if ("paths" in found) return found.paths;
    const fields = found.fields.join(tr("、", ", "));
    throw invalid(
      tr(
        `${entry.name} 的返回没有字段 ${found.wrong}${fields && `。可选：${fields}`}`,
        `${entry.name} does not return ${found.wrong}${fields && `. Available: ${fields}`}`,
      ),
    );
  };

  const ready = ({ operation, input: given, as, select }: Step): Ready => {
    const entry = entryFor(caller, gate, operation);
    let refers = false;
    const input = replace(given, (name, path) => {
      if (!naming) return `$${name}.${path}`;
      const source = named.get(name);
      if (!source) {
        throw invalid(tr(`前面没有名为 ${name} 的步骤`, `No earlier step is named ${name}`));
      }
      refers = true;
      return `$${name}.${pathsOf(source, [path])[0]}`;
    }) as Record<string, unknown>;
    const whole = readsWhole(entry.output);
    if (select && whole && !select.includes("*")) {
      throw invalid(
        tr(
          `${entry.name} 的返回要完整阅读，不能用 select`,
          `Read the whole response of ${entry.name}. select cannot be used`,
        ),
      );
    }
    if (input.wait === true && steps.length > 1) {
      throw invalid(tr("要等待时须单独调用", "Call it on its own to wait"));
    }
    // 引用的值要到执行时才知道，那时再核对。
    if (!refers) check(entry, input);
    if (as) named.set(as, entry);
    const { fields, ...rest } = input as { fields?: string[] };
    const chosen = whole ? undefined : (select ?? fields?.map((field) => `items.${field}`));
    return { entry, input: fields ? rest : input, as, paths: chosen && pathsOf(entry, chosen) };
  };
  return steps.map((step, index) => {
    try {
      return ready(step);
    } catch (error) {
      pointTo(error, index);
      throw error;
    }
  });
}

function check(entry: Entry, input: Record<string, unknown>) {
  try {
    parse(entry.input, input);
  } catch (error) {
    if (error instanceof SignalError) about.set(error, entry);
    throw error;
  }
}

/** 列表超过这个长度就不返回，免得一次占满上下文。约合一万多个 token。 */
const MAX_LENGTH = 30_000;
function fits(data: unknown): unknown {
  const length = JSON.stringify(data)?.length ?? 0;
  if (length <= MAX_LENGTH) return data;
  throw invalid(
    tr(
      `结果有 ${length} 字符，超过上限 ${MAX_LENGTH}，没有返回。用 select 只取要用的字段，或减小 limit`,
      `The result has ${length} characters, over the limit of ${MAX_LENGTH}, and was not returned. Use select to get only the fields you need, or lower limit`,
    ),
  );
}
const isList = (data: unknown) =>
  Array.isArray(data) || (typeof data === "object" && data !== null && !("id" in data));

/** 返回里带出了人的新输入，因此 position 会越过它们。只取部分字段时不能算读过。 */
const SHOWS_INPUT = new Set<OperationName | QueryName>(["issue.get", "question.get"]);

export async function runBatch(
  service: SignalService,
  actor: Actor,
  steps: Ready[],
  options: { localFiles: boolean; onerror: (error: unknown) => void; log: StepRecord[] },
): Promise<CallToolResult> {
  const results: unknown[] = [];
  const attached: CallToolResult["content"] = [];
  const outputs = new Map<string, unknown>();
  const seen: Notices["unseen"] = [];
  let notices: Notices | undefined;
  let unread = 0;
  let position: number | undefined;
  let wrong: Entry | undefined;
  let done = 0;

  const run = async ({ entry, input: given, as, paths }: Ready, log: StepRecord) => {
    const input = replace(given, (name, path) => {
      if (!steps.some((step) => step.as === name)) return `$${name}.${path}`;
      const value = outputs.has(name) ? valueAt(outputs.get(name), path) : undefined;
      if (value === undefined || value === null) {
        throw invalid(tr(`$${name}.${path} 没有值`, `$${name}.${path} has no value`));
      }
      return value;
    }) as Record<string, unknown>;
    log.input = input;
    check(entry, input);
    let result: Result = await entry.call(service, actor, input, { ...options, whole: true });
    log.result = result.data;
    if (as) outputs.set(as, result.data);
    if (entry.name === "file.get") {
      const { content, structuredContent } = fileResult(result);
      attached.push(...content.slice(1));
      result = structuredContent as Result;
    }
    unread = result.unread;
    if (!(paths && SHOWS_INPUT.has(entry.name))) {
      position = Math.max(position ?? 0, result.position);
    }
    if (result.notices) {
      notices = result.notices;
      seen.push(...notices.unseen.filter(({ seq }) => !seen.some((one) => one.seq === seq)));
    }
    const data = brief(entry, result.data, paths);
    return !entry.write && isList(result.data) ? fits(data) : data;
  };

  for (const [index, step] of steps.entries()) {
    const { entry, input } = step;
    const log: StepRecord = { ...options.log[index], operation: entry.name, input };
    options.log[index] = log;
    const started = performance.now();
    try {
      results.push(await run(step, log));
      done += 1;
    } catch (error) {
      log.error = failure(error);
      if (error instanceof SignalError) {
        results.push({ error: compact(error.toJSON()) });
        if (error.code === "invalid_input") wrong ??= entry;
      } else {
        options.onerror(error);
        const message = tr("服务内部错误", "Internal server error");
        results.push({ error: { code: "internal_error", message } });
      }
      // 查询互不影响；写操作往往依赖前面的，出错就停。
      if (entry.write) break;
    } finally {
      log.ms = performance.now() - started;
      log.chars = JSON.stringify(results[index] ?? null).length;
    }
  }
  for (const log of options.log.slice(results.length)) log.skipped = true;
  // 只取了部分字段时，另读一次没有越过未读输入的位置。
  if (position === undefined && done > 0) {
    ({ position, unread } = await service.query(actor, "member.me", {}));
  }

  const skipped = steps.length - results.length;
  const body = {
    results,
    ...(skipped > 0 && { skipped }),
    ...(position !== undefined && { position, unread }),
    ...(notices &&
      (seen.length || notices.unmetDependencies.length) && {
        notices: compact({ unseen: seen, unmetDependencies: notices.unmetDependencies }),
      }),
  };
  return {
    content: [
      { type: "text", text: JSON.stringify(body) },
      ...(wrong ? [{ type: "text" as const, text: usage([wrong], options.localFiles) }] : []),
      ...attached,
    ],
    structuredContent: JSON.parse(JSON.stringify(body)),
    ...(done < steps.length && { isError: true }),
  };
}

/** 整次调用没有执行时的报错。 */
export function refusal(error: SignalError, localFiles: boolean, steps: number): CallToolResult {
  const entry = about.get(error);
  const index = positionOf(error);
  const notice =
    steps > 1 &&
    index !== undefined &&
    tr(
      `第 ${index + 1} 步写错，整次调用都没有执行。改好后重发全部步骤。`,
      `Step ${index + 1} is wrong, so none of this call ran. Fix it and send every step again.`,
    );
  return {
    content: [
      { type: "text", text: JSON.stringify(error) },
      ...(entry ? [{ type: "text" as const, text: usage([entry], localFiles) }] : []),
      ...(notice ? [{ type: "text" as const, text: notice }] : []),
    ],
    isError: true,
  };
}
