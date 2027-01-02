import {
  type CallRecord,
  type RecordCall,
  type SignalService,
  type StepRecord,
  TRACE_DAYS,
} from "../contract/index.ts";
import type { Db } from "../db/open.ts";
import { namesOnly, safeInput, safeMessage, safeText } from "./redact.ts";
import { findIssue } from "./refs.ts";
import { newId } from "./tx.ts";

const FLUSH_MS = 300;
const QUEUE = 2000;
const MAX_CALLS = 50_000;
const PRUNE = 5000;
const STEP_CHARS = 2000;
const CALL_CHARS = 10_000;

export interface Traces {
  record: RecordCall;
  /** 写完已收到的记录。 */
  flush(): Promise<void>;
  /** 清理过期和超量的记录，每次最多几千条。 */
  prune(): Promise<void>;
}

interface Step {
  row: {
    operation: string;
    input: string;
    selected: string | null;
    error_code: string | null;
    error_message: string | null;
    skipped: number;
    ms: number | null;
    chars: number | null;
  };
  issueId: string | undefined;
  /** 返回里看不出时，按入参中写的任务查。 */
  issueRef: string | undefined;
}
type Call = Omit<CallRecord, "steps"> & { steps: Step[] };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** 返回的是任务，或属于某条任务的对象时，那条任务的 ID。 */
function issueOf(result: unknown): string | undefined {
  if (!isObject(result)) return undefined;
  for (const one of [result, ...Object.values(result)]) {
    if (!isObject(one)) continue;
    if (typeof one.identifier === "string" && typeof one.id === "string") return one.id;
    if (typeof one.issueId === "string") return one.issueId;
  }
  return undefined;
}

/** 草稿和私有视图只有本人能看，轨迹人人可看，因此只留字段名。旧工具名把点写成下划线。 */
const isPrivate = (operation: string) =>
  /^(draft|view|project_view)[._](save|create|update)$/.test(operation);

function toStep(step: StepRecord, budget: number): Step {
  const { operation, input = {}, select, error, skipped = false, ms, chars, result } = step;
  const hidden = isPrivate(operation);
  const kept =
    operation === "file.create" && isObject(input) && typeof input.data === "string"
      ? { ...input, data: `… (${input.data.length})` }
      : input;
  // 查看轨迹不算在做那条任务。
  const own = !operation.startsWith("trace.");
  const issue = isObject(input) ? input.issue : undefined;
  return {
    row: {
      operation: safeText(operation),
      input: JSON.stringify(hidden ? namesOnly(kept) : safeInput(kept, budget)),
      selected: select ? JSON.stringify(safeInput(select, budget)) : null,
      error_code: error?.code ?? null,
      error_message: error ? safeMessage(error.message) : null,
      skipped: Number(skipped),
      ms: ms === undefined ? null : Math.round(ms),
      chars: chars ?? null,
    },
    issueId: own ? issueOf(result) : undefined,
    issueRef: own && typeof issue === "string" ? issue : undefined,
  };
}

/** 记录 Agent 发来的调用。决定与上限见 docs/design/traces.md。 */
export function createTraces(
  db: Db,
  { now = () => new Date(), onerror = console.error as (error: unknown) => void } = {},
): Traces {
  const queue: Call[] = [];
  let timer: NodeJS.Timeout | undefined;
  let running = Promise.resolve();

  async function writeCall(trx: Db, seq: number, call: Call) {
    const { caller, client, tool, steps } = call;
    const at = call.at.toISOString();
    const failures = steps.filter(({ row }) => row.error_code !== null).length;
    const { id } = await trx
      .insertInto("trace")
      .values({
        id: newId("trc"),
        member_id: caller.memberId,
        session_key: safeText(caller.session?.key ?? ""),
        name: caller.session?.name ? safeText(caller.session.name) : null,
        client: client ? safeText(client) : null,
        started_at: at,
        last_at: at,
        calls: 1,
        failures,
        chars: call.chars,
      })
      .onConflict((c) =>
        c.columns(["member_id", "session_key"]).doUpdateSet((eb) => ({
          name: eb.fn.coalesce("excluded.name", "trace.name"),
          client: eb.fn.coalesce("trace.client", "excluded.client"),
          last_at: at,
          calls: eb("trace.calls", "+", 1),
          failures: eb("trace.failures", "+", failures),
          chars: eb("trace.chars", "+", call.chars),
        })),
      )
      .returning("id")
      .executeTakeFirstOrThrow();
    await trx
      .insertInto("trace_call")
      .values({ seq, trace_id: id, tool, at, ms: Math.round(call.ms), chars: call.chars })
      .execute();
    const rows = [];
    for (const [position, { row, issueId, issueRef }] of steps.entries()) {
      const named = !issueId && issueRef ? await findIssue(trx, issueRef).catch(() => null) : null;
      rows.push({ ...row, call_seq: seq, position, issue_id: issueId ?? named?.id ?? null });
    }
    await trx.insertInto("trace_step").values(rows).execute();
  }

  async function write() {
    const calls = queue.splice(0);
    if (!calls.length) return;
    await db.transaction().execute(async (trx) => {
      const last = await trx
        .selectFrom("trace_call")
        .select((eb) => eb.fn.max("seq").as("seq"))
        .executeTakeFirst();
      let seq = Number(last?.seq ?? 0);
      for (const call of calls) await writeCall(trx, ++seq, call);
    });
  }

  function flush() {
    clearTimeout(timer);
    timer = undefined;
    running = running.then(write).catch(onerror);
    return running;
  }

  return {
    record(call) {
      if (call.caller.kind !== "agent" || queue.length >= QUEUE) return;
      try {
        const budget = Math.min(STEP_CHARS, CALL_CHARS / call.steps.length);
        queue.push({
          ...call,
          tool: safeText(call.tool),
          steps: call.steps.map((step) => toStep(step, budget)),
        });
        timer ??= setTimeout(flush, FLUSH_MS).unref();
      } catch (error) {
        onerror(error);
      }
    },
    flush,
    async prune() {
      const oldest = new Date(now().getTime() - TRACE_DAYS * 86_400_000).toISOString();
      const last = await db
        .selectFrom("trace_call")
        .select((eb) => eb.fn.max("seq").as("seq"))
        .executeTakeFirst();
      const expired = await db
        .selectFrom("trace_call")
        .select("seq")
        .where((eb) =>
          eb.or([eb("at", "<", oldest), eb("seq", "<=", Number(last?.seq ?? 0) - MAX_CALLS)]),
        )
        .orderBy("seq")
        .limit(PRUNE)
        .execute();
      const end = expired.at(-1)?.seq;
      if (end === undefined) return;
      await db.transaction().execute(async (trx) => {
        await trx.deleteFrom("trace_call").where("seq", "<=", end).execute();
        await trx
          .deleteFrom("trace")
          .where((eb) =>
            eb.not(
              eb.exists(
                eb
                  .selectFrom("trace_call")
                  .select("trace_call.seq")
                  .whereRef("trace_call.trace_id", "=", "trace.id"),
              ),
            ),
          )
          .execute();
      });
    },
  };
}

/** 读轨迹前先写完手头的，Agent 才能立即看到自己刚做的事。反馈要带上刚做的事，同样如此。 */
export const withTraces = (service: SignalService, traces: Traces): SignalService => ({
  async execute(actor, name, input, options) {
    if (name === "feedback.submit") await traces.flush();
    return service.execute(actor, name, input, options);
  },
  async query(actor, name, input) {
    if (name.startsWith("trace.")) await traces.flush();
    return service.query(actor, name, input);
  },
});
