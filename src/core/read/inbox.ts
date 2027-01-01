import type { ExpressionBuilder } from "kysely";
import type { Db } from "../../db/open.ts";
import type { Database } from "../../db/schema.ts";
import { decodeCursor, encodeCursor } from "../cursor.ts";
import type { Readers } from "./context.ts";
import { startedDownstream } from "./dependency.ts";
import { loadIssueRefs } from "./issue-ref.ts";
import { sessionsById } from "./member.ts";
import { inTopic, TOPICS, topicRefs, toTextSource } from "./topic.ts";

/** 收件箱每个话题最多带出的消息数。 */
const ITEMS_PER_TOPIC = 20;

/** 已到提醒时间，或没有设提醒。 */
const isAwake = (at: string) => (eb: ExpressionBuilder<Database, "inbox_item">) =>
  eb.or([eb("inbox_item.snoozed_until", "is", null), eb("inbox_item.snoozed_until", "<=", at)]);

export async function countUnread(db: Db, memberId: string, at: string): Promise<number> {
  const { count } = await db
    .selectFrom("inbox_item")
    .select((eb) => eb.fn.countAll().as("count"))
    .where("member_id", "=", memberId)
    .where("read_at", "is", null)
    .where(isAwake(at))
    .executeTakeFirstOrThrow();
  return Number(count);
}

export const inboxReaders: Readers<"inbox.list"> = {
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
    const refs = await topicRefs(db, page);
    const topics = [];
    for (const topic of page) {
      const messages = mine.where(inTopic(topic));
      const rows = await messages
        .innerJoin("event", "event.id", "inbox_item.event_id")
        .selectAll("inbox_item")
        .select(["event.session_id", "event.created_at"])
        .orderBy("inbox_item.seq", "desc")
        .limit(ITEMS_PER_TOPIC)
        .execute();
      const unread = await messages
        .where("inbox_item.read_at", "is", null)
        .select((eb) => eb.fn.countAll().as("count"))
        .executeTakeFirstOrThrow();
      const sessions = await sessionsById(
        db,
        rows.map((r) => r.session_id),
      );
      // 只有答复有变的消息要说明影响了我在做的哪些任务。
      const downstream = rows.some((r) => r.reason === "answer")
        ? await startedDownstream(db, [topic.issue_id ?? ""])
        : [];
      const affects = await loadIssueRefs(
        db,
        downstream.filter((d) => d.memberId === me.id).map((d) => d.issueId),
      );
      topics.push({
        ...refs(topic),
        unread: Number(unread.count),
        items: rows.map((r) => ({
          id: r.id,
          reason: r.reason,
          by: sessions.get(r.session_id ?? "") ?? null,
          source: toTextSource(r.source_kind, r.source_id, r),
          excerpt: r.excerpt,
          affects: r.reason === "answer" ? affects : [],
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
