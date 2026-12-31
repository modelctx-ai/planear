import type { ReviewMode } from "../contract/index.ts";

const strictness: Record<ReviewMode, number> = { none: 0, peer: 1, human: 2 };
export const isLooser = (a: ReviewMode, b: ReviewMode) => strictness[a] < strictness[b];

/** Agent 设置的覆盖值只能更严格，即使项目默认值后来收紧也不会低于它。 */
export function effectiveReviewMode(issue: {
  review_mode: ReviewMode | null;
  review_mode_by_human: number;
  default_review_mode: ReviewMode;
}): ReviewMode {
  const { review_mode: override, default_review_mode: fallback } = issue;
  if (!override) return fallback;
  return !issue.review_mode_by_human && isLooser(override, fallback) ? fallback : override;
}
