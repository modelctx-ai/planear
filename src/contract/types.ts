import { z } from "zod";

/** 返回值的形状。GraphQL 类型与 MCP outputSchema 都从这里生成或对照。 */

export const Phase = z.enum(["backlog", "todo", "in_progress", "in_review", "done", "canceled"]);
export type Phase = z.infer<typeof Phase>;

export const Priority = z.enum(["urgent", "high", "normal", "low", "none"]);
export type Priority = z.infer<typeof Priority>;

export const MemberKind = z.enum(["human", "agent"]);
export type MemberKind = z.infer<typeof MemberKind>;

/** peer 他人验收，human 人工验收，none 免验收。 */
export const ReviewMode = z
  .enum(["peer", "human", "none"])
  .describe("peer 由交付会话以外的人或 Agent 验收，human 只能由人，none 免验收");
export type ReviewMode = z.infer<typeof ReviewMode>;

export const ProjectState = z.enum(["planned", "active", "paused", "completed", "canceled"]);
export type ProjectState = z.infer<typeof ProjectState>;

/** 正常、有风险、偏离。由人或 Agent 填写。 */
export const ProjectHealth = z.enum(["on_track", "at_risk", "off_track"]);
export type ProjectHealth = z.infer<typeof ProjectHealth>;

export const ClaimEndReason = z.enum([
  "released",
  "revoked",
  "taken_over",
  "reassigned",
  "delivered",
  "canceled",
]);
export type ClaimEndReason = z.infer<typeof ClaimEndReason>;

export const Timestamp = z.string().describe("ISO 8601，UTC");
export const ResultValue = z.union([z.string(), z.number(), z.boolean()]);
export type ResultValue = z.infer<typeof ResultValue>;
export const ResultFields = z.record(z.string(), ResultValue);
export type ResultFields = z.infer<typeof ResultFields>;

export const LinkItem = z.object({ title: z.string(), url: z.string() });
export type LinkItem = z.infer<typeof LinkItem>;

export const MemberRef = z.object({
  id: z.string(),
  handle: z.string(),
  name: z.string(),
  kind: MemberKind,
});
export type MemberRef = z.infer<typeof MemberRef>;

/** 成员目录中的一项。 */
export const Member = MemberRef.extend({
  scope: z.string().describe("工作范围说明，如负责前端"),
  disabled: z.boolean().describe("已停用，不能再指派"),
});
export type Member = z.infer<typeof Member>;

export const SessionRef = z.object({
  id: z.string(),
  key: z.string().describe("客户端提供的会话标识；人在 Web 的操作为 web"),
  name: z.string().nullable(),
  member: MemberRef,
});
export type SessionRef = z.infer<typeof SessionRef>;

export const StatusRef = z.object({ id: z.string(), name: z.string(), phase: Phase });
export type StatusRef = z.infer<typeof StatusRef>;

export const LabelRef = z.object({
  id: z.string(),
  name: z.string(),
  color: z.string().nullable(),
  disabled: z.boolean(),
  group: z.object({ id: z.string(), name: z.string(), exclusive: z.boolean() }).nullable(),
});
export type LabelRef = z.infer<typeof LabelRef>;

/** 词表中的标签，比挂在 Issue 上的多一份说明。 */
export const Label = LabelRef.extend({ description: z.string() });
export type Label = z.infer<typeof Label>;

export const Completion = z.object({ done: z.number().int(), total: z.number().int() });
export type Completion = z.infer<typeof Completion>;

export const TeamRef = z.object({ id: z.string(), key: z.string(), name: z.string() });
export type TeamRef = z.infer<typeof TeamRef>;

export const CycleRef = z.object({
  id: z.string(),
  number: z.number().int().describe("团队内的编号，从 1 开始"),
  name: z.string().nullable(),
  teamKey: z.string(),
});
export type CycleRef = z.infer<typeof CycleRef>;

export const Milestone = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  targetDate: z.string().nullable(),
  completion: Completion.describe("其中全部未取消、未归档的任务"),
});
export type Milestone = z.infer<typeof Milestone>;

export const Project = z.object({
  id: z.string(),
  key: z.string(),
  name: z.string(),
  goal: z.string(),
  description: z.string(),
  links: z.array(LinkItem),
  state: ProjectState,
  priority: Priority,
  health: ProjectHealth.nullable(),
  startDate: z.string().nullable(),
  targetDate: z.string().nullable(),
  lead: MemberRef.nullable(),
  reviewMode: ReviewMode,
  stallMinutes: z.number().int(),
  progress: z.string().nullable().describe("一句话现状"),
  statuses: z.array(StatusRef),
  team: TeamRef.nullable(),
  labels: z.array(LabelRef),
  milestones: z.array(Milestone),
  completion: Completion,
  lastUpdateAt: Timestamp.nullable().describe("最近一条项目动态的时间"),
  version: z.number().int(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  endedAt: Timestamp.nullable().describe("进入已完成或已取消的时间"),
});
export type Project = z.infer<typeof Project>;

/** 领取时随响应给出，代码位置等约定通常写在项目说明里。 */
export const ProjectBrief = Project.pick({
  key: true,
  name: true,
  goal: true,
  description: true,
  links: true,
});
export type ProjectBrief = z.infer<typeof ProjectBrief>;

export const IssueRef = z.object({
  id: z.string(),
  identifier: z.string().describe("显示编号，如 WEB-42"),
  title: z.string(),
  phase: Phase,
});
export type IssueRef = z.infer<typeof IssueRef>;

export const Claim = z.object({
  id: z.string(),
  issueId: z.string(),
  session: SessionRef,
  startedAt: Timestamp,
  blockedReason: z.string().nullable().describe("带阻塞开工的理由"),
  endedAt: Timestamp.nullable(),
  endReason: ClaimEndReason.nullable(),
  endNote: z.string().nullable().describe("交接说明，或接管、收回的原因"),
});
export type Claim = z.infer<typeof Claim>;

export const UnmetReason = z.enum(["not_done", "canceled", "result_missing", "result_mismatch"]);
export type UnmetReason = z.infer<typeof UnmetReason>;

/** 直接卡住某条 Issue 的上游。更上层的由它自己的 blockedBy 给出。 */
export const Blocker = IssueRef.extend({
  reason: UnmetReason,
  assignee: MemberRef.nullable(),
  session: SessionRef.nullable().describe("正在做它的会话"),
});
export type Blocker = z.infer<typeof Blocker>;

export const Issue = IssueRef.extend({
  projectId: z.string(),
  projectKey: z.string(),
  status: StatusRef,
  priority: Priority,
  labels: z.array(LabelRef),
  creator: MemberRef,
  assignee: MemberRef.nullable(),
  parentId: z.string().nullable(),
  subIssues: Completion.describe("直接子任务的完成数，不含已归档和已取消"),
  dueDate: z.string().nullable(),
  milestone: z.object({ id: z.string(), name: z.string() }).nullable(),
  cycle: CycleRef.nullable(),
  blocked: z.boolean(),
  blockedBy: z.array(Blocker).describe("被哪些上游卡住，未被阻塞时为空"),
  claimable: z.boolean(),
  unattendedSince: Timestamp.nullable().describe("未接手时，从何时开始等待"),
  stalled: z.boolean(),
  openQuestions: z.number().int(),
  awaitingAnswerFrom: z.array(MemberRef).describe("未答复提问指定的答复对象"),
  claim: Claim.nullable().describe("当前有效领取"),
  endedAt: Timestamp.nullable().describe("进入已完成或已取消的时间"),
  archivedAt: Timestamp.nullable(),
  version: z.number().int(),
  createdAt: Timestamp,
  updatedAt: Timestamp.describe("最近活动时间"),
});
export type Issue = z.infer<typeof Issue>;

export const DependencyCondition = z.object({
  upstream: IssueRef,
  field: z.string().nullable(),
  equals: ResultValue.nullable(),
  actual: ResultValue.nullable(),
  satisfied: z.boolean(),
  reason: UnmetReason.nullable(),
});
export type DependencyCondition = z.infer<typeof DependencyCondition>;

export const AwaitedResult = z.object({ field: z.string(), equals: ResultValue });
export type AwaitedResult = z.infer<typeof AwaitedResult>;

export const Dependencies = z.object({
  mode: z.enum(["all", "any"]),
  satisfied: z.boolean(),
  conditions: z.array(DependencyCondition),
});
export type Dependencies = z.infer<typeof Dependencies>;

export const QuestionAnswer = z.object({
  version: z.number().int(),
  option: z.number().int().nullable().describe("所选选项的下标，从 0 开始"),
  text: z.string().nullable(),
  by: MemberRef,
  at: Timestamp,
});
export type QuestionAnswer = z.infer<typeof QuestionAnswer>;

export const Question = z.object({
  id: z.string(),
  issueId: z.string(),
  body: z.string(),
  options: z.array(z.string()),
  recommended: z.number().int().nullable(),
  blocking: z.boolean(),
  addressee: MemberRef.nullable().describe("为空表示任何人都可答复"),
  askedBy: SessionRef,
  state: z.enum(["open", "answered", "withdrawn"]),
  answers: z.array(QuestionAnswer).describe("按版本升序，最后一条为当前答复"),
  createdAt: Timestamp,
});
export type Question = z.infer<typeof Question>;

export const Review = z.object({
  verdict: z.enum(["accepted", "rejected"]),
  by: SessionRef.nullable().describe("免验收时为空"),
  exempt: z.boolean(),
  note: z.string().nullable(),
  at: Timestamp,
});
export type Review = z.infer<typeof Review>;

export const Delivery = z.object({
  id: z.string(),
  issueId: z.string(),
  number: z.number().int().describe("第几次交付，从 1 开始"),
  by: SessionRef,
  note: z.string(),
  evidence: z.array(LinkItem),
  result: ResultFields.describe("含验收者补充的字段"),
  state: z.enum(["pending", "accepted", "rejected", "withdrawn"]),
  review: Review.nullable(),
  answersChangedSince: z.boolean().describe("答复在交付后有变"),
  createdAt: Timestamp,
});
export type Delivery = z.infer<typeof Delivery>;

export const Progress = z.object({ text: z.string(), by: SessionRef, at: Timestamp });
export type Progress = z.infer<typeof Progress>;

export const Reaction = z.object({ emoji: z.string(), members: z.array(MemberRef) });
export type Reaction = z.infer<typeof Reaction>;

/** 评论与讨论回复共有的部分。 */
export const CommentState = z.object({
  reactions: z.array(Reaction),
  resolved: z
    .object({
      by: SessionRef,
      at: Timestamp,
      replyId: z.string().nullable().describe("由哪条回复解决"),
    })
    .nullable()
    .describe("话题已解决。只有顶层评论会有"),
  deleted: z.boolean().describe("作者已删除，因仍有回复而保留空位"),
});
export type CommentState = z.infer<typeof CommentState>;

export const Comment = CommentState.extend({
  id: z.string(),
  issueId: z.string(),
  parentId: z.string().nullable(),
  by: SessionRef,
  body: z.string(),
  seq: z.number().int().describe("增量读取的位置"),
  createdAt: Timestamp,
  editedAt: Timestamp.nullable(),
});
export type Comment = z.infer<typeof Comment>;

/** 详情，也是领取响应：一次给出开工需要的全部上下文。 */
export const IssueDetail = Issue.extend({
  description: z.string(),
  acceptance: z.string(),
  reviewMode: z.object({ override: ReviewMode.nullable(), effective: ReviewMode }),
  parent: IssueRef.nullable(),
  ancestors: z.array(IssueRef).describe("父级路径，最上层在前"),
  children: z.array(IssueRef),
  related: z.array(IssueRef),
  discoveredFrom: IssueRef.nullable(),
  duplicateOf: IssueRef.nullable().describe("与哪条重复，处理以那条为准"),
  duplicates: z.array(IssueRef).describe("被标为与本任务重复的"),
  links: z.array(LinkItem),
  dependencies: Dependencies,
  dependents: z
    .array(
      IssueRef.extend({
        awaits: z.array(AwaitedResult).describe("要求本任务交付的结果字段，为空表示只等完成"),
      }),
    )
    .describe("等待本任务的下游"),
  reactions: z.array(Reaction).describe("对描述的表情"),
  progress: Progress.nullable(),
  questions: z.array(Question),
  deliveries: z.array(Delivery),
  result: z
    .object({
      deliveryId: z.string(),
      note: z.string(),
      evidence: z.array(LinkItem),
      fields: ResultFields,
    })
    .nullable(),
  humanComments: z.array(Comment).describe("人的评论，按发生顺序"),
  documents: z
    .array(z.object({ id: z.string(), title: z.string() }))
    .describe("正文提到该 Issue 的文档，用 document.get 读取"),
  followers: z.array(MemberRef).describe("关注者，创建、评论或被提及后自动关注"),
  pastClaims: z.array(Claim).describe("已结束的领取，含交接说明，最近的在前"),
});
export type IssueDetail = z.infer<typeof IssueDetail>;

/** 持有会话尚未确认读过的新输入。 */
export const UnseenInput = z.object({
  seq: z.number().int(),
  type: z.enum(["comment", "answer", "edit"]),
  by: SessionRef,
  at: Timestamp,
  content: z.record(z.string(), z.unknown()),
});
export type UnseenInput = z.infer<typeof UnseenInput>;

export const Notices = z.object({
  unseen: z.array(UnseenInput),
  unmetDependencies: z.array(DependencyCondition),
});
export type Notices = z.infer<typeof Notices>;
