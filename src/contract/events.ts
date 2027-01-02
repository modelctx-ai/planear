import { z } from "zod";
import { tr } from "./locale.ts";
import { TextSource } from "./text.ts";
import {
  ClaimEndReason,
  Phase,
  ProjectHealth,
  ResultFields,
  SessionRef,
  Timestamp,
  UnmetReason,
} from "./types.ts";

/** 字段变更：{ 字段名: [前值, 后值] }。 */
export const Changes = z.record(z.string(), z.tuple([z.unknown(), z.unknown()]));
export type Changes = Record<string, [before: unknown, after: unknown]>;

const DependencyFact = z.object({
  satisfied: z.boolean(),
  unmet: z.array(
    z.object({ upstreamId: z.string(), field: z.string().nullable(), reason: UnmetReason }),
  ),
});

/** 带字段变更的 Issue 事件，version 为变更后的版本，写入时自动附上。 */
const changed = { changes: Changes, version: z.number().int().optional() };

/** 不属于某条 Issue 的配置。只有本人可见的视图不记录。 */
export const SettingsObject = z.enum([
  "workspace",
  "member",
  "credential",
  "password_link",
  "invite",
  "team",
  "label",
  "label_group",
  "status",
  "template",
  "recurrence",
  "view",
  "project_view",
]);
export type SettingsObject = z.infer<typeof SettingsObject>;

const viewChange = z.object({
  viewId: z.string(),
  queryVersion: z.number().int(),
  issueId: z.string(),
  identifier: z.string(),
  issueVersion: z.number().int(),
});

/**
 * 业务层写入 event 表的事件与载荷，和业务数据在同一事务内提交。
 * 视图事件（view.*）由 src/events 追加，issue_id 留空。
 */
const payloads = {
  "project.created": z.object({ key: z.string() }),
  "project.updated": z.object({ changes: Changes }),
  /** 彻底清除后对象已不存在，因此只在载荷里说明是哪个。 */
  "project.purged": z.object({ key: z.string(), name: z.string() }),
  "issue.created": z.object({ identifier: z.string(), phase: Phase, title: z.string() }),
  "issue.updated": z.object({ ...changed, reason: z.string().optional() }),
  "issue.assigned": z.object(changed),
  "issue.purged": z.object({ identifier: z.string() }),
  "issue.reordered": z.object({ anchorId: z.string(), side: z.enum(["before", "after"]) }),
  "issue.due": z.object({ dueDate: z.string() }),
  "issue.reminded": z.object({ memberId: z.string() }),
  "issue.dependencies_changed": z.object({ before: DependencyFact, after: DependencyFact }),
  "claim.created": z.object({
    claimId: z.string(),
    blockedReason: z.string().nullable(),
    ...changed,
  }),
  "claim.ended": z.object({
    claimId: z.string(),
    memberId: z.string(),
    reason: ClaimEndReason,
    note: z.string().nullable(),
    ...changed,
  }),
  "progress.reported": z.object({ claimId: z.string(), text: z.string() }),
  "question.opened": z.object({
    questionId: z.string(),
    blocking: z.boolean(),
    addresseeId: z.string().nullable(),
  }),
  "question.answered": z.object({
    questionId: z.string(),
    version: z.number().int(),
    option: z.number().int().nullable(),
    text: z.string().nullable(),
    blocking: z.boolean(),
  }),
  "question.withdrawn": z.object({ questionId: z.string(), blocking: z.boolean() }),
  "delivery.submitted": z.object({
    deliveryId: z.string(),
    number: z.number().int(),
    ...changed,
  }),
  "delivery.withdrawn": z.object({ deliveryId: z.string(), ...changed }),
  "delivery.accepted": z.object({
    deliveryId: z.string(),
    exempt: z.boolean(),
    note: z.string().nullable(),
    result: ResultFields,
    ...changed,
  }),
  "delivery.rejected": z.object({ deliveryId: z.string(), reason: z.string(), ...changed }),
  "comment.created": z.object({ commentId: z.string(), parentId: z.string().nullable() }),
  "comment.updated": z.object({ commentId: z.string() }),
  "comment.resolved": z.object({
    commentId: z.string(),
    discussionId: z.string().nullable(),
    resolved: z.boolean(),
    replyId: z.string().nullable(),
  }),
  "comment.deleted": z.object({
    commentId: z.string(),
    discussionId: z.string().nullable(),
    commentSeq: z
      .number()
      .int()
      .describe(tr("该评论发表时的位置", "Position when the comment was posted")),
  }),
  "reaction.updated": z.object({ source: TextSource, emoji: z.string(), on: z.boolean() }),
  "mention.created": z.object({ memberId: z.string(), source: TextSource }),
  "reply.created": z.object({
    memberId: z.string(),
    commentId: z.string(),
    parentId: z.string(),
    discussionId: z.string().nullable(),
  }),
  "discussion.updated": z.object({
    discussionId: z.string(),
    action: z.enum(["created", "edited", "replied"]),
    commentId: z.string().nullable(),
  }),
  "document.updated": z.object({
    documentId: z.string(),
    title: z.string(),
    action: z.enum(["created", "edited", "archived", "restored"]),
  }),
  "graph.updated": z.object({
    graphId: z.string(),
    name: z.string(),
    action: z.enum(["created", "edited", "archived", "restored", "defined", "written", "deleted"]),
    nodes: z.number().int().describe(tr("改动的节点数", "Nodes changed")),
    links: z.number().int().describe(tr("改动的关系数", "Links changed")),
  }),
  "project_update.updated": z.object({
    updateId: z.string(),
    health: ProjectHealth,
    action: z.enum(["created", "edited", "deleted"]),
  }),
  "milestone.updated": z.object({
    milestoneId: z.string(),
    name: z.string(),
    action: z.enum(["created", "edited", "deleted"]),
  }),
  "cycle.updated": z.object({
    cycleId: z.string(),
    teamId: z.string(),
    number: z.number().int(),
    action: z.enum(["created", "edited", "closed", "deleted"]),
  }),
  "settings.updated": z.object({
    object: SettingsObject,
    id: z.string(),
    name: z
      .string()
      .describe(
        tr(
          "凭据和重设密码的链接为所属成员的 handle，邀请为所带的团队",
          "The member's handle for a credential or password reset link, and the teams for an invite",
        ),
      ),
    action: z.enum(["created", "edited", "deleted", "revoked"]),
    changes: Changes,
  }),
  "view.entered": viewChange,
  "view.left": viewChange,
  "view.changed": viewChange,
} as const satisfies Record<string, z.ZodObject>;

export type EventPayloads = { [T in keyof typeof payloads]: z.infer<(typeof payloads)[T]> };
export type EventType = keyof EventPayloads;
export type ViewEventType = Extract<EventType, `view.${string}`>;
export type ListedEventType = Exclude<EventType, ViewEventType>;

const isViewEvent = (type: EventType): type is ViewEventType => type.startsWith("view.");
const EVENT_TYPES = Object.keys(payloads) as EventType[];
/** event.list 能返回的事件。视图事件经 view.changes 读取。 */
export const LISTED_EVENTS = EVENT_TYPES.filter(
  (type): type is ListedEventType => !isViewEvent(type),
);

const envelope = {
  seq: z.number().int(),
  id: z.string(),
  commitId: z.string(),
  projectId: z.string().nullable(),
  issueId: z.string().nullable(),
  identifier: z.string().nullable().describe(tr("Issue 编号", "Issue identifier")),
  by: SessionRef.nullable(),
  causeId: z.string().nullable(),
  at: Timestamp,
};
type Envelope = z.infer<z.ZodObject<typeof envelope>>;
type EventOf<T extends EventType> = {
  [K in T]: Envelope & { type: K; payload: EventPayloads[K] };
}[T];

/** 单个事件类型的完整形状。 */
export const eventSchema = (type: EventType) =>
  z.object({ ...envelope, type: z.literal(type), payload: payloads[type] });

/** 判别联合的静态类型由 EventOf 给出，zod 推不出由数组生成的联合。 */
const unionOf = <T extends EventType>(types: T[]) =>
  z.discriminatedUnion(
    "type",
    types.map(eventSchema) as [ReturnType<typeof eventSchema>],
  ) as unknown as z.ZodType<EventOf<T>>;

/** 操作事件，按 type 区分载荷。 */
export type HistoryEntry = EventOf<ListedEventType>;
export const HistoryEntry = unionOf(LISTED_EVENTS);

/** Issue 进入、离开视图，或在视图中有更新。 */
export type ViewChange = EventOf<ViewEventType>;
export const ViewChange = unionOf(EVENT_TYPES.filter(isViewEvent));
