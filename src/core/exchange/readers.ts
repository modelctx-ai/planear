import type {
  Discussion,
  DiscussionComment,
  DiscussionRef,
  exchangeQueries,
} from "../../contract/index.ts";
import { SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import type { Db } from "../../db/open.ts";
import { decodeCursor, encodeCursor } from "../cursor.ts";
import { commentState, loadIssueRefs, sessionsById } from "../read.ts";
import type { Readers } from "../readers.ts";
import { findIssue, findProject } from "../refs.ts";
import type { Row } from "../tx.ts";
import { countUnread, isAwake, TOPICS } from "./inbox.ts";
import { toTextSource } from "./publish.ts";
import { loadReactions } from "./reactions.ts";

/** 收件箱每个话题最多带出的消息数。 */
const ITEMS_PER_TOPIC = 20;

export async function findDiscussion(db: Db, id: string): Promise<Row<"discussion">> {
  const row = await db.selectFrom("discussion").selectAll().where("id", "=", id).executeTakeFirst();
  if (!row)
    throw new SignalError("not_found", tr(`讨论不存在：${id}`, `Discussion not found: ${id}`), {
      ref: id,
    });
  return row;
}

const toRef = (d: Pick<Row<"discussion">, "id" | "project_id" | "title">): DiscussionRef => ({
  id: d.id,
  projectId: d.project_id,
  title: d.title,
});

async function toDiscussions(db: Db, rows: Row<"discussion">[]): Promise<Discussion[]> {
  if (!rows.length) return [];
  const sessions = await sessionsById(
    db,
    rows.map((d) => d.session_id),
  );
  const counts = await db
    .selectFrom("discussion_comment")
    .select((eb) => ["discussion_id", eb.fn.countAll().as("count")])
    .where(
      "discussion_id",
      "in",
      rows.map((d) => d.id),
    )
    .where("deleted_at", "is", null)
    .groupBy("discussion_id")
    .execute();
  const reactions = await loadReactions(
    db,
    rows.map((d) => d.id),
  );
  const replies = new Map(counts.map((c) => [c.discussion_id, Number(c.count)]));
  return rows.map((d) => ({
    ...toRef(d),
    body: d.body,
    by: required(sessions, d.session_id),
    reactions: reactions.get(d.id) ?? [],
    replyCount: replies.get(d.id) ?? 0,
    version: d.version,
    createdAt: d.created_at,
    updatedAt: d.updated_at,
    editedAt: d.edited_at,
  }));
}

export async function loadDiscussion(db: Db, id: string): Promise<Discussion> {
  const [discussion] = await toDiscussions(db, [await findDiscussion(db, id)]);
  if (!discussion) throw new Error(tr(`讨论不存在：${id}`, `Discussion not found: ${id}`));
  return discussion;
}

export async function loadDiscussionComments(
  db: Db,
  by: { id: string } | { discussionId: string; after: number; limit: number },
): Promise<DiscussionComment[]> {
  const query = db.selectFrom("discussion_comment").selectAll().orderBy("seq");
  const rows = await ("id" in by
    ? query.where("id", "=", by.id)
    : query.where("discussion_id", "=", by.discussionId).where("seq", ">", by.after).limit(by.limit)
  ).execute();
  const sessions = await sessionsById(
    db,
    rows.flatMap((c) => [c.session_id, c.resolved_by]),
  );
  const reactions = await loadReactions(
    db,
    rows.map((c) => c.id),
  );
  return rows.map((c) => ({
    ...commentState(c, sessions, reactions),
    id: c.id,
    discussionId: c.discussion_id,
    parentId: c.parent_id,
    by: required(sessions, c.session_id),
    body: c.body,
    seq: c.seq,
    createdAt: c.created_at,
    editedAt: c.edited_at,
  }));
}

function required<T>(map: Map<string, T>, id: string): T {
  const value = map.get(id);
  if (value === undefined) throw new Error(`缺少引用的记录：${id}`);
  return value;
}

interface Topic {
  issueId?: string | null;
  discussionId?: string | null;
  documentId?: string | null;
  projectUpdateId?: string | null;
}

/** 按 ID 取出话题的引用，返回逐个话题的查找函数。 */
async function topicRefs(db: Db, topics: Topic[]) {
  const issueIds = present(topics.map((t) => t.issueId));
  const discussionIds = present(topics.map((t) => t.discussionId));
  const documentIds = present(topics.map((t) => t.documentId));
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
  const updateIds = present(topics.map((t) => t.projectUpdateId));
  const updates = updateIds.length
    ? await db
        .selectFrom("project_update")
        .select(["id", "project_id as projectId", "health"])
        .where("id", "in", updateIds)
        .execute()
    : [];
  const issues = await loadIssueRefs(db, [...new Set(issueIds)]);
  return (topic: Topic) => ({
    issue: issues.find((i) => i.id === topic.issueId) ?? null,
    discussion: discussions.map(toRef).find((d) => d.id === topic.discussionId) ?? null,
    document:
      documents
        .map((d) => ({ id: d.id, projectId: d.project_id, title: d.title }))
        .find((d) => d.id === topic.documentId) ?? null,
    projectUpdate: updates.find((u) => u.id === topic.projectUpdateId) ?? null,
  });
}

const present = (ids: (string | null | undefined)[]) => ids.filter((id) => id != null);

export const exchangeReaders: Readers<keyof typeof exchangeQueries> = {
  "discussion.list": async ({ db }, args) => {
    const project = await findProject(db, args.project);
    let query = db
      .selectFrom("discussion")
      .selectAll()
      .where("project_id", "=", project.id)
      .orderBy("updated_at", "desc")
      .orderBy("id", "desc")
      .limit(args.limit + 1);
    if (args.cursor) {
      const [at = "", id = ""] = decodeCursor(args.cursor, ["string", "string"]).map(String);
      query = query.where((eb) =>
        eb.or([eb("updated_at", "<", at), eb.and([eb("updated_at", "=", at), eb("id", "<", id)])]),
      );
    }
    const rows = await query.execute();
    const items = await toDiscussions(db, rows.slice(0, args.limit));
    const last = rows.length > args.limit ? items.at(-1) : undefined;
    return { items, nextCursor: last ? encodeCursor([last.updatedAt, last.id]) : null };
  },

  "discussion.get": async ({ db }, args) => ({
    discussion: await loadDiscussion(db, args.discussion),
    comments: await loadDiscussionComments(db, {
      discussionId: args.discussion,
      after: args.after,
      limit: args.limit,
    }),
  }),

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
    const sources = rows.map((r) =>
      toTextSource(r.source_kind, r.source_id, {
        issue_id: r.source_kind === "issue" ? r.source_id : (r.c_issue ?? r.q_issue),
        discussion_id: r.source_kind === "discussion" ? r.source_id : r.dc_topic,
        document_id: r.source_kind === "document" ? r.source_id : null,
        project_update_id: r.source_kind === "project_update" ? r.source_id : null,
      }),
    );
    const refs = await topicRefs(db, sources);
    return sources.map((source) => ({ source, ...refs(source) }));
  },

  "follow.list": async ({ db, me }) => {
    const rows = await db
      .selectFrom("follow")
      .select(["issue_id as issueId", "discussion_id as discussionId"])
      .where("member_id", "=", me.id)
      .where("following", "=", 1)
      .execute();
    const topics = rows.map(await topicRefs(db, rows));
    return {
      issues: topics.flatMap((t) => t.issue ?? []),
      discussions: topics.flatMap((t) => t.discussion ?? []),
    };
  },

  "inbox.list": async ({ db, me, now }, args) => {
    const at = now.toISOString();
    const mine = db
      .selectFrom("inbox_item")
      .where("inbox_item.member_id", "=", me.id)
      .where("inbox_item.removed_at", "is", null)
      .where((eb) => (args.snoozed ? eb.not(isAwake(at)(eb)) : isAwake(at)(eb)))
      .$if(args.unreadOnly, (q) => q.where("inbox_item.read_at", "is", null));
    let topicsQuery = mine
      .select(TOPICS)
      .select((eb) => eb.fn.max<number>("seq").as("latest"))
      .groupBy(TOPICS)
      .orderBy("latest", "desc")
      .limit(args.limit + 1);
    if (args.cursor) {
      const [latest = 0] = decodeCursor(args.cursor, ["number"]).map(Number);
      topicsQuery = topicsQuery.having((eb) => eb(eb.fn.max("seq"), "<", latest));
    }
    const found = await topicsQuery.execute();
    const page = found.slice(0, args.limit);
    const topicOf = (t: (typeof page)[number]) => ({
      issueId: t.issue_id,
      discussionId: t.discussion_id,
      documentId: t.document_id,
      projectUpdateId: t.project_update_id,
    });
    const refs = await topicRefs(db, page.map(topicOf));
    const topics = [];
    for (const topic of page) {
      const inTopic = mine
        .where("inbox_item.issue_id", topic.issue_id ? "=" : "is", topic.issue_id)
        .where("inbox_item.discussion_id", topic.discussion_id ? "=" : "is", topic.discussion_id)
        .where("inbox_item.document_id", topic.document_id ? "=" : "is", topic.document_id)
        .where(
          "inbox_item.project_update_id",
          topic.project_update_id ? "=" : "is",
          topic.project_update_id,
        );
      const rows = await inTopic
        .innerJoin("event", "event.id", "inbox_item.event_id")
        .selectAll("inbox_item")
        .select(["event.session_id", "event.created_at"])
        .orderBy("inbox_item.seq", "desc")
        .limit(ITEMS_PER_TOPIC)
        .execute();
      const unread = await inTopic
        .where("inbox_item.read_at", "is", null)
        .select((eb) => eb.fn.countAll().as("count"))
        .executeTakeFirstOrThrow();
      const sessions = await sessionsById(
        db,
        rows.map((r) => r.session_id),
      );
      topics.push({
        ...refs(topicOf(topic)),
        unread: Number(unread.count),
        items: rows.map((r) => ({
          id: r.id,
          reason: r.reason,
          by: sessions.get(r.session_id ?? "") ?? null,
          source: toTextSource(r.source_kind, r.source_id, r),
          excerpt: r.excerpt,
          read: r.read_at !== null,
          snoozedUntil: r.snoozed_until,
          seq: r.seq,
          at: r.created_at,
        })),
      });
    }
    const last = found.length > args.limit ? page.at(-1) : undefined;
    return {
      topics,
      unread: await countUnread(db, me.id, at),
      nextCursor: last ? encodeCursor([Number(last.latest)]) : null,
    };
  },
};
