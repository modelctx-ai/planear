import { z } from "zod";
import { MemberKind, Phase, Priority } from "./types.ts";

const ids = z.array(z.string()).min(1);
const dateRange = {
  from: z.string().optional().describe("含当日，YYYY-MM-DD"),
  to: z.string().optional().describe("含当日，YYYY-MM-DD"),
};

/** 单个条件。语义见 docs/views.md 第 2 节。引用可用 ID，也可用项目短码、@handle、Issue 编号。 */
export const FilterCondition = z.union([
  z.object({ field: z.literal("project"), op: z.enum(["in", "not_in"]), values: ids }),
  z.object({
    field: z.literal("phase"),
    op: z.enum(["in", "not_in"]),
    values: z.array(Phase).min(1),
  }),
  z.object({ field: z.literal("status"), op: z.enum(["in", "not_in"]), values: ids }),
  z.object({
    field: z.literal("priority"),
    op: z.enum(["in", "not_in"]),
    values: z.array(Priority).min(1),
  }),
  z.object({
    field: z.enum(["creator", "assignee", "claimant"]),
    op: z.enum(["in", "not_in"]),
    values: ids.describe('成员引用，"me" 为当前用户'),
  }),
  z.object({ field: z.literal("claimant_session"), op: z.literal("in"), values: ids }),
  z.object({
    field: z.enum(["creator_kind", "assignee_kind"]),
    op: z.literal("is"),
    value: MemberKind,
  }),
  z.object({ field: z.literal("assignee"), op: z.enum(["empty", "not_empty"]) }),
  z.object({ field: z.literal("label"), op: z.enum(["any", "all", "none"]), values: ids }),
  z.object({ field: z.literal("label"), op: z.literal("empty") }),
  z.object({ field: z.literal("label_group"), op: z.literal("empty"), value: z.string() }),
  z.object({ field: z.literal("parent"), op: z.literal("in"), values: ids }),
  z.object({
    field: z.enum([
      "top_level",
      "sub_issue",
      "leaf",
      "has_upstream",
      "dependencies_satisfied",
      "blocked",
      "claimable",
      "unattended",
      "open_question",
      "pending_review",
      "stalled",
    ]),
    op: z.literal("is"),
    value: z.boolean(),
  }),
  z.object({
    field: z.literal("question_addressee"),
    op: z.literal("in"),
    values: ids.describe('有未答复提问且答复对象为其中之一，"me" 为当前用户'),
  }),
  z.object({
    field: z.enum(["created", "updated", "due"]),
    op: z.literal("between"),
    ...dateRange,
  }),
  z.object({ field: z.literal("due"), op: z.literal("empty") }),
  z.object({ field: z.literal("archived"), op: z.literal("is"), value: z.enum(["only", "all"]) }),
  z.object({ field: z.literal("text"), op: z.literal("matches"), value: z.string().min(1) }),
]);
export type FilterCondition = z.infer<typeof FilterCondition>;

export type Filter = FilterCondition | { all: Filter[] } | { any: Filter[] };

/** 可嵌套的条件组。默认排除归档，除非条件里出现 archived。 */
export const Filter: z.ZodType<Filter> = z.lazy(() =>
  z.union([
    FilterCondition,
    z.object({ all: z.array(Filter) }).strict(),
    z.object({ any: z.array(Filter).min(1) }).strict(),
  ]),
);

export const Sort = z.object({
  field: z.enum(["priority", "updated", "created", "due", "identifier"]),
  direction: z.enum(["asc", "desc"]),
});
export type Sort = z.infer<typeof Sort>;
