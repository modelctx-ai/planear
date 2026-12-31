import { z } from "zod";
import {
  CycleKey,
  type Definition,
  DraftKey,
  date,
  define,
  FieldName,
  IssueKey,
  MemberKey,
  MilestoneKey,
  ProjectKey,
  page,
  StatusKey,
  text,
} from "./define.ts";
import { HistoryEntry } from "./events.ts";
import { Filter, Sort } from "./filter.ts";
import { tr } from "./locale.ts";
import { IssueResult } from "./results.ts";
import { TemplateKey } from "./template.ts";
import {
  Estimate,
  Issue,
  IssueDetail,
  LinkInput,
  Priority,
  ResultValue,
  ReviewMode,
} from "./types.ts";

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
  estimate: Estimate.nullable(),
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

export const issueOperations = {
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
      estimate: Estimate.optional(),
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
      links: z.array(LinkInput).default([]),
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
      estimate: issueFields.estimate.optional(),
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
      addLinks: z
        .array(LinkInput)
        .optional()
        .describe(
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
      "批量修改多条 Issue，做相同的改动，全部成功或全部不改",
      "Make the same change to several issues in bulk. All succeed or none change",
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
        estimate: issueFields.estimate.optional(),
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
    tr(
      "恢复已归档或已删除的 Issue。一起删除的下级一起恢复",
      "Restore an archived or deleted issue, with the sub-issues deleted along with it",
    ),
    z.object({ issue: IssueKey }),
    IssueResult,
  ),

  "issue.delete": define(
    tr(
      "删除 Issue 和它的全部下级，可用 issue.restore 恢复。只有人能删除，Agent 用 issue.cancel。有人在做的不能删除",
      "Delete issues with all their sub-issues. Undo with issue.restore. Only humans can delete, agents use issue.cancel. Issues in progress cannot be deleted",
    ),
    z.object({ issues: z.array(IssueKey).min(1).max(200) }),
    z.object({
      issues: z
        .array(Issue)
        .describe(tr("删掉的全部任务，含下级", "Every deleted issue, sub-issues included")),
    }),
  ),

  "issue.reopen": define(
    tr("重新打开已完成或已取消的 Issue", "Reopen a done or canceled issue"),
    z.object({ issue: IssueKey, reason: text }),
    IssueResult,
  ),
} as const satisfies Record<string, Definition>;

export const issueQueries = {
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
    tr(
      "Issue 的变更历史，谁在何时改过什么，按发生顺序",
      "Get the change history of an issue: who changed what and when, in order",
    ),
    z.object({ issue: IssueKey, after: z.number().int().default(0), limit: page.limit }),
    z.array(HistoryEntry),
  ),
} as const satisfies Record<string, Definition>;
