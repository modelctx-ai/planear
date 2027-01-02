import { z } from "zod";
import { define, ProjectKey, text } from "./define.ts";
import { tr } from "./locale.ts";
import { Delivery, IssueRef, Question, Timestamp } from "./types.ts";

export const SearchKind = z.enum([
  "project",
  "issue",
  "question",
  "delivery",
  "comment",
  "document",
  "discussion",
  "discussion_comment",
  "project_update",
  "graph_node",
]);
export type SearchKind = z.infer<typeof SearchKind>;

/** 命中提问时的当前答复。 */
export const SearchAnswer = z.object({
  state: Question.shape.state,
  version: z
    .number()
    .int()
    .nullable()
    .describe(tr("第几版答复，大于 1 表示改过", "Answer version. Above 1 means it was changed")),
  text: z
    .string()
    .nullable()
    .describe(
      tr("当前答复，过长时截短。没有答复时为空", "The current answer, shortened. Null without one"),
    ),
});
export type SearchAnswer = z.infer<typeof SearchAnswer>;

export const SearchDelivery = Delivery.pick({ id: true, number: true, state: true }).extend({
  effective: z
    .boolean()
    .describe(
      tr(
        "是否为任务当前生效的结果",
        "Whether this is the result currently in effect for the issue",
      ),
    ),
  answersChangedSince: z
    .boolean()
    .describe(
      tr(
        "答复在交付后有变。命中提问时只看这条提问",
        "An answer changed after the delivery. For a question hit, only that question counts",
      ),
    ),
});
export type SearchDelivery = z.infer<typeof SearchDelivery>;

export const SearchHit = z.object({
  kind: SearchKind,
  id: z
    .string()
    .describe(
      tr(
        "用对应的查询读原文，如 question.get、delivery.get、graph.node",
        "Read the original with the matching query, such as question.get, delivery.get or graph.node",
      ),
    ),
  title: z
    .string()
    .describe(
      tr(
        "提问、交付、评论和回复为所在 Issue 或讨论的标题",
        "For questions, deliveries, comments and replies, the title of their issue or discussion",
      ),
    ),
  excerpt: z.string().describe(tr("命中处的原文", "The matching text")),
  projectKey: z.string().nullable(),
  issue: IssueRef.nullable().describe(
    tr("任务本身，或内容所在的任务", "The issue itself, or the issue the content belongs to"),
  ),
  answer: SearchAnswer.nullable().describe(tr("命中提问时给出", "Given for question hits")),
  delivery: SearchDelivery.nullable().describe(
    tr(
      "命中的交付；命中提问时为该任务当前生效的交付",
      "The delivery that matched. For a question hit, the delivery in effect for the issue",
    ),
  ),
  missing: z
    .array(z.enum(["answer", "accepted_delivery"]))
    .describe(
      tr(
        "命中提问或交付时，还缺少的依据：没有答复，或任务没有已验收的交付",
        "For question and delivery hits, what is not settled yet: no answer, or no accepted delivery",
      ),
    ),
  discussionId: z.string().nullable(),
  at: Timestamp.describe(tr("最近活动时间", "Time of the last activity")),
});
export type SearchHit = z.infer<typeof SearchHit>;

export const searchQueries = {
  search: define(
    tr(
      "在任务、提问与答复、交付、评论、文档、讨论、项目、项目动态和图谱节点中搜索，各词都须出现。提问和交付排在评论前，只有它们是正式结论。只查任务并要更多条件时用 issue.list",
      "Search issues, questions and answers, deliveries, comments, documents, discussions, projects, project updates and graph nodes. Every word must match. Questions and deliveries come before comments, and only they are formal conclusions. Use issue.list for issues only with more conditions",
    ),
    z.object({
      query: text.max(200),
      kinds: z
        .array(SearchKind)
        .min(1)
        .optional()
        .describe(tr("不给时搜索全部", "Omit to search everything")),
      project: ProjectKey.optional(),
      limit: z.number().int().min(1).max(100).default(20),
    }),
    z.array(SearchHit),
  ),
} as const;
