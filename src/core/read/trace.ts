import { sql } from "kysely";
import {
  type OperationUsage,
  queries,
  SignalError,
  type Trace,
  type TraceCall,
  type TraceFailure,
} from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import type { Db } from "../../db/open.ts";
import { decodeCursor, encodeCursor, olderThan } from "../cursor.ts";
import { required, unique } from "../lookup.ts";
import { findIssue, findMember } from "../refs.ts";
import type { Row } from "../tx.ts";
import type { Readers } from "./context.ts";
import { loadIssueRefs } from "./issue-ref.ts";
import { membersById } from "./member.ts";

/** 写成轨迹 ID 或会话标识。标识相同的取最近的一个。 */
async function findTrace(db: Db, ref: string): Promise<string> {
  const row = await db
    .selectFrom("trace")
    .select("id")
    .where((eb) => eb.or([eb("id", "=", ref), eb("session_key", "=", ref)]))
    .orderBy("last_at", "desc")
    .limit(1)
    .executeTakeFirst();
  if (!row)
    throw new SignalError("not_found", tr(`没有轨迹：${ref}`, `Trace not found: ${ref}`), { ref });
  return row.id;
}

async function toTraces(db: Db, rows: Row<"trace">[]): Promise<Trace[]> {
  if (!rows.length) return [];
  const members = await membersById(
    db,
    rows.map((t) => t.member_id),
  );
  const touched = await db
    .selectFrom("trace_step")
    .innerJoin("trace_call", "trace_call.seq", "trace_step.call_seq")
    .select(["trace_call.trace_id", "trace_step.issue_id"])
    .where("trace_step.issue_id", "is not", null)
    .where(
      "trace_call.trace_id",
      "in",
      rows.map((t) => t.id),
    )
    .groupBy(["trace_call.trace_id", "trace_step.issue_id"])
    .orderBy((eb) => eb.fn.min("trace_call.seq"))
    .execute();
  const issues = new Map(
    (
      await loadIssueRefs(
        db,
        touched.map((t) => t.issue_id),
      )
    ).map((issue) => [issue.id, issue]),
  );
  return rows.map((t) => ({
    id: t.id,
    member: required(members, t.member_id),
    session: t.session_key || null,
    name: t.name,
    client: t.client,
    startedAt: t.started_at,
    lastAt: t.last_at,
    calls: t.calls,
    failures: t.failures,
    chars: t.chars,
    issues: touched.flatMap(({ trace_id, issue_id }) => {
      const issue = trace_id === t.id && issue_id ? issues.get(issue_id) : undefined;
      return issue ? [{ identifier: issue.identifier, title: issue.title }] : [];
    }),
  }));
}

async function toCalls(db: Db, rows: Row<"trace_call">[]): Promise<TraceCall[]> {
  if (!rows.length) return [];
  const steps = await db
    .selectFrom("trace_step")
    .selectAll()
    .where(
      "call_seq",
      "in",
      rows.map((c) => c.seq),
    )
    .orderBy("position")
    .execute();
  const issues = await loadIssueRefs(db, unique(steps.map((s) => s.issue_id)));
  const identifiers = new Map(issues.map((issue) => [issue.id, issue.identifier]));
  const byCall = Map.groupBy(steps, (step) => step.call_seq);
  return rows.map((c) => ({
    seq: c.seq,
    trace: c.trace_id,
    tool: c.tool,
    at: c.at,
    ms: c.ms,
    chars: c.chars,
    steps: (byCall.get(c.seq) ?? []).map((s) => ({
      operation: s.operation,
      input: JSON.parse(s.input),
      select: s.selected === null ? null : JSON.parse(s.selected),
      issue: (s.issue_id && identifiers.get(s.issue_id)) || null,
      error: s.error_code === null ? null : { code: s.error_code, message: s.error_message ?? "" },
      skipped: s.skipped === 1,
      ms: s.ms,
      chars: s.chars,
    })),
  }));
}

/** 写错参数时说明各不相同，分开列才看得出错在哪；其他错误的说明里只有编号不同。 */
const kindOf = ({
  operation,
  code,
  message,
}: Pick<TraceFailure, "operation" | "code" | "message">) =>
  JSON.stringify([operation, code, code === "invalid_input" ? message : ""]);

const FAILURES = 100;
const isQuery = (operation: string) =>
  operation === "signal_find" || Object.hasOwn(queries, operation);

export const traceReaders: Readers<"trace.list" | "trace.calls" | "trace.stats"> = {
  "trace.list": async ({ db, me }, args) => {
    let query = db
      .selectFrom("trace")
      .selectAll()
      .orderBy("last_at", "desc")
      .orderBy("id", "desc")
      .limit(args.limit + 1);
    if (args.trace) query = query.where("id", "=", await findTrace(db, args.trace));
    if (args.member)
      query = query.where("member_id", "=", (await findMember(db, args.member, me)).id);
    if (args.issue) {
      const { id } = await findIssue(db, args.issue);
      const touching = db
        .selectFrom("trace_step")
        .innerJoin("trace_call", "trace_call.seq", "trace_step.call_seq")
        .select("trace_call.trace_id")
        .where("trace_step.issue_id", "=", id);
      query = query.where("id", "in", touching);
    }
    if (args.cursor) query = query.where(olderThan("last_at", args.cursor));
    const rows = await query.execute();
    const shown = rows.slice(0, args.limit);
    const last = rows.length > args.limit ? shown.at(-1) : undefined;
    return {
      items: await toTraces(db, shown),
      nextCursor: last ? encodeCursor([last.last_at, last.id]) : null,
    };
  },

  "trace.calls": async ({ db }, args) => {
    let steps = db.selectFrom("trace_step").select("call_seq");
    if (args.issue) steps = steps.where("issue_id", "=", (await findIssue(db, args.issue)).id);
    if (args.operation) steps = steps.where("operation", "=", args.operation);
    if (args.code) steps = steps.where("error_code", "=", args.code);
    if (args.failed) steps = steps.where("error_code", "is not", null);
    const byStep = args.issue || args.operation || args.code || args.failed;

    let query = db
      .selectFrom("trace_call")
      .selectAll()
      .orderBy("seq", args.newestFirst ? "desc" : "asc")
      .limit(args.limit + 1);
    if (args.trace) query = query.where("trace_id", "=", await findTrace(db, args.trace));
    if (byStep) query = query.where("seq", "in", steps);
    if (args.cursor) {
      const [seq] = decodeCursor(args.cursor, ["number"]);
      query = query.where("seq", args.newestFirst ? "<" : ">", Number(seq));
    }
    const rows = await query.execute();
    const shown = rows.slice(0, args.limit);
    const last = rows.length > args.limit ? shown.at(-1) : undefined;
    return { items: await toCalls(db, shown), nextCursor: last ? encodeCursor([last.seq]) : null };
  },

  "trace.stats": async ({ db, me, now }, args) => {
    const since = new Date(now.getTime() - args.days * 86_400_000).toISOString();
    let steps = db
      .selectFrom("trace_step")
      .innerJoin("trace_call", "trace_call.seq", "trace_step.call_seq")
      .innerJoin("trace", "trace.id", "trace_call.trace_id")
      .where("trace_call.at", ">=", since);
    if (args.trace) steps = steps.where("trace.id", "=", await findTrace(db, args.trace));
    if (args.member)
      steps = steps.where("trace.member_id", "=", (await findMember(db, args.member, me)).id);
    if (args.issue)
      steps = steps.where("trace_step.issue_id", "=", (await findIssue(db, args.issue)).id);
    const ran = steps.where("trace_step.skipped", "=", 0);

    const totals = await steps
      .select((eb) => [
        eb.fn.count("trace.id").distinct().as("traces"),
        eb.fn.count("trace_call.seq").distinct().as("calls"),
      ])
      .executeTakeFirstOrThrow();
    const used = await ran
      .select((eb) => [
        "trace_step.operation",
        eb.fn.countAll().as("count"),
        eb.fn.count("trace_step.error_code").as("failures"),
        eb.fn.sum("trace_step.chars").as("chars"),
        eb.fn.avg("trace_step.chars").as("averageChars"),
        eb.fn.max("trace_step.chars").as("maxChars"),
        eb.fn.avg("trace_step.ms").as("averageMs"),
      ])
      .groupBy("trace_step.operation")
      .execute();
    const repeated = await ran
      .select((eb) => ["trace_step.operation", eb.fn.countAll().as("count")])
      .groupBy(["trace.id", "trace_step.operation", "trace_step.input", "trace_step.selected"])
      .having(sql<number>`count(*)`, ">", 1)
      .execute();
    const failed = await ran
      .select(["trace_step.operation", "trace_step.error_code", "trace_step.error_message"])
      .select(["trace_call.at", "trace.id as trace"])
      .where("trace_step.error_code", "is not", null)
      .orderBy("trace_call.seq", "desc")
      .execute();

    const repeats = new Map<string, number>();
    for (const { operation, count } of repeated) {
      if (isQuery(operation))
        repeats.set(operation, (repeats.get(operation) ?? 0) + Number(count) - 1);
    }
    const kinds = Map.groupBy(
      failed.map((f) => ({
        operation: f.operation,
        code: f.error_code ?? "",
        message: f.error_message ?? "",
        at: f.at,
        trace: f.trace,
      })),
      kindOf,
    );
    const round = (value: unknown) => Math.round(Number(value ?? 0));
    return {
      traces: Number(totals.traces),
      calls: Number(totals.calls),
      operations: used
        .map(
          (o): OperationUsage => ({
            operation: o.operation,
            count: Number(o.count),
            failures: Number(o.failures),
            repeats: repeats.get(o.operation) ?? 0,
            chars: round(o.chars),
            averageChars: round(o.averageChars),
            maxChars: round(o.maxChars),
            averageMs: round(o.averageMs),
          }),
        )
        .sort((a, b) => b.chars - a.chars || b.count - a.count),
      failures: [...kinds.values()]
        .map((all): TraceFailure => {
          const [latest] = all as [(typeof all)[number]];
          return {
            operation: latest.operation,
            code: latest.code,
            message: latest.message,
            count: all.length,
            traces: new Set(all.map((f) => f.trace)).size,
            lastAt: latest.at,
          };
        })
        .sort((a, b) => b.count - a.count || (a.lastAt < b.lastAt ? 1 : -1))
        .slice(0, FAILURES),
    };
  },
};
