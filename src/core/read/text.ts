import { findIssue } from "../refs.ts";
import type { Readers } from "./context.ts";
import { topicOf, topicRefs, toTextSource } from "./topic.ts";

export const textReaders: Readers<"text.revisions" | "issue.references"> = {
  "text.revisions": async ({ db }, args) => {
    const rows = await db
      .selectFrom("text_revision")
      .selectAll()
      .where("target_id", "=", args.id)
      .orderBy("number", "desc")
      .execute();
    return rows.map((r) => ({ title: r.title, body: r.body, replacedAt: r.replaced_at }));
  },

  "issue.references": async ({ db }, args) => {
    const issue = await findIssue(db, args.issue);
    const rows = await db
      .selectFrom("issue_reference as r")
      .leftJoin("comment as c", (j) =>
        j.onRef("c.id", "=", "r.source_id").on("r.source_kind", "=", "comment"),
      )
      .leftJoin("question as q", (j) =>
        j.onRef("q.id", "=", "r.source_id").on("r.source_kind", "=", "question"),
      )
      .leftJoin("discussion_comment as dc", (j) =>
        j.onRef("dc.id", "=", "r.source_id").on("r.source_kind", "=", "discussion_comment"),
      )
      .select(["r.source_kind", "r.source_id"])
      .select(["c.issue_id as c_issue", "q.issue_id as q_issue", "dc.discussion_id as dc_topic"])
      .where("r.issue_id", "=", issue.id)
      .orderBy("r.source_kind")
      .orderBy("r.source_id")
      .execute();
    const topics = rows.map((r) => ({
      issue_id: r.source_kind === "issue" ? r.source_id : (r.c_issue ?? r.q_issue),
      discussion_id: r.source_kind === "discussion" ? r.source_id : r.dc_topic,
      document_id: r.source_kind === "document" ? r.source_id : null,
      project_update_id: r.source_kind === "project_update" ? r.source_id : null,
    }));
    const refs = await topicRefs(db, topics);
    return rows.map((r, i) => {
      const topic = topicOf(topics[i] ?? {});
      return { source: toTextSource(r.source_kind, r.source_id, topic), ...refs(topic) };
    });
  },
};
