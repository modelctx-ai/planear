/** 错误码以 docs/operations.md 为准。GraphQL 与 MCP 原样返回 code、message、facts。 */
export const ERROR_CODES = [
  "already_claimed",
  "assigned_to_other",
  "blocked",
  "claim_lost",
  "unseen_changes",
  "question_open",
  "question_closed",
  "delivery_closed",
  "self_review",
  "human_required",
  "version_conflict",
  "invalid_phase",
  "not_found",
  "not_allowed",
  "invalid_input",
  "dependency_cycle",
  "idempotency_conflict",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

/** 业务拒绝。facts 携带当前事实，调用方不必再查一次。被拒绝的操作不写入任何数据。 */
export class PlanearError extends Error {
  readonly code: ErrorCode;
  readonly facts: Record<string, unknown>;

  constructor(code: ErrorCode, message: string, facts: Record<string, unknown> = {}) {
    super(message);
    this.name = "PlanearError";
    this.code = code;
    this.facts = facts;
  }

  toJSON() {
    return { code: this.code, message: this.message, facts: this.facts };
  }
}
