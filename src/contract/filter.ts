import { z } from "zod";
import { MemberKind, Phase, Priority } from "./types.ts";

const ids = z.array(z.string()).min(1);
const members = ids.describe('成员 ID、@handle，或 "me"');
const labels = ids.describe("标签 ID、标签组/标签名，或未分组的标签名");
const RELATIVE_DAY = /^today(?:([+-]\d{1,4}))?$/;
/** 相对今天的天数，固定日期返回 null。 */
export function relativeDays(day: string): number | null {
  const match = RELATIVE_DAY.exec(day);
  return match && Number(match[1] ?? 0);
}
const day = z
  .string()
  .refine((value) => relativeDays(value) !== null || z.iso.date().safeParse(value).success, {
    error: "日期须写成 YYYY-MM-DD、today、today-7 或 today+7",
  })
  .optional()
  .describe("含当日。YYYY-MM-DD，或 today、today-7、today+7，查询时按当天代入");
const dateRange = { from: day, to: day };

/** 单个条件。语义见 docs/views.md 第 2 节。引用可用 ID，也可用项目短码、@handle、Issue 编号、
 * WEB/状态名、WEB/里程碑名、标签组/标签名、团队短码、FE/周期编号、@handle/会话标识。 */
export const FilterCondition = z.union([
  z.strictObject({
    field: z.literal("project"),
    op: z.enum(["in", "not_in"]),
    values: ids.describe("项目 ID 或短码，如 WEB"),
  }),
  z.strictObject({
    field: z.literal("phase"),
    op: z.enum(["in", "not_in"]),
    values: z.array(Phase).min(1),
  }),
  z.strictObject({
    field: z.enum(["status", "team"]),
    op: z.enum(["in", "not_in"]),
    values: ids.describe("ID；状态也可写 WEB/状态名，团队也可写短码"),
  }),
  z.strictObject({
    field: z.literal("cycle"),
    op: z.enum(["in", "not_in"]),
    values: ids.describe('周期 ID、FE/编号，或 "current"（各团队的当前周期）'),
  }),
  z.strictObject({
    field: z.literal("milestone"),
    op: z.enum(["in", "not_in"]),
    values: ids.describe("里程碑 ID 或 WEB/里程碑名"),
  }),
  z.strictObject({ field: z.enum(["cycle", "milestone"]), op: z.literal("empty") }),
  z.strictObject({
    field: z.literal("project_label").describe("所属项目的标签"),
    op: z.enum(["any", "none"]),
    values: labels,
  }),
  z.strictObject({
    field: z.literal("priority"),
    op: z.enum(["in", "not_in"]),
    values: z.array(Priority).min(1),
  }),
  z.strictObject({
    field: z.enum(["creator", "claimant", "follower"]),
    op: z.enum(["in", "not_in"]),
    values: members,
  }),
  z.strictObject({ field: z.literal("assignee"), op: z.enum(["in", "not_in"]), values: members }),
  z.strictObject({
    field: z.literal("claimant_session"),
    op: z.literal("in"),
    values: ids.describe("会话 ID 或 @handle/会话标识"),
  }),
  z.strictObject({
    field: z.enum(["creator_kind", "assignee_kind"]),
    op: z.literal("is"),
    value: MemberKind,
  }),
  z.strictObject({ field: z.literal("assignee"), op: z.enum(["empty", "not_empty"]) }),
  z.strictObject({ field: z.literal("label"), op: z.enum(["any", "all", "none"]), values: labels }),
  z.strictObject({ field: z.literal("label"), op: z.literal("empty") }),
  z.strictObject({
    field: z.literal("label_group"),
    op: z.literal("empty"),
    value: z.string().describe("标签组 ID 或名称"),
  }),
  z.strictObject({
    field: z.literal("parent"),
    op: z.literal("in"),
    values: ids.describe("Issue 编号"),
  }),
  z.strictObject({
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
  z.strictObject({
    field: z.literal("question_addressee"),
    op: z.literal("in"),
    values: ids.describe('有未答复提问且答复对象为其中之一，"me" 为当前用户'),
  }),
  z.strictObject({
    field: z.literal("question_addressee"),
    op: z.literal("empty").describe("有未答复提问且未指定答复对象，任何人都可答复"),
  }),
  z.strictObject({
    field: z
      .enum(["created", "updated", "ended", "due"])
      .describe("ended 为进入已完成或已取消的日期"),
    op: z.literal("between"),
    ...dateRange,
  }),
  z.strictObject({ field: z.literal("due"), op: z.literal("empty") }),
  z.strictObject({
    field: z.literal("archived"),
    op: z.literal("is"),
    value: z.enum(["only", "all"]),
  }),
  z.strictObject({
    field: z
      .enum(["text", "comment"])
      .describe("text 搜索编号、标题和描述；comment 搜索评论，各词须出现在同一条评论中"),
    op: z.literal("matches"),
    value: z.string().min(1),
  }),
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
  field: z
    .enum(["priority", "manual", "updated", "created", "due", "identifier"])
    .describe("priority 降序为紧急在前；manual 升序为 issue.reorder 排定的次序；空截止日总在最后"),
  direction: z.enum(["asc", "desc"]),
});
export type Sort = z.infer<typeof Sort>;
