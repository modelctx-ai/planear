import { z } from "zod";
import { FilterCondition } from "./filter.ts";
import {
  ClaimEndReason,
  Delivery,
  DependencyCondition,
  Phase,
  ResultValue,
  Review,
  SessionRef,
  Timestamp,
  UnseenInput,
} from "./types.ts";

const Holder = z.object({
  claimId: z.string(),
  session: SessionRef,
  startedAt: Timestamp,
  mine: z.boolean(),
});
const BlockingQuestion = z.object({ id: z.string(), body: z.string() });
const InputIssue = z.object({ path: z.string(), message: z.string() });
const none = z.object({});

/** 每个错误码附带的事实。错误码的含义以 docs/operations.md 为准。 */
export const ErrorFacts = {
  already_claimed: z.object({ holder: Holder }),
  assigned_to_other: z.object({ assigneeId: z.string() }),
  blocked: z.object({
    conditions: z.array(DependencyCondition),
    questions: z.array(BlockingQuestion),
  }),
  claim_lost: z.object({
    claimId: z.string(),
    reason: ClaimEndReason.nullable(),
    note: z.string().nullable(),
    endedAt: Timestamp.nullable(),
    holder: Holder.nullable(),
  }),
  unseen_changes: z.object({ unseen: z.array(UnseenInput), position: z.number().int() }),
  question_open: z.object({ questions: z.array(BlockingQuestion) }),
  question_closed: z.object({ state: z.enum(["answered", "withdrawn"]) }),
  delivery_closed: z.object({ state: Delivery.shape.state, review: Review.nullable() }),
  self_review: none,
  human_required: z.object({ reviewer: z.string().optional() }),
  version_conflict: z.object({
    version: z.number().int().optional().describe("当前版本"),
    changedFields: z.array(z.string()).optional(),
    current: z.unknown().describe("当前内容"),
  }),
  invalid_phase: z.object({
    phase: Phase,
    allowed: z.array(Phase).optional(),
    requested: Phase.optional(),
    archived: z.boolean().optional(),
  }),
  not_found: z.object({
    ref: z.string().optional(),
    path: z.string().optional().describe("筛选中的位置"),
    condition: FilterCondition.optional(),
    missing: z.array(z.string()).optional(),
  }),
  not_allowed: z.object({ ownerId: z.string().optional() }),
  invalid_input: z.object({
    issues: z.array(InputIssue).optional().describe("未通过校验的参数"),
    path: z.string().optional().describe("筛选中的位置"),
    condition: FilterCondition.optional(),
    refs: z.array(z.string()).optional().describe("造成冲突的已有对象"),
    candidates: z.array(z.string()).optional().describe("可以改用的值"),
    current: ResultValue.optional().describe("不能改写的已有值"),
    position: z.number().int().optional().describe("最新位置"),
  }),
  dependency_cycle: z.object({ path: z.array(z.string()) }),
  idempotency_conflict: z.object({ key: z.string() }),
} as const satisfies Record<string, z.ZodObject>;

export type ErrorCode = keyof typeof ErrorFacts;
export type FactsOf<C extends ErrorCode> = z.infer<(typeof ErrorFacts)[C]>;
export const ERROR_CODES = Object.keys(ErrorFacts) as ErrorCode[];

/** 接口返回的业务拒绝，按 code 区分 facts。 */
export type Failure = {
  [C in ErrorCode]: { code: C; message: string; facts: FactsOf<C> };
}[ErrorCode];

type FactsArgument<C extends ErrorCode> =
  Record<never, never> extends FactsOf<C> ? [facts?: FactsOf<C>] : [facts: FactsOf<C>];

/** 业务拒绝。facts 携带当前事实，调用方不必再查一次。被拒绝的操作不写入任何数据。 */
export class PlanearError<C extends ErrorCode = ErrorCode> extends Error {
  readonly code: C;
  readonly facts: FactsOf<C>;

  constructor(code: C, message: string, ...[facts]: FactsArgument<C>) {
    super(message);
    this.name = "PlanearError";
    this.code = code;
    this.facts = facts ?? ({} as FactsOf<C>);
  }

  toJSON() {
    return { code: this.code, message: this.message, facts: this.facts };
  }

  is<K extends ErrorCode>(code: K): this is PlanearError<K> {
    return (this.code as ErrorCode) === code;
  }
}
