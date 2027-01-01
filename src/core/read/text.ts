import type { Changes, TextRevision } from "../../contract/index.ts";
import type { Db } from "../../db/open.ts";
import { findIssue } from "../refs.ts";
import type { Readers } from "./context.ts";
import { sessionsById } from "./member.ts";
import { topicOf, topicRefs, toTextSource } from "./topic.ts";

/** 任务的描述和给 Agent 的说明不另存旧文，从修改记录中取。 */
async function changesOf(
  db: Db,
  field: "description" | "guidance",
  where: { issue_id: string } | { project_id: string } | { type: "settings.updated" },
): Promise<TextRevision[]> {
  const events = await db
    .selectFrom("event")
    .select(["payload", "session_id", "created_at"])
    .where((eb) => eb.and(where))
    .where("payload", "like", `%"${field}":[%`)
    .orderBy("seq", "desc")
    .execute();
  const sessions = await sessionsById(
    db,
    events.map((event) => event.session_id),
  );
  return events.flatMap((event) => {
    const { changes } = JSON.parse(event.payload) as { changes?: Changes };
    const change = changes?.[field];
    if (!change) return [];
    return {
      title: null,
      body: String(change[0]),
      replacedAt: event.created_at,
      by: sessions.get(event.session_id ?? "") ?? null,
    };
  });
}

export const textReaders: Readers<"text.revisions" | "issue.references"> = {
  "text.revisions": async ({ db }, args) => {
    if (/^iss_|^[a-z][a-z0-9]*-\d+$/i.test(args.id))
      return changesOf(db, "description", { issue_id: (await findIssue(db, args.id)).id });
    if (args.id === "workspace") return changesOf(db, "guidance", { type: "settings.updated" });
    if (args.id.startsWith("prj_")) return changesOf(db, "guidance", { project_id: args.id });
    const rows = await db
      .selectFrom("text_revision")
      .selectAll()
      .where("target_id", "=", args.id)
      .orderBy("number", "desc")
      .execute();
    // 编辑与它的事件同时写入。
    const events = rows.length
      ? await db
          .selectFrom("event")
          .select(["created_at", "session_id"])
          .where("payload", "like", `%"${args.id}"%`)
          .where("type", "like", "%.updated")
          .where(
            "created_at",
            "in",
            rows.map((r) => r.replaced_at),
          )
          .execute()
      : [];
    const editors = new Map(events.map((event) => [event.created_at, event.session_id]));
    const sessions = await sessionsById(db, [...editors.values()]);
    return rows.map((r) => ({
      title: r.title,
      body: r.body,
      replacedAt: r.replaced_at,
      by: sessions.get(editors.get(r.replaced_at) ?? "") ?? null,
    }));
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
