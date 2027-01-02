import type { InboxReason } from "../../../contract/index.ts";
import { scan } from "../../../contract/scan.ts";
import { followMerges, nodeIdsIn } from "../../read/graph.ts";
import { topicOf, toTextSource } from "../../read/topic.ts";
import type { IssueRow } from "../../refs.ts";
import type { Row, Tx } from "../../tx.ts";
import { insertInboxItem } from "./inbox.ts";

/** 正文所在位置。 */
type Source =
  | { kind: "issue" | "comment" | "question"; id: string; issue: IssueRow }
  | { kind: "discussion" | "discussion_comment"; id: string; discussion: Row<"discussion"> }
  | { kind: "document"; id: string; document: Row<"document"> }
  | { kind: "project_update"; id: string; update: Row<"project_update"> };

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
  /** 新任务直接指派给他人。 */
  assignment?: { memberId: string; title: string } | null;
  /** 发布项目动态时通知项目负责人。 */
  leadId?: string | null;
  notifyFollowers?: boolean;
}

const topicOfSource = (source: Source) => {
  if ("issue" in source) return topicOf({ issue_id: source.issue.id });
  if ("discussion" in source) return topicOf({ discussion_id: source.discussion.id });
  if ("document" in source) return topicOf({ document_id: source.document.id });
  return topicOf({ project_update_id: source.update.id });
};

const eventTarget = (source: Source) => {
  if ("issue" in source) return { projectId: source.issue.project_id, issue: source.issue };
  if ("discussion" in source) return { projectId: source.discussion.project_id };
  if ("update" in source) return { projectId: source.update.project_id };
  return { projectId: source.document.project_id };
};

/** 自动关注。明确取消过的不恢复。文档和项目动态不能关注。 */
async function autoFollow(tx: Tx, source: Source, memberId: string) {
  const { issue_id, discussion_id } = topicOfSource(source);
  if (!issue_id && !discussion_id) return;
  await tx.db
    .insertInto("follow")
    .values({ issue_id, discussion_id, member_id: memberId, following: 1 })
    .onConflict((c) => c.doNothing())
    .execute();
}

/**
 * 正文写入后的全部联动：重算引用，写提及与回复事件，送达收件箱，自动关注。
 * 同一次写入对同一成员只送达一条，先到的原因优先；不通知自己。
 */
export async function publish(tx: Tx, publication: Publication) {
  const { source, before, after, seq, replyTo, question, assignment, leadId, notifyFollowers } =
    publication;
  const place = eventTarget(source);
  const topic = topicOfSource(source);
  const current = scan(...after);
  const excerpt = after.find((text) => text.trim())?.trim() ?? "";
  const told = new Set([tx.actorId]);

  const deliver = async (
    memberId: string,
    reason: InboxReason,
    eventSeq: number,
    text = excerpt,
  ) => {
    if (told.has(memberId)) return;
    told.add(memberId);
    await insertInboxItem(tx, {
      member_id: memberId,
      seq: eventSeq,
      reason,
      ...topic,
      source_kind: source.kind,
      source_id: source.id,
      excerpt: text,
    });
  };

  await replaceReferences(tx, source, current.identifiers);
  await replaceNodeReferences(tx, source, after);

  if (assignment) await deliver(assignment.memberId, "assignment", seq, assignment.title);

  const known = new Set(before ? scan(...before).handles : []);
  const added = current.handles.filter((handle) => !known.has(handle));
  if (added.length) {
    const members = await tx.db
      .selectFrom("member")
      .select("id")
      .where("handle", "in", added)
      .where("id", "<>", tx.actorId ?? "")
      .where("disabled_at", "is", null)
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

  if (leadId) await deliver(leadId, "update", seq);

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
  const current = await tx.db
    .selectFrom("issue")
    .innerJoin("project", "project.id", "issue.project_id")
    .select("issue.id")
    .where((eb) =>
      eb.or(
        identifiers.map(({ key, number }) =>
          eb.and([eb("project.key", "=", key), eb("issue.number", "=", number)]),
        ),
      ),
    )
    .execute();
  const former = await tx.db
    .selectFrom("issue_alias")
    .innerJoin("project", "project.id", "issue_alias.project_id")
    .select("issue_alias.issue_id as id")
    .where((eb) =>
      eb.or(
        identifiers.map(({ key, number }) =>
          eb.and([eb("project.key", "=", key), eb("issue_alias.number", "=", number)]),
        ),
      ),
    )
    .execute();
  const issues = new Set([...current, ...former].map((issue) => issue.id));
  issues.delete(own);
  if (!issues.size) return;
  await tx.db
    .insertInto("issue_reference")
    .values(
      [...issues].map((id) => ({ source_kind: source.kind, source_id: source.id, issue_id: id })),
    )
    .execute();
}

/** 整体重算该处正文引用的图谱节点。已合并的记到保留的节点上。 */
async function replaceNodeReferences(tx: Tx, source: Source, texts: string[]) {
  await tx.db
    .deleteFrom("node_reference")
    .where("source_kind", "=", source.kind)
    .where("source_id", "=", source.id)
    .execute();
  const ids = nodeIdsIn(texts);
  if (!ids.length) return;
  const rows = await tx.db.selectFrom("graph_node").selectAll().where("id", "in", ids).execute();
  const nodes = new Set((await followMerges(tx.db, rows)).map((node) => node.id));
  if (!nodes.size) return;
  await tx.db
    .insertInto("node_reference")
    .values(
      [...nodes].map((id) => ({ source_kind: source.kind, source_id: source.id, node_id: id })),
    )
    .execute();
}
