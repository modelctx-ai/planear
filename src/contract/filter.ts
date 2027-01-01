import { z } from "zod";
import { relativeDays } from "./day.ts";
import { tr } from "./locale.ts";
import { Estimate, MemberKind, Phase, Priority } from "./types.ts";

const ids = z.array(z.string()).min(1);
const members = ids.describe(tr('成员 ID、@handle，或 "me"', 'Member ID, @handle, or "me"'));
const labels = ids.describe(
  tr(
    "标签 ID、标签组/标签名，或未分组的标签名",
    "Label ID, group/label name, or the name of an ungrouped label",
  ),
);
const day = z
  .string()
  .refine((value) => relativeDays(value) !== null || z.iso.date().safeParse(value).success, {
    error: () =>
      tr(
        "日期须写成 YYYY-MM-DD、today、today-7 或 today+7",
        "Write dates as YYYY-MM-DD, today, today-7 or today+7",
      ),
  })
  .optional()
  .describe(
    tr(
      "含当日。YYYY-MM-DD，或 today、today-7、today+7，查询时按当天代入",
      "Inclusive. YYYY-MM-DD, or today, today-7, today+7, resolved on the day of the query",
    ),
  );
const dateRange = { from: day, to: day };

/** 单个条件。语义见 docs/views.md 第 2 节。引用可用 ID，也可用项目短码、@handle、Issue 编号、
 * WEB/状态名、WEB/里程碑名、标签组/标签名、团队短码、FE/周期编号、@handle/会话标识。 */
export const FilterCondition = z.union([
  z.strictObject({
    field: z.literal("project"),
    op: z.enum(["in", "not_in"]),
    values: ids.describe(
      tr("项目 ID、短码（如 WEB）或仓库地址", "Project ID, key (e.g. WEB) or repository URL"),
    ),
  }),
  z.strictObject({
    field: z.literal("phase"),
    op: z.enum(["in", "not_in"]),
    values: z.array(Phase).min(1),
  }),
  z.strictObject({
    field: z.enum(["status", "team"]),
    op: z.enum(["in", "not_in"]),
    values: ids.describe(
      tr(
        "ID；状态也可写 WEB/状态名，团队也可写短码",
        "ID. A status can also be WEB/status name, and a team can be its key",
      ),
    ),
  }),
  z.strictObject({
    field: z.literal("cycle"),
    op: z.enum(["in", "not_in"]),
    values: ids.describe(
      tr(
        '周期 ID、FE/编号，或 "current"（各团队的当前周期）',
        'Cycle ID, FE/number, or "current" (the current cycle of each team)',
      ),
    ),
  }),
  z.strictObject({
    field: z.literal("milestone"),
    op: z.enum(["in", "not_in"]),
    values: ids.describe(tr("里程碑 ID 或 WEB/里程碑名", "Milestone ID or WEB/milestone name")),
  }),
  z.strictObject({ field: z.enum(["cycle", "milestone"]), op: z.literal("empty") }),
  z.strictObject({
    field: z.literal("project_label").describe(tr("所属项目的标签", "Label of the project")),
    op: z.enum(["any", "none"]),
    values: labels,
  }),
  z.strictObject({
    field: z.literal("priority"),
    op: z.enum(["in", "not_in"]),
    values: z.array(Priority).min(1),
  }),
  z.strictObject({
    field: z.literal("estimate"),
    op: z.enum(["in", "not_in"]),
    values: z.array(Estimate).min(1),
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
    values: ids.describe(tr("会话 ID 或 @handle/会话标识", "Session ID or @handle/session key")),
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
    value: z.string().describe(tr("标签组 ID 或名称", "Label group ID or name")),
  }),
  z.strictObject({
    field: z.enum(["issue", "parent"]),
    op: z.literal("in"),
    values: ids.describe(tr("Issue 编号", "Issue identifier")),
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
    values: ids.describe(
      tr(
        '有未答复提问且答复对象为其中之一，"me" 为当前用户',
        'Has an open question addressed to one of these. "me" is the current user',
      ),
    ),
  }),
  z.strictObject({
    field: z.literal("question_addressee"),
    op: z
      .literal("empty")
      .describe(
        tr(
          "有未答复提问且未指定答复对象，任何人都可答复",
          "Has an open question with no addressee, so anyone can answer",
        ),
      ),
  }),
  z.strictObject({
    field: z
      .enum(["created", "updated", "ended", "due"])
      .describe(
        tr("ended 为进入已完成或已取消的日期", "ended is the date the issue was done or canceled"),
      ),
    op: z
      .literal("between")
      .describe(
        tr(
          "只填 to 时含更早的全部日期，如已逾期的",
          "With only to, every earlier date is included, such as overdue ones",
        ),
      ),
    ...dateRange,
  }),
  z.strictObject({ field: z.enum(["due", "estimate"]), op: z.literal("empty") }),
  z.strictObject({
    field: z.literal("archived"),
    op: z.literal("is"),
    value: z
      .enum(["only", "all", "deleted"])
      .describe(tr("deleted 只列已删除的", "deleted lists only deleted issues")),
  }),
  z.strictObject({
    field: z
      .enum(["text", "comment"])
      .describe(
        tr(
          "text 搜索编号、标题和描述；comment 搜索评论，各词须出现在同一条评论中",
          "text searches the identifier, title and description. comment searches comments, and all words must appear in the same comment",
        ),
      ),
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
    .enum(["priority", "estimate", "manual", "updated", "created", "due", "identifier"])
    .describe(
      tr(
        "priority 降序为紧急在前；manual 升序为 issue.reorder 排定的次序；空截止日和空点数总在最后",
        "priority desc puts urgent first. manual asc is the order set by issue.reorder. Issues without a due date or estimate always come last",
      ),
    ),
  direction: z.enum(["asc", "desc"]),
});
export type Sort = z.infer<typeof Sort>;
