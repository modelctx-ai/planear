import { z } from "zod";
import { define, ProjectKey, text } from "./define.ts";
import { IssueRef, Timestamp } from "./types.ts";

export const SearchKind = z.enum([
  "project",
  "issue",
  "comment",
  "document",
  "discussion",
  "discussion_comment",
  "project_update",
]);
export type SearchKind = z.infer<typeof SearchKind>;

export const SearchHit = z.object({
  kind: SearchKind,
  id: z.string(),
  title: z.string().describe("评论和回复为所在 Issue 或讨论的标题"),
  excerpt: z.string().describe("命中处的原文"),
  projectKey: z.string().nullable(),
  issue: IssueRef.nullable().describe("任务本身，或评论所在的任务"),
  discussionId: z.string().nullable(),
  at: Timestamp.describe("最近活动时间"),
});
export type SearchHit = z.infer<typeof SearchHit>;

export const searchQueries = {
  search: define(
    "在任务、评论、文档、讨论、项目和项目动态中搜索，各词都须出现。只查任务并要更多条件时用 issue.list",
    z.object({
      query: text.max(200),
      kinds: z.array(SearchKind).min(1).optional().describe("不给时搜索全部"),
      project: ProjectKey.optional(),
      limit: z.number().int().min(1).max(100).default(20),
    }),
    z.array(SearchHit),
  ),
} as const;
