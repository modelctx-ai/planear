import type { TextSource } from "./exchange.ts";
import type { ClaimEndReason, ResultFields, UnmetReason } from "./types.ts";

interface ViewEvent {
  viewId: string;
  queryVersion: number;
  issueId: string;
  identifier: string;
  issueVersion: number;
}

/** 字段变更：{ 字段名: [前值, 后值] }。 */
export type Changes = Record<string, [before: unknown, after: unknown]>;

interface DependencyFact {
  satisfied: boolean;
  unmet: { upstreamId: string; field: string | null; reason: UnmetReason }[];
}

/**
 * 业务层写入 event 表的事件与载荷，和业务数据在同一事务内提交。
 * 视图事件（view.*）由 src/events 追加，issue_id 留空。
 */
export interface EventPayloads {
  "project.created": { key: string };
  "project.updated": { changes: Changes };
  "issue.created": { identifier: string; phase: string; title: string };
  "issue.updated": { changes: Changes; reason?: string };
  "issue.assigned": { changes: Changes };
  "issue.dependencies_changed": { before: DependencyFact; after: DependencyFact };
  "claim.created": { claimId: string; blockedReason: string | null; changes: Changes };
  "claim.ended": {
    claimId: string;
    memberId: string;
    reason: ClaimEndReason;
    note: string | null;
    changes: Changes;
  };
  "progress.reported": { claimId: string; text: string };
  "question.opened": { questionId: string; blocking: boolean; addresseeId: string | null };
  "question.answered": {
    questionId: string;
    version: number;
    option: number | null;
    text: string | null;
    blocking: boolean;
  };
  "question.withdrawn": { questionId: string; blocking: boolean };
  "delivery.submitted": { deliveryId: string; number: number; changes: Changes };
  "delivery.withdrawn": { deliveryId: string; changes: Changes };
  "delivery.accepted": {
    deliveryId: string;
    exempt: boolean;
    note: string | null;
    result: ResultFields;
    changes: Changes;
  };
  "delivery.rejected": { deliveryId: string; reason: string; changes: Changes };
  "view.entered": ViewEvent;
  "view.left": ViewEvent;
  "view.changed": ViewEvent;
  "comment.created": { commentId: string; parentId: string | null };
  "comment.updated": { commentId: string };
  "mention.created": { memberId: string; source: TextSource };
  "reply.created": {
    memberId: string;
    commentId: string;
    parentId: string;
    discussionId: string | null;
  };
  "discussion.updated": {
    discussionId: string;
    action: "created" | "edited" | "replied";
    commentId: string | null;
  };
}

export type EventType = keyof EventPayloads;

/** event.list 能返回的事件。视图事件经 view.changes 读取。 */
const LISTED: Record<Exclude<EventType, `view.${string}`>, true> = {
  "project.created": true,
  "project.updated": true,
  "issue.created": true,
  "issue.updated": true,
  "issue.assigned": true,
  "issue.dependencies_changed": true,
  "claim.created": true,
  "claim.ended": true,
  "progress.reported": true,
  "question.opened": true,
  "question.answered": true,
  "question.withdrawn": true,
  "delivery.submitted": true,
  "delivery.withdrawn": true,
  "delivery.accepted": true,
  "delivery.rejected": true,
  "comment.created": true,
  "comment.updated": true,
  "mention.created": true,
  "reply.created": true,
  "discussion.updated": true,
};
export const LISTED_EVENTS = Object.keys(LISTED);
