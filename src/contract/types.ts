import { z } from "zod";
import { appearance } from "./appearance.ts";
import { text } from "./define.ts";
import { ESTIMATES } from "./estimates.ts";
import { tr } from "./locale.ts";

/** 返回值的形状。GraphQL 类型与 MCP outputSchema 都从这里生成或对照。 */

export const Phase = z.enum(["backlog", "todo", "in_progress", "in_review", "done", "canceled"]);
export type Phase = z.infer<typeof Phase>;

export const Priority = z.enum(["urgent", "high", "normal", "low", "none"]);
export type Priority = z.infer<typeof Priority>;

export const Estimate = z
  .number()
  .int()
  .refine((points) => ESTIMATES.includes(points), {
    error: () => tr("点数须为 1、2、3、5、8 之一", "Points must be one of 1, 2, 3, 5 and 8"),
  })
  .describe(
    tr(
      "预估点数，1、2、3、5、8 之一。所属团队开启预估时网页才显示",
      "Estimate in points: 1, 2, 3, 5 or 8. The web app shows it only when the team uses estimates",
    ),
  );

export const MemberKind = z.enum(["human", "agent"]);
export type MemberKind = z.infer<typeof MemberKind>;

/** peer 他人验收，human 人工验收，none 免验收。 */
export const ReviewMode = z
  .enum(["peer", "human", "none"])
  .describe(
    tr(
      "peer 由交付会话以外的人或 Agent 验收，human 只能由人，none 免验收",
      "peer: reviewed by a human or an agent other than the delivering session. human: only by a human. none: no review",
    ),
  );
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

export const Timestamp = z.string().describe("ISO 8601, UTC");
export const ResultValue = z.union([z.string(), z.number(), z.boolean()]);
export type ResultValue = z.infer<typeof ResultValue>;
export const ResultFields = z.record(z.string(), ResultValue);
export type ResultFields = z.infer<typeof ResultFields>;

export const LinkItem = z.object({ title: z.string(), url: z.string() });
export type LinkItem = z.infer<typeof LinkItem>;
export const LinkInput = LinkItem.extend({
  title: text.describe(
    tr(
      "所指内容的真实标题，如文档名；Issue 和 PR 前面写上编号，如 #23 结账页白屏。原样显示，平台图标会自动加上",
      "Actual title of the linked content, such as the document name. Start issues and pull requests with their number, e.g. #23 Blank checkout page. Shown as written, with the platform icon added",
    ),
  ),
  url: z.url({ protocol: /^https?$/ }),
});

export const MemberRef = z.object({
  id: z.string(),
  handle: z.string(),
  name: z.string(),
  kind: MemberKind,
});
export type MemberRef = z.infer<typeof MemberRef>;

/** 成员目录中的一项。 */
export const Member = MemberRef.extend({
  scope: z
    .string()
    .describe(tr("工作范围说明，如负责前端", "Scope of work, e.g. owns the frontend")),
  disabled: z
    .boolean()
    .describe(tr("已停用，不能再指派", "Disabled, and can no longer be assigned")),
  admin: z
    .boolean()
    .describe(
      tr(
        "管理员，能邀请和管理其他人的账号",
        "Admin, who can invite people and manage their accounts",
      ),
    ),
});
export type Member = z.infer<typeof Member>;

/** 当前身份。 */
export const Me = Member.extend({
  hasPassword: z.boolean().describe(tr("已设置登录密码", "Has set a password")),
});
export type Me = z.infer<typeof Me>;

export const SessionRef = z.object({
  id: z.string(),
  key: z
    .string()
    .describe(
      tr(
        "客户端提供的会话标识；人在 Web 的操作为 web",
        "Session key provided by the client. web for humans using the web app",
      ),
    ),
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

export const TeamRef = z.object({
  id: z.string(),
  key: z.string(),
  name: z.string(),
  ...appearance,
});
export type TeamRef = z.infer<typeof TeamRef>;

export const CycleRef = z.object({
  id: z.string(),
  number: z
    .number()
    .int()
    .describe(tr("团队内的编号，从 1 开始", "Number within the team, starting at 1")),
  name: z.string().nullable(),
  teamKey: z.string(),
});
export type CycleRef = z.infer<typeof CycleRef>;

export const Milestone = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  targetDate: z.string().nullable(),
  completion: Completion.describe(
    tr(
      "其中全部未取消的任务，未完成就归档的不算",
      "All issues in it that are not canceled. Issues archived before they were done are left out",
    ),
  ),
});
export type Milestone = z.infer<typeof Milestone>;

/** 每次领取都会带上，因此限制长度。 */
export const Guidance = z
  .string()
  .max(8000)
  .describe(
    tr(
      "给 Agent 的说明，Markdown，领取任务时随响应给出。只有人能修改",
      "Guidance for agents in Markdown, returned with every claim. Only a human can change it",
    ),
  );

export const Project = z.object({
  id: z.string(),
  key: z.string(),
  name: z.string(),
  ...appearance,
  goal: z.string(),
  description: z.string(),
  repositories: z.array(z.string()).describe(tr("代码仓库的地址", "Code repository URLs")),
  links: z.array(LinkItem),
  state: ProjectState,
  priority: Priority,
  health: ProjectHealth.nullable(),
  startDate: z.string().nullable(),
  targetDate: z.string().nullable(),
  lead: MemberRef.nullable(),
  reviewMode: ReviewMode,
  stallMinutes: z.number().int(),
  progress: z.string().nullable().describe(tr("一句话现状", "One-line progress")),
  guidance: Guidance,
  statuses: z.array(StatusRef),
  team: TeamRef.nullable(),
  labels: z.array(LabelRef),
  milestones: z.array(Milestone),
  completion: Completion,
  lastUpdateAt: Timestamp.nullable().describe(
    tr("最近一条项目动态的时间", "Time of the latest project update"),
  ),
  version: z.number().int(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  endedAt: Timestamp.nullable().describe(
    tr("进入已完成或已取消的时间", "Time it was done or canceled"),
  ),
  archivedAt: Timestamp.nullable(),
  deletedAt: Timestamp.nullable().describe(
    tr(
      "被自动清理删除的时间，删除的同时视为归档",
      "When automatic cleanup deleted it. A deleted project also counts as archived",
    ),
  ),
});
export type Project = z.infer<typeof Project>;

/** 领取时随响应给出，代码位置等约定通常写在项目说明里。 */
export const ProjectBrief = Project.pick({
  key: true,
  name: true,
  goal: true,
  description: true,
  repositories: true,
  links: true,
});
export type ProjectBrief = z.infer<typeof ProjectBrief>;

export const IssueRef = z.object({
  id: z.string(),
  identifier: z.string().describe(tr("显示编号，如 WEB-42", "Display identifier, e.g. WEB-42")),
  title: z.string(),
  phase: Phase,
});
export type IssueRef = z.infer<typeof IssueRef>;

export const Claim = z.object({
  id: z.string(),
  issueId: z.string(),
  session: SessionRef,
  startedAt: Timestamp,
  blockedReason: z
    .string()
    .nullable()
    .describe(tr("带阻塞开工的理由", "Reason for starting while blocked")),
  progress: z
    .object({ text: z.string(), at: Timestamp })
    .nullable()
    .describe(tr("这次领取中最近一句进展", "Latest one-line progress of this claim")),
  endedAt: Timestamp.nullable(),
  endReason: ClaimEndReason.nullable(),
  endNote: z
    .string()
    .nullable()
    .describe(
      tr(
        "交接说明，或接管、收回的原因",
        "Handoff note, or the reason it was taken over or revoked",
      ),
    ),
});
export type Claim = z.infer<typeof Claim>;

export const UnmetReason = z.enum(["not_done", "canceled", "result_missing", "result_mismatch"]);
export type UnmetReason = z.infer<typeof UnmetReason>;

/** 直接卡住某条 Issue 的上游。更上层的由它自己的 blockedBy 给出。 */
export const Blocker = IssueRef.extend({
  reason: UnmetReason,
  assignee: MemberRef.nullable(),
  session: SessionRef.nullable().describe(tr("正在做它的会话", "Session working on it")),
});
export type Blocker = z.infer<typeof Blocker>;

/** 重复的间隔。 */
export const Every = z.object({
  count: z.number().int().min(1).max(99).default(1),
  unit: z.enum(["day", "week", "month", "year"]),
});
export type Every = z.infer<typeof Every>;

export const Issue = IssueRef.extend({
  projectId: z.string(),
  projectKey: z.string(),
  status: StatusRef,
  priority: Priority,
  estimate: Estimate.nullable(),
  labels: z.array(LabelRef),
  creator: MemberRef,
  assignee: MemberRef.nullable(),
  parentId: z.string().nullable(),
  subIssues: Completion.describe(
    tr(
      "直接子任务的完成数，不含已取消和未完成就归档的",
      "Completion of direct sub-issues, excluding canceled ones and ones archived before they were done",
    ),
  ),
  dueDate: z.string().nullable(),
  milestone: z.object({ id: z.string(), name: z.string() }).nullable(),
  cycle: CycleRef.nullable(),
  blocked: z.boolean(),
  blockedBy: z
    .array(Blocker)
    .describe(
      tr("被哪些上游卡住，未被阻塞时为空", "Upstream issues blocking it. Empty when not blocked"),
    ),
  claimable: z.boolean(),
  unattendedSince: Timestamp.nullable().describe(
    tr("未接手时，从何时开始等待", "When unattended, since when it has been waiting"),
  ),
  stalled: z.boolean(),
  openQuestions: z.number().int(),
  reports: z
    .number()
    .int()
    .nullable()
    .describe(
      tr(
        "几个会话反馈过，含被标为重复的。不是产品反馈时为空",
        "How many sessions reported it, duplicates included. Null when it is not product feedback",
      ),
    ),
  awaitingAnswerFrom: z
    .array(MemberRef)
    .describe(tr("未答复提问指定的答复对象", "Members whom the open questions are addressed to")),
  claim: Claim.nullable().describe(tr("当前有效领取", "Current active claim")),
  endedAt: Timestamp.nullable().describe(
    tr("进入已完成或已取消的时间", "Time it was done or canceled"),
  ),
  archivedAt: Timestamp.nullable(),
  deletedAt: Timestamp.nullable().describe(
    tr(
      "删除时间，删除的同时视为归档",
      "When it was deleted. A deleted issue also counts as archived",
    ),
  ),
  version: z.number().int(),
  createdAt: Timestamp,
  updatedAt: Timestamp.describe(tr("最近活动时间", "Time of the latest activity")),
});
export type Issue = z.infer<typeof Issue>;

export const DependencyCondition = z.object({
  upstream: IssueRef,
  field: z.string().nullable(),
  equals: ResultValue.nullable(),
  actual: ResultValue.nullable(),
  satisfied: z.boolean(),
  reason: UnmetReason.nullable(),
  answersChangedSince: z
    .boolean()
    .describe(
      tr(
        "上游已验收，但它的答复在交付后有变，结果可能过时",
        "The upstream was accepted, but one of its answers changed after the delivery, so its result may be out of date",
      ),
    ),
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
  option: z
    .number()
    .int()
    .nullable()
    .describe(tr("所选选项的下标，从 0 开始", "Index of the chosen option, starting at 0")),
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
  addressee: MemberRef.nullable().describe(
    tr("为空表示任何人都可答复", "Null when anyone can answer"),
  ),
  askedBy: SessionRef,
  state: z.enum(["open", "answered", "withdrawn"]),
  answers: z
    .array(QuestionAnswer)
    .describe(
      tr(
        "按版本升序，最后一条为当前答复",
        "In ascending order of version. The last one is the current answer",
      ),
    ),
  createdAt: Timestamp,
});
export type Question = z.infer<typeof Question>;

export const Review = z.object({
  verdict: z.enum(["accepted", "rejected"]),
  by: SessionRef.nullable().describe(tr("免验收时为空", "Null when no review was needed")),
  exempt: z.boolean(),
  note: z.string().nullable(),
  at: Timestamp,
});
export type Review = z.infer<typeof Review>;

export const Delivery = z.object({
  id: z.string(),
  issueId: z.string(),
  number: z.number().int().describe(tr("第几次交付，从 1 开始", "Delivery number, starting at 1")),
  by: SessionRef,
  note: z.string(),
  evidence: z.array(LinkItem),
  result: ResultFields.describe(tr("含验收者补充的字段", "Includes fields added by the reviewer")),
  state: z.enum(["pending", "accepted", "rejected", "withdrawn"]),
  review: Review.nullable(),
  answersChangedSince: z
    .boolean()
    .describe(tr("答复在交付后有变", "An answer changed after the delivery")),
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
      replyId: z.string().nullable().describe(tr("由哪条回复解决", "The reply that resolved it")),
    })
    .nullable()
    .describe(
      tr("话题已解决。只有顶层评论会有", "The thread is resolved. Only on top-level comments"),
    ),
  deleted: z
    .boolean()
    .describe(
      tr(
        "作者已删除，因仍有回复而保留空位",
        "Deleted by its author. The placeholder stays because it has replies",
      ),
    ),
});
export type CommentState = z.infer<typeof CommentState>;

export const Comment = CommentState.extend({
  id: z.string(),
  issueId: z.string(),
  parentId: z.string().nullable(),
  by: SessionRef,
  body: z.string(),
  seq: z.number().int().describe(tr("增量读取的位置", "Position for incremental reads")),
  createdAt: Timestamp,
  editedAt: Timestamp.nullable(),
});
export type Comment = z.infer<typeof Comment>;

export const GraphRef = z.object({ id: z.string(), name: z.string() });
export type GraphRef = z.infer<typeof GraphRef>;

export const GraphNodeRef = z.object({
  id: z
    .string()
    .describe(
      tr(
        "在正文中写 [名称](/node/<ID>) 即引用该节点",
        "Write [name](/node/<ID>) in a text to refer to the node",
      ),
    ),
  key: z.string().describe(tr("图谱内唯一", "Unique within the graph")),
  name: z.string(),
  type: z.string().describe(tr("类型的名称", "Name of its type")),
  graph: GraphRef,
});
export type GraphNodeRef = z.infer<typeof GraphNodeRef>;

/** 一次反馈提交。规则见 docs/design/feedback.md。 */
export const Feedback = z.object({
  id: z.string(),
  by: SessionRef,
  at: Timestamp,
  problem: z.string(),
  suggestion: z.string(),
  client: z.string().nullable(),
  trace: z
    .string()
    .nullable()
    .describe(
      tr(
        "当时的轨迹，30 天内可用 trace.calls 读全部经过",
        "The trace at the time. trace.calls reads all of it for 30 days",
      ),
    ),
  calls: z
    .array(
      z.object({
        operation: z.string(),
        input: z.string().describe(tr("JSON，已截短", "JSON, shortened")),
        issue: z.string().nullable(),
        error: z.string().nullable(),
        at: Timestamp,
      }),
    )
    .describe(
      tr("提交前最近的几步和出错的步骤", "The last steps before it, and the ones that failed"),
    ),
});
export type Feedback = z.infer<typeof Feedback>;

/** 详情，也是领取响应：一次给出开工需要的全部上下文。 */
export const IssueDetail = Issue.extend({
  description: z.string(),
  acceptance: z.string(),
  reviewMode: z.object({ override: ReviewMode.nullable(), effective: ReviewMode }),
  recurrence: z
    .object({ id: z.string(), every: Every, nextDue: z.string() })
    .nullable()
    .describe(tr("所属的定时任务", "The recurring issue it belongs to")),
  parent: IssueRef.nullable(),
  ancestors: z.array(IssueRef).describe(tr("父级路径，最上层在前", "Parent path, topmost first")),
  children: z.array(IssueRef),
  related: z.array(IssueRef),
  discoveredFrom: IssueRef.nullable(),
  duplicateOf: IssueRef.nullable().describe(
    tr("与哪条重复，处理以那条为准", "The issue this duplicates, where the work continues"),
  ),
  duplicates: z
    .array(IssueRef)
    .describe(tr("被标为与本任务重复的", "Issues marked as duplicates of this one")),
  links: z.array(LinkItem),
  dependencies: Dependencies,
  dependents: z
    .array(
      IssueRef.extend({
        awaits: z
          .array(AwaitedResult)
          .describe(
            tr(
              "要求本任务交付的结果字段，为空表示只等完成",
              "Result fields this issue must deliver. Empty when only completion is needed",
            ),
          ),
      }),
    )
    .describe(tr("等待本任务的下游", "Downstream issues waiting for this one")),
  reactions: z.array(Reaction).describe(tr("对描述的表情", "Reactions to the description")),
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
  humanComments: z
    .array(Comment)
    .describe(tr("人的评论，按发生顺序", "Comments by humans, in order")),
  documents: z
    .array(z.object({ id: z.string(), title: z.string() }))
    .describe(
      tr(
        "正文提到该 Issue 的文档，用 document.get 读取",
        "Documents that mention this issue. Read them with document.get",
      ),
    ),
  nodes: z
    .array(GraphNodeRef.extend({ fields: ResultFields }))
    .describe(
      tr(
        "描述、验收标准、评论和提问引用的图谱节点，用 graph.node 看它的关系",
        "Graph nodes referred to in the description, acceptance criteria, comments and questions. Use graph.node for their links",
      ),
    ),
  feedback: z
    .array(Feedback)
    .describe(
      tr("最近 10 次反馈提交，最近的在前", "The latest 10 feedback reports, most recent first"),
    ),
  followers: z
    .array(MemberRef)
    .describe(
      tr(
        "关注者，创建、评论或被提及后自动关注",
        "Followers. Creating, commenting or being mentioned follows automatically",
      ),
    ),
  pastClaims: z
    .array(Claim)
    .describe(
      tr(
        "已结束的领取，含交接说明，最近的在前",
        "Ended claims with their handoff notes, most recent first",
      ),
    ),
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
