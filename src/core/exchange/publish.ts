import type { InboxReason, TextSource } from "../../contract/index.ts";
import type { IssueRow } from "../refs.ts";
import { newId, type Row, type Tx } from "../tx.ts";
import { scan } from "./scan.ts";

/** 正文所在位置，issue、discussion、document 三者有一。 */
export type Source =
  | { kind: "issue" | "comment" | "question"; id: string; issue: IssueRow }
  | { kind: "discussion" | "discussion_comment"; id: string; discussion: Row<"discussion"> }
  | { kind: "document"; id: string; document: Row<"document"> };

export interface ReplyTo {
  commentId: string;
  memberId: string;
}

interface Publication {
  source: Source;
  /** 编辑前的正文，只通知新增的提及。新写的正文不给。 */
  before?: string[];
  after: string[];
  /** 写入正文的事件。 */
  seq: number;
  replyTo?: ReplyTo | null;
  question?: { addresseeId: string | null };
  notifyFollowers?: boolean;
}

interface Topic {
  issue_id: string | null;
  discussion_id: string | null;
  document_id: string | null;
}
const topicOf = (source: Source): Topic => ({
  issue_id: "issue" in source ? source.issue.id : null,
  discussion_id: "discussion" in source ? source.discussion.id : null,
  document_id: "document" in source ? source.document.id : null,
});

const eventTarget = (source: Source) => {
  if ("issue" in source) return { projectId: source.issue.project_id, issue: source.issue };
  if ("discussion" in source) return { projectId: source.discussion.project_id };
  return { projectId: source.document.project_id };
};

/** 自动关注。明确取消过的不恢复。文档不能关注。 */
export async function autoFollow(tx: Tx, source: Source, memberId: string) {
  const { document_id, ...topic } = topicOf(source);
  if (document_id) return;
  await tx.db
    .insertInto("follow")
    .values({ ...topic, member_id: memberId, following: 1 })
    .onConflict((c) => c.doNothing())
    .execute();
}

/**
 * 正文写入后的全部联动：重算引用，写提及与回复事件，送达收件箱，自动关注。
 * 同一次写入对同一成员只送达一条，先到的原因优先；不通知自己。
 */
export async function publish(tx: Tx, publication: Publication) {
  const { source, before, after, seq, replyTo, question, notifyFollowers } = publication;
  const place = eventTarget(source);
  const topic = topicOf(source);
  const current = scan(...after);
  const excerpt = after.find((text) => text.trim())?.trim() ?? "";
  const told = new Set([tx.member.id]);

  const deliver = async (memberId: string, reason: InboxReason, eventSeq: number) => {
    if (told.has(memberId)) return;
    told.add(memberId);
    const event = await tx.db
      .selectFrom("event")
      .select("id")
      .where("seq", "=", eventSeq)
      .executeTakeFirstOrThrow();
    await tx.db
      .insertInto("inbox_item")
      .values({
        id: newId("inb"),
        member_id: memberId,
        event_id: event.id,
        seq: eventSeq,
        reason,
        ...topic,
        source_kind: source.kind,
        source_id: source.id,
        excerpt: [...excerpt].slice(0, 200).join(""),
        read_at: null,
      })
      .execute();
  };

  await replaceReferences(tx, source, current.identifiers);

  const known = new Set(before ? scan(...before).handles : []);
  const added = current.handles.filter((handle) => !known.has(handle));
  if (added.length) {
    const members = await tx.db
      .selectFrom("member")
      .select("id")
      .where("handle", "in", added)
      .where("id", "<>", tx.member.id)
      .orderBy("handle")
      .execute();
    for (const { id: memberId } of members) {
      const mention = await tx.emit("mention.created", place, {
        memberId,
        source: toTextSource(source.kind, source.id, topic),
      });
      await deliver(memberId, "mention", mention);
      await autoFollow(tx, source, memberId);
    }
  }

  if (replyTo && replyTo.memberId !== tx.member.id) {
    const reply = await tx.emit("reply.created", place, {
      memberId: replyTo.memberId,
      commentId: source.id,
      parentId: replyTo.commentId,
      discussionId: topic.discussion_id,
    });
    await deliver(replyTo.memberId, "reply", reply);
  }

  if (question) {
    const humans = await tx.db
      .selectFrom("member")
      .select("id")
      .where("kind", "=", "human")
      .$if(question.addresseeId !== null, (q) => q.where("id", "=", question.addresseeId ?? ""))
      .execute();
    for (const { id } of humans) await deliver(id, "question", seq);
  }

  if (notifyFollowers) {
    const followers = await tx.db
      .selectFrom("follow")
      .select("member_id")
      .where((eb) =>
        eb.or([eb("issue_id", "=", topic.issue_id), eb("discussion_id", "=", topic.discussion_id)]),
      )
      .where("following", "=", 1)
      .execute();
    for (const { member_id } of followers) await deliver(member_id, "follow", seq);
  }

  if (!before) await autoFollow(tx, source, tx.member.id);
}

export const toTextSource = (kind: TextSource["kind"], id: string, topic: Topic): TextSource => ({
  kind,
  id,
  issueId: topic.issue_id,
  discussionId: topic.discussion_id,
  documentId: topic.document_id,
});

/** 整体重算该处正文引用的 Issue。不存在的编号当作普通文字，引用自己不记。 */
async function replaceReferences(
  tx: Tx,
  source: Source,
  identifiers: { key: string; number: number }[],
) {
  await tx.db
    .deleteFrom("issue_reference")
    .where("source_kind", "=", source.kind)
    .where("source_id", "=", source.id)
    .execute();
  if (!identifiers.length) return;
  const own = "issue" in source ? source.issue.id : "";
  const issues = await tx.db
    .selectFrom("issue")
    .innerJoin("project", "project.id", "issue.project_id")
    .select("issue.id")
    .where("issue.id", "<>", own)
    .where((eb) =>
      eb.or(
        identifiers.map(({ key, number }) =>
          eb.and([eb("project.key", "=", key), eb("issue.number", "=", number)]),
        ),
      ),
    )
    .execute();
  if (!issues.length) return;
  await tx.db
    .insertInto("issue_reference")
    .values(
      issues.map(({ id }) => ({ source_kind: source.kind, source_id: source.id, issue_id: id })),
    )
    .execute();
}
