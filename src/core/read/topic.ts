import type { ExpressionBuilder } from "kysely";
import type { TextSource } from "../../contract/index.ts";
import type { Db } from "../../db/open.ts";
import type { Database } from "../../db/schema.ts";
import { unique } from "../lookup.ts";
import { toRef } from "./discussion.ts";
import { loadIssueRefs } from "./issue-ref.ts";

/** 话题各列。内容属于哪个话题，就只有那一列非空。 */
export const TOPICS = ["issue_id", "discussion_id", "document_id", "project_update_id"] as const;
export type Topic = Record<(typeof TOPICS)[number], string | null>;

export const topicOf = (topic: Partial<Topic>): Topic => ({
  issue_id: null,
  discussion_id: null,
  document_id: null,
  project_update_id: null,
  ...topic,
});

/** 同一话题的消息。 */
export const inTopic = (topic: Topic) => (eb: ExpressionBuilder<Database, "inbox_item">) =>
  eb.and(TOPICS.map((name) => eb(`inbox_item.${name}`, topic[name] ? "=" : "is", topic[name])));

/** 按 ID 取出话题的引用，返回逐个话题的查找函数。 */
export async function topicRefs(db: Db, topics: Partial<Topic>[]) {
  const issueIds = unique(topics.map((t) => t.issue_id));
  const discussionIds = unique(topics.map((t) => t.discussion_id));
  const documentIds = unique(topics.map((t) => t.document_id));
  const discussions = discussionIds.length
    ? await db
        .selectFrom("discussion")
        .select(["id", "project_id", "title"])
        .where("id", "in", discussionIds)
        .execute()
    : [];
  const documents = documentIds.length
    ? await db
        .selectFrom("document")
        .select(["id", "project_id", "title"])
        .where("id", "in", documentIds)
        .execute()
    : [];
  const updateIds = unique(topics.map((t) => t.project_update_id));
  const updates = updateIds.length
    ? await db
        .selectFrom("project_update")
        .select(["id", "project_id as projectId", "health"])
        .where("id", "in", updateIds)
        .execute()
    : [];
  const issues = await loadIssueRefs(db, issueIds);
  return (topic: Partial<Topic>) => ({
    issue: issues.find((i) => i.id === topic.issue_id) ?? null,
    discussion: discussions.map(toRef).find((d) => d.id === topic.discussion_id) ?? null,
    document:
      documents
        .map((d) => ({ id: d.id, projectId: d.project_id, title: d.title }))
        .find((d) => d.id === topic.document_id) ?? null,
    projectUpdate: updates.find((u) => u.id === topic.project_update_id) ?? null,
  });
}

export const toTextSource = (kind: TextSource["kind"], id: string, topic: Topic): TextSource => ({
  kind,
  id,
  issueId: topic.issue_id,
  discussionId: topic.discussion_id,
  documentId: topic.document_id,
  projectUpdateId: topic.project_update_id,
});
