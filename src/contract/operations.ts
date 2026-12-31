import { z } from "zod";
import {
  Body,
  CycleKey,
  type Definition,
  DraftKey,
  define,
  IssueKey,
  MemberKey,
  MilestoneKey,
  ProjectKey,
  page,
  StatusKey,
  TeamKey,
  text,
} from "./define.ts";
import { documentOperations, documentQueries } from "./documents.ts";
import { HistoryEntry, LISTED_EVENTS, ViewChange } from "./events.ts";
import { exchangeOperations, exchangeQueries } from "./exchange.ts";
import { fileOperations, fileQueries } from "./files.ts";
import { Filter, Sort } from "./filter.ts";
import { tr } from "./locale.ts";
import { organizeOperations, organizeQueries } from "./organize.ts";
import { peopleOperations, peopleQueries } from "./people.ts";
import { projectUpdateOperations, projectUpdateQueries } from "./project-updates.ts";
import { searchQueries } from "./search.ts";
import { ProjectFilter, teamOperations, teamQueries } from "./teams.ts";
import { TemplateKey, templateOperations, templateQueries } from "./templates.ts";
import {
  Claim,
  Comment,
  Delivery,
  Issue,
  IssueDetail,
  Label,
  LinkItem,
  Member,
  Priority,
  Project,
  ProjectBrief,
  ProjectHealth,
  ProjectState,
  Question,
  type ResultFields,
  ResultValue,
  ReviewMode,
} from "./types.ts";

/**
 * 全部写操作与查询的入参、返回。GraphQL 与 MCP 遍历 operations 和 queries 生成各自的接口，
 * 不在接口层添加业务规则。
 */

const date = z.iso.date();
export const LinkInput = LinkItem.extend({ title: text, url: z.url({ protocol: /^https?$/ }) });
const Links = z.array(LinkInput);
const FieldName = text.max(64);
const Result = z.record(FieldName, ResultValue);
const ClaimKey = text.describe(
  tr(
    "领取 ID，即领取响应或 claim.mine 中的 claim.id",
    "Claim ID: claim.id from the claim response or claim.mine",
  ),
);
const QuestionKey = text.describe(tr("提问 ID", "Question ID"));
const DeliveryKey = text.describe(
  tr("交付 ID，见 Issue 详情的 deliveries", "Delivery ID, see deliveries in the issue details"),
);

export const DependencyConditionInput = z
  .object({ upstream: IssueKey, field: FieldName.optional(), equals: ResultValue.optional() })
  .refine((c) => (c.field === undefined) === (c.equals === undefined), {
    error: () => tr("field 与 equals 必须同时提供", "field and equals must be given together"),
  });
export const DependenciesInput = z.object({
  mode: z.enum(["all", "any"]).default("all"),
  conditions: z.array(DependencyConditionInput),
});

const issueFields = {
  title: text,
  description: z.string(),
  acceptance: z.string().describe(tr("验收标准，Markdown", "Acceptance criteria, Markdown")),
  priority: Priority,
  dueDate: date.nullable(),
  milestone: MilestoneKey.nullable(),
  cycle: CycleKey.nullable().describe(
    tr(
      "周期 ID、所属团队内的编号，或 current",
      "Cycle ID, number within the project's team, or current",
    ),
  ),
  parent: IssueKey.nullable(),
  related: z.array(IssueKey).describe(tr("整体替换", "Replaces the whole value")),
  dependencies: DependenciesInput.describe(tr("整体替换", "Replaces the whole value")),
  reviewMode: ReviewMode.nullable().describe(
    tr("为空时沿用项目默认值", "Uses the project default when null"),
  ),
};

export const EventTypes = z
  .array(z.enum(LISTED_EVENTS))
  .min(1)
  .describe(tr("只返回这些类型", "Only return these types"));

const IssueResult = z.object({ issue: Issue });
const ClaimResult = z.object({ claim: Claim, issue: IssueDetail, project: ProjectBrief });
const QuestionResult = z.object({ question: Question, issue: Issue });
const DeliveryResult = z.object({ delivery: Delivery, issue: Issue });

export const operations = {
  "project.create": define(
    tr("新建项目，附带默认状态", "Create a project with default statuses"),
    z.object({
      key: z.string().regex(/^[A-Z][A-Z0-9]{0,9}$/, {
        error: () =>
          tr(
            "短码为 1–10 位大写字母或数字，以字母开头",
            "A key is 1–10 uppercase letters or digits, starting with a letter",
          ),
      }),
      name: text,
      goal: z.string().default(""),
      description: z.string().default(""),
      links: Links.default([]),
      state: ProjectState.default("active"),
      priority: Priority.default("none"),
      startDate: date.nullable().default(null),
      targetDate: date.nullable().default(null),
      lead: MemberKey.optional().describe(tr("项目负责人", "Project lead")),
      team: TeamKey.optional(),
      labels: z.array(z.string()).default([]).describe(tr("标签 ID", "Label ID")),
      reviewMode: ReviewMode.default("peer"),
      stallMinutes: z.number().int().positive().default(120),
    }),
    z.object({ project: Project }),
  ),
  "project.update": define(
    tr(
      "修改项目属性、团队、标签、健康度或一句话现状。换团队会让任务移出原团队未结束的周期。只有人能修改默认验收方式",
      "Update a project's properties, team, labels, health or one-line progress. Changing the team moves issues out of the old team's open cycles. Only a human can change the default review mode",
    ),
    z.object({
      project: ProjectKey,
      version: z.number().int(),
      name: text.optional(),
      goal: z.string().optional(),
      description: z.string().optional(),
      links: Links.optional(),
      state: ProjectState.optional(),
      priority: Priority.optional(),
      health: ProjectHealth.nullable().optional(),
      startDate: date.nullable().optional(),
      targetDate: date.nullable().optional(),
      lead: MemberKey.nullable().optional(),
      team: TeamKey.nullable().optional(),
      addLabels: z
        .array(z.string())
        .optional()
        .describe(
          tr(
            "标签 ID。单选组会替换原标签",
            "Label IDs. In a single-choice group, the new label replaces the old one",
          ),
        ),
      removeLabels: z.array(z.string()).optional(),
      reviewMode: ReviewMode.optional(),
      stallMinutes: z.number().int().positive().optional(),
      progress: text.nullable().optional(),
    }),
    z.object({ project: Project }),
  ),
  "label_group.create": define(
    tr("新建标签组", "Create a label group"),
    z.object({ name: text, exclusive: z.boolean().default(false) }),
    z.object({ group: z.object({ id: z.string(), name: z.string(), exclusive: z.boolean() }) }),
  ),
  "label.create": define(
    tr("新建标签", "Create a label"),
    z.object({
      name: text,
      group: text.optional().describe(tr("标签组 ID", "Label group ID")),
      color: z.string().optional(),
      description: z.string().default(""),
    }),
    z.object({ label: Label }),
  ),

  "issue.create": define(
    tr("新建 Issue，位于待整理或待办", "Create an issue in the backlog or todo phase"),
    z.object({
      project: ProjectKey,
      title: text,
      template: TemplateKey.optional().describe(
        tr(
          "模板 ID，见 template.list。填写的优先于模板，标签合并",
          "Template ID, see template.list. Values you give override the template, and labels are merged",
        ),
      ),
      description: issueFields.description.optional(),
      acceptance: issueFields.acceptance.optional(),
      status: StatusKey.optional().describe(
        tr(
          "待整理或待办阶段的状态，默认待办",
          "A status in the backlog or todo phase. Default: todo",
        ),
      ),
      priority: Priority.optional(),
      dueDate: issueFields.dueDate.default(null),
      labels: z.array(z.string()).default([]).describe(tr("标签 ID", "Label ID")),
      assignee: MemberKey.optional(),
      parent: IssueKey.optional(),
      milestone: MilestoneKey.optional(),
      cycle: CycleKey.optional(),
      related: issueFields.related.default([]),
      dependencies: issueFields.dependencies.optional(),
      discoveredFrom: IssueKey.optional().describe(
        tr("在做哪条 Issue 时发现", "The issue you were working on when you found this"),
      ),
      reviewMode: ReviewMode.optional(),
      links: Links.default([]),
      draft: DraftKey,
    }),
    IssueResult,
  ),
  "issue.update": define(
    tr(
      "修改 Issue 属性。进入进行中、待审核、已完成须用领取、交付、验收",
      "Update an issue's properties. To reach in progress, in review or done, use claim, delivery and review",
    ),
    z.object({
      issue: IssueKey,
      version: z.number().int().describe(tr("读取时的版本", "The version you read")),
      title: issueFields.title.optional(),
      description: issueFields.description.optional(),
      acceptance: issueFields.acceptance.optional(),
      status: StatusKey.optional().describe(
        tr(
          "待整理与待办之间，或同一阶段内切换",
          "Switch between backlog and todo, or within the same phase",
        ),
      ),
      priority: Priority.optional(),
      dueDate: issueFields.dueDate.optional(),
      addLabels: z
        .array(z.string())
        .optional()
        .describe(
          tr(
            "标签 ID。单选组会替换原标签",
            "Label IDs. In a single-choice group, the new label replaces the old one",
          ),
        ),
      removeLabels: z.array(z.string()).optional(),
      parent: issueFields.parent.optional(),
      milestone: issueFields.milestone.optional(),
      cycle: issueFields.cycle.optional(),
      related: issueFields.related.optional(),
      dependencies: issueFields.dependencies.optional(),
      reviewMode: issueFields.reviewMode.optional(),
      addLinks: Links.optional().describe(
        tr(
          "PR、设计稿、文档等。网址已存在时更新标题",
          "Pull requests, designs, documents and so on. Updates the title when the URL already exists",
        ),
      ),
      removeLinks: z.array(z.string()).optional().describe(tr("要移除的网址", "URLs to remove")),
    }),
    IssueResult,
  ),
  "issue.update_many": define(
    tr(
      "对多条 Issue 做相同的修改，全部成功或全部不改",
      "Make the same change to several issues. All succeed or none change",
    ),
    z
      .object({
        issues: z.array(IssueKey).min(1).max(200),
        status: StatusKey.optional().describe(
          tr(
            "限待整理与待办之间，或同一阶段内切换",
            "Only between backlog and todo, or within the same phase",
          ),
        ),
        priority: Priority.optional(),
        assignee: MemberKey.nullable().optional(),
        dueDate: issueFields.dueDate.optional(),
        addLabels: z
          .array(z.string())
          .optional()
          .describe(
            tr(
              "标签 ID。单选组会替换原标签",
              "Label IDs. In a single-choice group, the new label replaces the old one",
            ),
          ),
        removeLabels: z.array(z.string()).optional(),
        parent: issueFields.parent.optional(),
        milestone: issueFields.milestone.optional(),
        cycle: issueFields.cycle.optional(),
      })
      .refine(({ issues: _, ...changes }) => Object.values(changes).some((v) => v !== undefined), {
        error: () => tr("须给出至少一项修改", "Give at least one change"),
      }),
    z.object({ issues: z.array(Issue) }),
  ),
  "issue.reorder": define(
    tr(
      "调整手动排序。同一优先级内，issue.claim_next 按此次序领取",
      "Change the manual order. Within the same priority, issue.claim_next claims in this order",
    ),
    z
      .object({
        issue: IssueKey,
        before: IssueKey.optional().describe(tr("排到这条之前", "Place before this issue")),
        after: IssueKey.optional().describe(tr("排到这条之后", "Place after this issue")),
      })
      .refine((r) => (r.before === undefined) !== (r.after === undefined), {
        error: () => tr("before 与 after 须给出一个", "Give either before or after"),
      }),
    IssueResult,
  ),
  "issue.move": define(
    tr(
      "连同子任务移到另一个项目，得到新编号，旧编号继续有效。会离开原来的父任务和里程碑",
      "Move to another project with its sub-issues. It gets a new identifier and the old one keeps working. It leaves its parent and milestone",
    ),
    z.object({ issue: IssueKey, project: ProjectKey }),
    IssueResult,
  ),
  "issue.assign": define(
    tr(
      "改经办人。改给他人时结束现有领取并回到待办",
      "Change the assignee. Assigning to someone else ends the current claim and returns the issue to todo",
    ),
    z.object({ issue: IssueKey, assignee: MemberKey.nullable() }),
    IssueResult,
  ),
  "issue.claim": define(
    tr(
      "领取指定 Issue，返回开工所需的全部上下文",
      "Claim a specific issue and get all the context needed to start",
    ),
    z.object({
      issue: IssueKey,
      startBlockedReason: text
        .optional()
        .describe(tr("声明带阻塞开工的理由", "Reason for starting while blocked")),
    }),
    ClaimResult,
  ),
  "issue.claim_next": define(
    tr(
      "原子领取范围内排在最前的可领取 Issue，没有则返回空",
      "Atomically claim the first claimable issue in scope. Returns null when there is none",
    ),
    z.object({
      project: ProjectKey.optional(),
      view: text
        .optional()
        .describe(
          tr(
            "视图 ID。只领取其中的 Issue，并按视图排序",
            "View ID. Only claims issues in the view, in the view's order",
          ),
        ),
      filter: Filter.optional().describe(tr("进一步收窄范围", "Narrows the scope further")),
    }),
    ClaimResult.nullable(),
  ),
  "issue.cancel": define(
    tr(
      "取消 Issue，结束领取，撤回待验收的交付和未答复的提问",
      "Cancel an issue, ending its claim and withdrawing pending deliveries and open questions",
    ),
    z.object({ issue: IssueKey, reason: text }),
    IssueResult,
  ),
  "issue.mark_duplicate": define(
    tr(
      "标为与另一条重复并取消。重新打开后不再算重复",
      "Mark as a duplicate of another issue and cancel it. Reopening removes the duplicate mark",
    ),
    z.object({
      issue: IssueKey,
      duplicateOf: IssueKey.describe(tr("保留的那条", "The one to keep")),
    }),
    IssueResult,
  ),
  "issue.archive": define(
    tr(
      "归档 Issue，从默认列表隐藏，可恢复。进行中或待审核的不能归档",
      "Archive an issue, hiding it from default lists. Can be restored. Issues in progress or in review cannot be archived",
    ),
    z.object({ issue: IssueKey }),
    IssueResult,
  ),
  "issue.restore": define(
    tr("恢复已归档的 Issue", "Restore an archived issue"),
    z.object({ issue: IssueKey }),
    IssueResult,
  ),
  "issue.reopen": define(
    tr("重新打开已完成或已取消的 Issue", "Reopen a done or canceled issue"),
    z.object({ issue: IssueKey, reason: text }),
    IssueResult,
  ),

  "claim.takeover": define(
    tr("接管他人会话的领取", "Take over a claim held by another session"),
    z.object({ claim: text.describe(tr("当前领取 ID", "ID of the current claim")), reason: text }),
    ClaimResult,
  ),
  "claim.release": define(
    tr("释放领取并留下交接说明", "Release a claim and leave a handoff note"),
    z.object({ claim: ClaimKey, note: text.describe(tr("交接说明", "Handoff note")) }),
    IssueResult,
  ),
  "claim.revoke": define(
    tr("由人收回领取", "Revoke a claim. Humans only"),
    z.object({ claim: ClaimKey, reason: text }),
    IssueResult,
  ),
  "progress.report": define(
    tr("更新一句话现状", "Update the one-line progress"),
    z.object({ claim: ClaimKey, text }),
    IssueResult,
  ),

  "question.ask": define(
    tr("提出需要人拍板的问题", "Ask a question that needs a human decision"),
    z
      .object({
        issue: IssueKey,
        body: text,
        options: z
          .array(text)
          .max(4)
          .default([])
          .describe(tr("为空，或 2–4 个选项", "Empty, or 2–4 options")),
        recommended: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe(
            tr("推荐选项的下标，从 0 开始", "Index of the recommended option, starting at 0"),
          ),
        blocking: z.boolean().default(false),
        addressee: MemberKey.optional().describe(
          tr(
            "答复对象，须为人；默认为项目负责人，没有负责人时送达所有人",
            "Who should answer. Must be a human. Defaults to the project lead, or everyone when there is no lead",
          ),
        ),
      })
      .refine((q) => q.options.length !== 1, {
        error: () => tr("选项须为 2–4 个", "Give 2–4 options"),
        path: ["options"],
      })
      .refine((q) => q.recommended === undefined || q.recommended < q.options.length, {
        error: () => tr("推荐项不在选项内", "The recommended option is not among the options"),
        path: ["recommended"],
      }),
    QuestionResult,
  ),
  "question.answer": define(
    tr("由人答复或改答", "Answer a question or change the answer. Humans only"),
    z
      .object({
        question: QuestionKey,
        option: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe(tr("选项下标，从 0 开始", "Option index, starting at 0")),
        text: text.optional(),
      })
      .refine((a) => a.option !== undefined || a.text !== undefined, {
        error: () => tr("须选择一项或填写文字", "Choose an option or write text"),
      }),
    QuestionResult,
  ),
  "question.withdraw": define(
    tr("撤回未答复的提问", "Withdraw an unanswered question"),
    z.object({ question: QuestionKey }),
    QuestionResult,
  ),

  "delivery.submit": define(
    tr("提交验收，结束领取", "Submit for review and end the claim"),
    z.object({
      claim: ClaimKey,
      readUpTo: z
        .number()
        .int()
        .describe(
          tr(
            "最后读到的位置，取自响应的 position",
            "The last position read, taken from position in a response",
          ),
        ),
      note: text,
      evidence: Links.default([]).describe(
        tr(
          "证据链接。没有网址的分支、提交写进 note",
          "Links to evidence. Put branches and commits without a URL in note",
        ),
      ),
      result: Result.default({}).describe(
        tr(
          "结果字段。Issue 详情的 dependents.awaits 列出下游要求的字段和值，须据实填写",
          "Result fields. dependents.awaits in the issue details lists the fields and values that downstream issues need. Fill them in truthfully",
        ),
      ),
      reviewer: MemberKey.optional().describe(tr("指定验收人", "Reviewer")),
    }),
    DeliveryResult.extend({ unfinishedChildren: z.array(z.string()) }),
  ),
  "delivery.withdraw": define(
    tr(
      "撤回尚未验收的交付并重新领取",
      "Withdraw a delivery that is not yet reviewed and claim the issue again",
    ),
    z.object({ delivery: DeliveryKey }),
    ClaimResult,
  ),
  "review.accept": define(
    tr("通过交付，结果生效", "Accept a delivery and make its result effective"),
    z.object({
      delivery: DeliveryKey,
      note: text.optional(),
      result: Result.default({}).describe(
        tr(
          "补充结果字段，不能改写交付者已填的值",
          "Additional result fields. Values set by the deliverer cannot be overwritten",
        ),
      ),
    }),
    DeliveryResult,
  ),
  "review.reject": define(
    tr("退回交付", "Reject a delivery"),
    z.object({ delivery: DeliveryKey, reason: text }),
    DeliveryResult,
  ),

  "comment.create": define(
    tr("评论 Issue 或回复评论", "Comment on an issue or reply to a comment"),
    z.object({
      issue: IssueKey,
      body: Body,
      parent: text.optional().describe(tr("所回复的评论 ID", "ID of the comment being replied to")),
      draft: DraftKey,
    }),
    z.object({ comment: Comment, issue: Issue }),
  ),

  ...templateOperations,
  ...documentOperations,
  ...organizeOperations,
  ...teamOperations,
  ...peopleOperations,
  ...exchangeOperations,
  ...projectUpdateOperations,
  ...fileOperations,
} as const satisfies Record<string, Definition>;

export const queries = {
  "member.me": define(tr("当前身份", "Get your own identity"), z.object({}), Member),
  "member.list": define(tr("空间成员", "List workspace members"), z.object({}), z.array(Member)),
  "project.list": define(
    tr("项目目录", "List projects"),
    z.object({
      view: text.optional().describe(tr("项目视图 ID", "Project view ID")),
      filter: ProjectFilter.optional().describe(tr("进一步收窄范围", "Narrows the scope further")),
    }),
    z.array(Project),
  ),
  "project.get": define(
    tr("项目详情", "Get project details"),
    z.object({ project: ProjectKey }),
    Project,
  ),
  "label.list": define(tr("标签词表", "List labels"), z.object({}), z.array(Label)),
  "issue.get": define(
    tr("Issue 详情", "Get issue details"),
    z.object({ issue: IssueKey }),
    IssueDetail,
  ),
  "issue.list": define(
    tr("按条件查询 Issue", "Query issues by filter"),
    z.object({ filter: Filter.optional(), sort: z.array(Sort).optional(), ...page }),
    z.object({ items: z.array(Issue), total: z.number().int(), nextCursor: z.string().nullable() }),
  ),
  "issue.history": define(
    tr("Issue 的变更历史，按发生顺序", "Get the change history of an issue, in order"),
    z.object({ issue: IssueKey, after: z.number().int().default(0), limit: page.limit }),
    z.array(HistoryEntry),
  ),
  "event.list": define(
    tr(
      "按发生顺序读取操作事件。不给 after 时只返回当前位置",
      "Read events in order. Without after, only the current position is returned",
    ),
    z.object({
      after: z
        .number()
        .int()
        .min(0)
        .optional()
        .describe(
          tr(
            "只返回此位置之后的事件，0 为从头",
            "Only return events after this position. 0 starts from the beginning",
          ),
        ),
      issue: IssueKey.optional(),
      project: ProjectKey.optional(),
      member: MemberKey.optional().describe(
        tr("只返回该成员的操作", "Only return actions of this member"),
      ),
      before: z
        .number()
        .int()
        .min(1)
        .optional()
        .describe(
          tr(
            "由近到远返回此位置之前的事件，用于回顾。不能与 after 同时给出",
            "Return events before this position, newest first, for looking back. Cannot be combined with after",
          ),
        ),
      types: EventTypes.optional(),
      inbox: z
        .boolean()
        .default(false)
        .describe(tr("只返回送达我收件箱的事件", "Only return events delivered to my inbox")),
      limit: page.limit,
    }),
    z.object({
      events: z.array(HistoryEntry),
      position: z.number().int().describe(tr("下次从这里继续", "Continue from here next time")),
      hasMore: z.boolean(),
    }),
  ),
  "view.snapshot": define(
    tr(
      "视图的当前成员和游标，之后用 view.changes 读取进出",
      "Get the current members of a view and a cursor. Read later changes with view.changes",
    ),
    z.object({
      view: text.describe(tr("视图 ID", "View ID")),
      limit: page.limit,
      page: z
        .string()
        .optional()
        .describe(tr("上一页的 nextPage", "nextPage from the previous page")),
    }),
    z.object({
      items: z.array(Issue).describe(tr("按 ID 排序", "Sorted by ID")),
      cursor: z.string(),
      nextPage: z.string().nullable(),
    }),
  ),
  "view.changes": define(
    tr(
      "游标之后进入或离开视图的 Issue。不给游标时从现在开始",
      "List issues that entered or left a view after the cursor. Without a cursor, starts from now",
    ),
    z.object({
      view: text.describe(tr("视图 ID", "View ID")),
      cursor: z.string().optional(),
      types: z
        .array(z.enum(["entered", "left", "changed"]))
        .min(1)
        .default(["entered", "left"]),
      limit: page.limit,
    }),
    z.object({
      events: z.array(ViewChange),
      cursor: z.string().describe(tr("下次从这里继续", "Continue from here next time")),
      hasMore: z.boolean(),
      resync: z
        .boolean()
        .describe(
          tr("历史不可用，需重新读取快照", "The history is unavailable. Read the snapshot again"),
        ),
    }),
  ),
  "question.get": define(
    tr("提问与历次答复", "Get a question and all its answers"),
    z.object({ question: QuestionKey }),
    Question,
  ),
  "delivery.get": define(
    tr("交付与验收结论", "Get a delivery and its review"),
    z.object({ delivery: DeliveryKey }),
    Delivery,
  ),
  "comment.list": define(
    tr("Issue 的评论", "List the comments of an issue"),
    z.object({
      issue: IssueKey,
      after: z
        .number()
        .int()
        .default(0)
        .describe(tr("只返回此位置之后的评论", "Only return comments after this position")),
    }),
    z.array(Comment),
  ),
  "claim.mine": define(
    tr("有效领取，默认为本会话", "List active claims, by default those of this session"),
    z.object({ scope: z.enum(["session", "member"]).default("session") }),
    z.array(z.object({ claim: Claim, issue: Issue })),
  ),

  ...templateQueries,
  ...documentQueries,
  ...organizeQueries,
  ...teamQueries,
  ...peopleQueries,
  ...exchangeQueries,
  ...projectUpdateQueries,
  ...fileQueries,
  ...searchQueries,
} as const satisfies Record<string, Definition>;

export type Operations = typeof operations;
export type OperationName = keyof Operations;
export type OperationInput<N extends OperationName> = z.input<Operations[N]["input"]>;
export type OperationArgs<N extends OperationName> = z.output<Operations[N]["input"]>;
export type OperationOutput<N extends OperationName> = z.output<Operations[N]["output"]>;

export type Queries = typeof queries;
export type QueryName = keyof Queries;
export type QueryInput<N extends QueryName> = z.input<Queries[N]["input"]>;
export type QueryArgs<N extends QueryName> = z.output<Queries[N]["input"]>;
export type QueryOutput<N extends QueryName> = z.output<Queries[N]["output"]>;

export type { ResultFields };
