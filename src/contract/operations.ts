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
const ClaimKey = text.describe("领取 ID，即领取响应或 claim.mine 中的 claim.id");
const QuestionKey = text.describe("提问 ID");
const DeliveryKey = text.describe("交付 ID，见 Issue 详情的 deliveries");

export const DependencyConditionInput = z
  .object({ upstream: IssueKey, field: FieldName.optional(), equals: ResultValue.optional() })
  .refine((c) => (c.field === undefined) === (c.equals === undefined), {
    message: "field 与 equals 必须同时提供",
  });
export const DependenciesInput = z.object({
  mode: z.enum(["all", "any"]).default("all"),
  conditions: z.array(DependencyConditionInput),
});

const issueFields = {
  title: text,
  description: z.string(),
  acceptance: z.string().describe("验收标准，Markdown"),
  priority: Priority,
  dueDate: date.nullable(),
  milestone: MilestoneKey.nullable(),
  cycle: CycleKey.nullable().describe("周期 ID、所属团队内的编号，或 current"),
  parent: IssueKey.nullable(),
  related: z.array(IssueKey).describe("整体替换"),
  dependencies: DependenciesInput.describe("整体替换"),
  reviewMode: ReviewMode.nullable().describe("为空时沿用项目默认值"),
};

export const EventTypes = z.array(z.enum(LISTED_EVENTS)).min(1).describe("只返回这些类型");

const IssueResult = z.object({ issue: Issue });
const ClaimResult = z.object({ claim: Claim, issue: IssueDetail, project: ProjectBrief });
const QuestionResult = z.object({ question: Question, issue: Issue });
const DeliveryResult = z.object({ delivery: Delivery, issue: Issue });

export const operations = {
  "project.create": define(
    "新建项目，附带默认状态",
    z.object({
      key: z.string().regex(/^[A-Z][A-Z0-9]{0,9}$/, "短码为 1–10 位大写字母或数字，以字母开头"),
      name: text,
      goal: z.string().default(""),
      description: z.string().default(""),
      links: Links.default([]),
      state: ProjectState.default("active"),
      priority: Priority.default("none"),
      startDate: date.nullable().default(null),
      targetDate: date.nullable().default(null),
      lead: MemberKey.optional().describe("项目负责人"),
      team: TeamKey.optional(),
      labels: z.array(z.string()).default([]).describe("标签 ID"),
      reviewMode: ReviewMode.default("peer"),
      stallMinutes: z.number().int().positive().default(120),
    }),
    z.object({ project: Project }),
  ),
  "project.update": define(
    "修改项目属性、团队、标签、健康度或一句话现状。换团队会让任务移出原团队未结束的周期。只有人能修改默认验收方式",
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
      addLabels: z.array(z.string()).optional().describe("标签 ID。单选组会替换原标签"),
      removeLabels: z.array(z.string()).optional(),
      reviewMode: ReviewMode.optional(),
      stallMinutes: z.number().int().positive().optional(),
      progress: text.nullable().optional(),
    }),
    z.object({ project: Project }),
  ),
  "label_group.create": define(
    "新建标签组",
    z.object({ name: text, exclusive: z.boolean().default(false) }),
    z.object({ group: z.object({ id: z.string(), name: z.string(), exclusive: z.boolean() }) }),
  ),
  "label.create": define(
    "新建标签",
    z.object({
      name: text,
      group: text.optional().describe("标签组 ID"),
      color: z.string().optional(),
      description: z.string().default(""),
    }),
    z.object({ label: Label }),
  ),

  "issue.create": define(
    "新建 Issue，位于待整理或待办",
    z.object({
      project: ProjectKey,
      title: text,
      template: TemplateKey.optional().describe(
        "模板 ID，见 template.list。填写的优先于模板，标签合并",
      ),
      description: issueFields.description.optional(),
      acceptance: issueFields.acceptance.optional(),
      status: StatusKey.optional().describe("待整理或待办阶段的状态，默认待办"),
      priority: Priority.optional(),
      dueDate: issueFields.dueDate.default(null),
      labels: z.array(z.string()).default([]).describe("标签 ID"),
      assignee: MemberKey.optional(),
      parent: IssueKey.optional(),
      milestone: MilestoneKey.optional(),
      cycle: CycleKey.optional(),
      related: issueFields.related.default([]),
      dependencies: issueFields.dependencies.optional(),
      discoveredFrom: IssueKey.optional().describe("在做哪条 Issue 时发现"),
      reviewMode: ReviewMode.optional(),
      links: Links.default([]),
      draft: DraftKey,
    }),
    IssueResult,
  ),
  "issue.update": define(
    "修改 Issue 属性。进入进行中、待审核、已完成须用领取、交付、验收",
    z.object({
      issue: IssueKey,
      version: z.number().int().describe("读取时的版本"),
      title: issueFields.title.optional(),
      description: issueFields.description.optional(),
      acceptance: issueFields.acceptance.optional(),
      status: StatusKey.optional().describe("待整理与待办之间，或同一阶段内切换"),
      priority: Priority.optional(),
      dueDate: issueFields.dueDate.optional(),
      addLabels: z.array(z.string()).optional().describe("标签 ID。单选组会替换原标签"),
      removeLabels: z.array(z.string()).optional(),
      parent: issueFields.parent.optional(),
      milestone: issueFields.milestone.optional(),
      cycle: issueFields.cycle.optional(),
      related: issueFields.related.optional(),
      dependencies: issueFields.dependencies.optional(),
      reviewMode: issueFields.reviewMode.optional(),
      addLinks: Links.optional().describe("PR、设计稿、文档等。网址已存在时更新标题"),
      removeLinks: z.array(z.string()).optional().describe("要移除的网址"),
    }),
    IssueResult,
  ),
  "issue.update_many": define(
    "对多条 Issue 做相同的修改，全部成功或全部不改",
    z
      .object({
        issues: z.array(IssueKey).min(1).max(200),
        status: StatusKey.optional().describe("限待整理与待办之间，或同一阶段内切换"),
        priority: Priority.optional(),
        assignee: MemberKey.nullable().optional(),
        dueDate: issueFields.dueDate.optional(),
        addLabels: z.array(z.string()).optional().describe("标签 ID。单选组会替换原标签"),
        removeLabels: z.array(z.string()).optional(),
        parent: issueFields.parent.optional(),
        milestone: issueFields.milestone.optional(),
        cycle: issueFields.cycle.optional(),
      })
      .refine(({ issues: _, ...changes }) => Object.values(changes).some((v) => v !== undefined), {
        message: "须给出至少一项修改",
      }),
    z.object({ issues: z.array(Issue) }),
  ),
  "issue.reorder": define(
    "调整手动排序。同一优先级内，issue.claim_next 按此次序领取",
    z
      .object({
        issue: IssueKey,
        before: IssueKey.optional().describe("排到这条之前"),
        after: IssueKey.optional().describe("排到这条之后"),
      })
      .refine((r) => (r.before === undefined) !== (r.after === undefined), {
        message: "before 与 after 须给出一个",
      }),
    IssueResult,
  ),
  "issue.move": define(
    "连同子任务移到另一个项目，得到新编号，旧编号继续有效。会离开原来的父任务和里程碑",
    z.object({ issue: IssueKey, project: ProjectKey }),
    IssueResult,
  ),
  "issue.assign": define(
    "改经办人。改给他人时结束现有领取并回到待办",
    z.object({ issue: IssueKey, assignee: MemberKey.nullable() }),
    IssueResult,
  ),
  "issue.claim": define(
    "领取指定 Issue，返回开工所需的全部上下文",
    z.object({
      issue: IssueKey,
      startBlockedReason: text.optional().describe("声明带阻塞开工的理由"),
    }),
    ClaimResult,
  ),
  "issue.claim_next": define(
    "原子领取范围内排在最前的可领取 Issue，没有则返回空",
    z.object({
      project: ProjectKey.optional(),
      view: text.optional().describe("视图 ID。只领取其中的 Issue，并按视图排序"),
      filter: Filter.optional().describe("进一步收窄范围"),
    }),
    ClaimResult.nullable(),
  ),
  "issue.cancel": define(
    "取消 Issue，结束领取，撤回待验收的交付和未答复的提问",
    z.object({ issue: IssueKey, reason: text }),
    IssueResult,
  ),
  "issue.mark_duplicate": define(
    "标为与另一条重复并取消。重新打开后不再算重复",
    z.object({ issue: IssueKey, duplicateOf: IssueKey.describe("保留的那条") }),
    IssueResult,
  ),
  "issue.archive": define(
    "归档 Issue，从默认列表隐藏，可恢复。进行中或待审核的不能归档",
    z.object({ issue: IssueKey }),
    IssueResult,
  ),
  "issue.restore": define("恢复已归档的 Issue", z.object({ issue: IssueKey }), IssueResult),
  "issue.reopen": define(
    "重新打开已完成或已取消的 Issue",
    z.object({ issue: IssueKey, reason: text }),
    IssueResult,
  ),

  "claim.takeover": define(
    "接管他人会话的领取",
    z.object({ claim: text.describe("当前领取 ID"), reason: text }),
    ClaimResult,
  ),
  "claim.release": define(
    "释放领取并留下交接说明",
    z.object({ claim: ClaimKey, note: text.describe("交接说明") }),
    IssueResult,
  ),
  "claim.revoke": define("由人收回领取", z.object({ claim: ClaimKey, reason: text }), IssueResult),
  "progress.report": define("更新一句话现状", z.object({ claim: ClaimKey, text }), IssueResult),

  "question.ask": define(
    "提出需要人拍板的问题",
    z
      .object({
        issue: IssueKey,
        body: text,
        options: z.array(text).max(4).default([]).describe("为空，或 2–4 个选项"),
        recommended: z.number().int().min(0).optional().describe("推荐选项的下标，从 0 开始"),
        blocking: z.boolean().default(false),
        addressee: MemberKey.optional().describe(
          "答复对象，须为人；默认为项目负责人，没有负责人时送达所有人",
        ),
      })
      .refine((q) => q.options.length !== 1, { message: "选项须为 2–4 个", path: ["options"] })
      .refine((q) => q.recommended === undefined || q.recommended < q.options.length, {
        message: "推荐项不在选项内",
        path: ["recommended"],
      }),
    QuestionResult,
  ),
  "question.answer": define(
    "由人答复或改答",
    z
      .object({
        question: QuestionKey,
        option: z.number().int().min(0).optional().describe("选项下标，从 0 开始"),
        text: text.optional(),
      })
      .refine((a) => a.option !== undefined || a.text !== undefined, {
        message: "须选择一项或填写文字",
      }),
    QuestionResult,
  ),
  "question.withdraw": define(
    "撤回未答复的提问",
    z.object({ question: QuestionKey }),
    QuestionResult,
  ),

  "delivery.submit": define(
    "提交验收，结束领取",
    z.object({
      claim: ClaimKey,
      readUpTo: z.number().int().describe("最后读到的位置，取自响应的 position"),
      note: text,
      evidence: Links.default([]).describe("证据链接。没有网址的分支、提交写进 note"),
      result: Result.default({}).describe(
        "结果字段。Issue 详情的 dependents.awaits 列出下游要求的字段和值，须据实填写",
      ),
      reviewer: MemberKey.optional().describe("指定验收人"),
    }),
    DeliveryResult.extend({ unfinishedChildren: z.array(z.string()) }),
  ),
  "delivery.withdraw": define(
    "撤回尚未验收的交付并重新领取",
    z.object({ delivery: DeliveryKey }),
    ClaimResult,
  ),
  "review.accept": define(
    "通过交付，结果生效",
    z.object({
      delivery: DeliveryKey,
      note: text.optional(),
      result: Result.default({}).describe("补充结果字段，不能改写交付者已填的值"),
    }),
    DeliveryResult,
  ),
  "review.reject": define(
    "退回交付",
    z.object({ delivery: DeliveryKey, reason: text }),
    DeliveryResult,
  ),

  "comment.create": define(
    "评论 Issue 或回复评论",
    z.object({
      issue: IssueKey,
      body: Body,
      parent: text.optional().describe("所回复的评论 ID"),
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
  "member.me": define("当前身份", z.object({}), Member),
  "member.list": define("空间成员", z.object({}), z.array(Member)),
  "project.list": define(
    "项目目录",
    z.object({
      view: text.optional().describe("项目视图 ID"),
      filter: ProjectFilter.optional().describe("进一步收窄范围"),
    }),
    z.array(Project),
  ),
  "project.get": define("项目详情", z.object({ project: ProjectKey }), Project),
  "label.list": define("标签词表", z.object({}), z.array(Label)),
  "issue.get": define("Issue 详情", z.object({ issue: IssueKey }), IssueDetail),
  "issue.list": define(
    "按条件查询 Issue",
    z.object({ filter: Filter.optional(), sort: z.array(Sort).optional(), ...page }),
    z.object({ items: z.array(Issue), total: z.number().int(), nextCursor: z.string().nullable() }),
  ),
  "issue.history": define(
    "Issue 的变更历史，按发生顺序",
    z.object({ issue: IssueKey, after: z.number().int().default(0), limit: page.limit }),
    z.array(HistoryEntry),
  ),
  "event.list": define(
    "按发生顺序读取操作事件。不给 after 时只返回当前位置",
    z.object({
      after: z.number().int().min(0).optional().describe("只返回此位置之后的事件，0 为从头"),
      issue: IssueKey.optional(),
      project: ProjectKey.optional(),
      member: MemberKey.optional().describe("只返回该成员的操作"),
      before: z
        .number()
        .int()
        .min(1)
        .optional()
        .describe("由近到远返回此位置之前的事件，用于回顾。不能与 after 同时给出"),
      types: EventTypes.optional(),
      inbox: z.boolean().default(false).describe("只返回送达我收件箱的事件"),
      limit: page.limit,
    }),
    z.object({
      events: z.array(HistoryEntry),
      position: z.number().int().describe("下次从这里继续"),
      hasMore: z.boolean(),
    }),
  ),
  "view.snapshot": define(
    "视图的当前成员和游标，之后用 view.changes 读取进出",
    z.object({
      view: text.describe("视图 ID"),
      limit: page.limit,
      page: z.string().optional().describe("上一页的 nextPage"),
    }),
    z.object({
      items: z.array(Issue).describe("按 ID 排序"),
      cursor: z.string(),
      nextPage: z.string().nullable(),
    }),
  ),
  "view.changes": define(
    "游标之后进入或离开视图的 Issue。不给游标时从现在开始",
    z.object({
      view: text.describe("视图 ID"),
      cursor: z.string().optional(),
      types: z
        .array(z.enum(["entered", "left", "changed"]))
        .min(1)
        .default(["entered", "left"]),
      limit: page.limit,
    }),
    z.object({
      events: z.array(ViewChange),
      cursor: z.string().describe("下次从这里继续"),
      hasMore: z.boolean(),
      resync: z.boolean().describe("历史不可用，需重新读取快照"),
    }),
  ),
  "question.get": define("提问与历次答复", z.object({ question: QuestionKey }), Question),
  "delivery.get": define("交付与验收结论", z.object({ delivery: DeliveryKey }), Delivery),
  "comment.list": define(
    "Issue 的评论",
    z.object({
      issue: IssueKey,
      after: z.number().int().default(0).describe("只返回此位置之后的评论"),
    }),
    z.array(Comment),
  ),
  "claim.mine": define(
    "有效领取，默认为本会话",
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
