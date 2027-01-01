import { z } from "zod";
import { FilterCondition } from "./filter.ts";
import { tr } from "./locale.ts";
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
    version: z.number().int().optional().describe(tr("当前版本", "Current version")),
    changedFields: z.array(z.string()).optional(),
    current: z.unknown().describe(tr("当前内容", "Current content")),
  }),
  invalid_phase: z.object({
    phase: Phase,
    allowed: z.array(Phase).optional(),
    requested: Phase.optional(),
    archived: z.boolean().optional(),
  }),
  not_found: z.object({
    ref: z.string().optional(),
    path: z.string().optional().describe(tr("筛选中的位置", "Position in the filter")),
    condition: FilterCondition.optional(),
    missing: z.array(z.string()).optional(),
  }),
  ambiguous_project: z.object({
    candidates: z
      .array(z.object({ key: z.string(), name: z.string() }))
      .describe(tr("绑定了同一仓库的项目", "Projects linked to the same repository")),
  }),
  not_allowed: z.object({ ownerId: z.string().optional() }),
  invalid_input: z.object({
    issues: z
      .array(InputIssue)
      .optional()
      .describe(tr("未通过校验的参数", "Parameters that failed validation")),
    path: z.string().optional().describe(tr("筛选中的位置", "Position in the filter")),
    condition: FilterCondition.optional(),
    refs: z
      .array(z.string())
      .optional()
      .describe(tr("造成冲突的已有对象", "Existing objects that cause the conflict")),
    candidates: z
      .array(z.string())
      .optional()
      .describe(tr("可以改用的值", "Values you can use instead")),
    current: ResultValue.optional().describe(
      tr("不能改写的已有值", "Existing value that cannot be overwritten"),
    ),
    position: z.number().int().optional().describe(tr("最新位置", "Latest position")),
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
export class SignalError<C extends ErrorCode = ErrorCode> extends Error {
  readonly code: C;
  readonly facts: FactsOf<C>;

  constructor(code: C, message: string, ...[facts]: FactsArgument<C>) {
    super(message);
    this.name = "SignalError";
    this.code = code;
    this.facts = facts ?? ({} as FactsOf<C>);
  }

  toJSON() {
    return { code: this.code, message: this.message, facts: this.facts };
  }

  is<K extends ErrorCode>(code: K): this is SignalError<K> {
    return (this.code as ErrorCode) === code;
  }
}

export type InputIssue = z.infer<typeof InputIssue>;
/** 参数未通过校验。hints 接在各项问题之后。 */
export const invalidInput = (issues: InputIssue[], hints: string[] = []) =>
  new SignalError(
    "invalid_input",
    [
      ...issues.map((i) => (i.path ? `${i.path}${tr("：", ": ")}${i.message}` : i.message)),
      ...hints,
    ].join(tr("；", "; ")),
    { issues },
  );
