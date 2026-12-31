import {
  type Discussion,
  type DiscussionComment,
  type DiscussionRef,
  SignalError,
} from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import type { Db } from "../../db/open.ts";
import { encodeCursor, olderThan } from "../cursor.ts";
import { required } from "../lookup.ts";
import { findProject } from "../refs.ts";
import type { Row } from "../tx.ts";
import { commentState } from "./comment.ts";
import type { Readers } from "./context.ts";
import { sessionsById } from "./member.ts";
import { loadReactions } from "./reaction.ts";

export async function findDiscussion(db: Db, id: string): Promise<Row<"discussion">> {
  const row = await db.selectFrom("discussion").selectAll().where("id", "=", id).executeTakeFirst();
  if (!row)
    throw new SignalError("not_found", tr(`讨论不存在：${id}`, `Discussion not found: ${id}`), {
      ref: id,
    });
  return row;
}

export const toRef = (
  d: Pick<Row<"discussion">, "id" | "project_id" | "title">,
): DiscussionRef => ({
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

export const discussionReaders: Readers<"discussion.list" | "discussion.get"> = {
  "discussion.list": async ({ db }, args) => {
    const project = await findProject(db, args.project);
    let query = db
      .selectFrom("discussion")
      .selectAll()
      .where("project_id", "=", project.id)
      .orderBy("updated_at", "desc")
      .orderBy("id", "desc")
      .limit(args.limit + 1);
    if (args.cursor) query = query.where(olderThan("updated_at", args.cursor));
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
};
