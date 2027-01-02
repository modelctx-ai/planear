import type { Changes, TextRevision, TextSource } from "../../contract/index.ts";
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

/** 逐处正文查出它所在的任务、讨论、文档或项目动态。 */
export async function loadTextReferences(
  db: Db,
  rows: { source_kind: TextSource["kind"]; source_id: string }[],
) {
  const idsOf = (kind: TextSource["kind"]) =>
    rows.flatMap((r) => (r.source_kind === kind ? r.source_id : []));
  const comments = await db
    .selectFrom("comment")
    .select(["id", "issue_id"])
    .where("id", "in", idsOf("comment"))
    .execute();
  const questions = await db
    .selectFrom("question")
    .select(["id", "issue_id"])
    .where("id", "in", idsOf("question"))
    .execute();
  const replies = await db
    .selectFrom("discussion_comment")
    .select(["id", "discussion_id"])
    .where("id", "in", idsOf("discussion_comment"))
    .execute();
  const issues = new Map([...comments, ...questions].map((c) => [c.id, c.issue_id]));
  const discussions = new Map(replies.map((c) => [c.id, c.discussion_id]));
  const topics = rows.map(({ source_kind: kind, source_id: id }) =>
    topicOf({
      issue_id: kind === "issue" ? id : (issues.get(id) ?? null),
      discussion_id: kind === "discussion" ? id : (discussions.get(id) ?? null),
      document_id: kind === "document" ? id : null,
      project_update_id: kind === "project_update" ? id : null,
    }),
  );
  const refs = await topicRefs(db, topics);
  return rows.map((r, i) => {
    const topic = topics[i] ?? topicOf({});
    return { source: toTextSource(r.source_kind, r.source_id, topic), ...refs(topic) };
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
      .selectFrom("issue_reference")
      .select(["source_kind", "source_id"])
      .where("issue_id", "=", issue.id)
      .orderBy("source_kind")
      .orderBy("source_id")
      .execute();
    return loadTextReferences(db, rows);
  },
};
