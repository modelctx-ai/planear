import { z } from "zod";
import { type Definition, define, IssueKey, MemberKey, page, text } from "./define.ts";
import { tr } from "./locale.ts";
import { MemberRef, Timestamp } from "./types.ts";

/** 保留天数，也是汇总能回看的上限。 */
export const TRACE_DAYS = 30;

const count = z.number().int();
const chars = count.describe(tr("返回的字符数", "Characters returned"));

export const Trace = z.object({
  id: z.string(),
  member: MemberRef,
  session: z
    .string()
    .nullable()
    .describe(
      tr(
        "客户端提供的会话标识。为空表示调用没有说明会话",
        "Session key provided by the client. Null when the calls did not state one",
      ),
    ),
  name: z.string().nullable(),
  client: z.string().nullable().describe(tr("客户端名称与版本", "Client name and version")),
  startedAt: Timestamp,
  lastAt: Timestamp,
  calls: count,
  failures: count.describe(tr("出错的步数", "Steps that failed")),
  chars,
  issues: z.array(z.object({ identifier: z.string(), title: z.string() })),
});
export type Trace = z.infer<typeof Trace>;

export const TraceStep = z.object({
  operation: z
    .string()
    .describe(
      tr("照 Agent 写的记，可能并不存在", "As the agent wrote it, so it may not be a real one"),
    ),
  input: z
    .unknown()
    .describe(tr("长文字已截短，密钥已隐去", "Long text is shortened and secrets are removed")),
  select: z.array(z.string()).nullable(),
  issue: z.string().nullable().describe(tr("涉及的任务编号", "Identifier of the issue involved")),
  error: z.object({ code: z.string(), message: z.string() }).nullable(),
  skipped: z
    .boolean()
    .describe(tr("因其他步骤出错而没有执行", "Not run because another step failed")),
  ms: count.nullable(),
  chars: chars.nullable(),
});
export type TraceStep = z.infer<typeof TraceStep>;

export const TraceCall = z.object({
  seq: count,
  trace: z.string(),
  tool: z.string(),
  at: Timestamp,
  ms: count,
  chars,
  steps: z.array(TraceStep),
});
export type TraceCall = z.infer<typeof TraceCall>;

export const OperationUsage = z.object({
  operation: z.string(),
  count,
  failures: count,
  repeats: count.describe(
    tr(
      "同一会话里一模一样的查询，第二次起计数",
      "Identical queries within a session, counted from the second one",
    ),
  ),
  chars,
  averageChars: count,
  maxChars: count,
  averageMs: count,
});
export type OperationUsage = z.infer<typeof OperationUsage>;

export const TraceFailure = z.object({
  operation: z.string(),
  code: z.string(),
  message: z.string().describe(tr("最近一次的说明", "Message of the latest one")),
  count,
  traces: count.describe(tr("出现在几个会话", "Number of sessions it happened in")),
  lastAt: Timestamp,
});
export type TraceFailure = z.infer<typeof TraceFailure>;

const TraceKey = text.describe(tr("轨迹 ID 或会话标识", "Trace ID or session key"));

export const traceQueries = {
  "trace.list": define(
    tr(
      "Agent 会话的操作轨迹，由近到远，用于复盘和优化 Agent 怎样使用 Signal",
      "List traces of agent sessions, newest first, to review and improve how agents use Signal",
    ),
    z.object({
      trace: TraceKey.optional(),
      member: MemberKey.optional(),
      issue: IssueKey.optional(),
      limit: page.limit,
      cursor: page.cursor,
    }),
    z.object({ items: z.array(Trace), nextCursor: z.string().nullable() }),
  ),

  "trace.calls": define(
    tr(
      "按时间读轨迹中的每次调用：操作、入参、错误、耗时和返回大小，不含返回内容",
      "Read the calls of a trace in order: operations, input, errors, time and response size, without the responses",
    ),
    z.object({
      trace: TraceKey.optional(),
      issue: IssueKey.optional(),
      operation: text.optional(),
      code: text.optional().describe(tr("只看这个错误码", "Only this error code")),
      failed: z.boolean().default(false).describe(tr("只看出错的", "Only calls that failed")),
      newestFirst: z.boolean().default(false),
      limit: page.limit,
      cursor: page.cursor,
    }),
    z.object({ items: z.array(TraceCall), nextCursor: z.string().nullable() }),
  ),

  "trace.stats": define(
    tr(
      "汇总各操作的次数、出错、重复查询、返回大小和耗时，找出 Agent 绕路的地方",
      "Summarize operations by count, failures, repeated queries, response size and time, to find where agents waste effort",
    ),
    z.object({
      days: z.number().int().min(1).max(TRACE_DAYS).default(7),
      trace: TraceKey.optional(),
      member: MemberKey.optional(),
      issue: IssueKey.optional(),
    }),
    z.object({
      traces: count,
      calls: count,
      operations: z.array(OperationUsage).describe(tr("返回字符多的在前", "Most characters first")),
      failures: z.array(TraceFailure).describe(tr("最多 100 种", "At most 100 kinds")),
    }),
  ),
} as const satisfies Record<string, Definition>;
