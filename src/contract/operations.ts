import type { z } from "zod";
import { claimOperations, claimQueries } from "./claim.ts";
import { commentOperations, commentQueries } from "./comment.ts";
import { cycleOperations, cycleQueries } from "./cycle.ts";
import type { Definition } from "./define.ts";
import { deliveryOperations, deliveryQueries } from "./delivery.ts";
import { discussionOperations, discussionQueries } from "./discussion.ts";
import { documentOperations, documentQueries } from "./document.ts";
import { draftOperations, draftQueries } from "./draft.ts";
import { favoriteOperations, favoriteQueries } from "./favorite.ts";
import { feedQueries } from "./feed.ts";
import { feedbackOperations } from "./feedback.ts";
import { fileOperations, fileQueries } from "./file.ts";
import { followOperations, followQueries } from "./follow.ts";
import { graphOperations, graphQueries } from "./graph.ts";
import { inboxOperations, inboxQueries } from "./inbox.ts";
import { inviteOperations, inviteQueries } from "./invite.ts";
import { issueOperations, issueQueries } from "./issue.ts";
import { issueGroupQueries } from "./issue-group.ts";
import { labelOperations, labelQueries } from "./label.ts";
import { linkQueries } from "./link.ts";
import { memberOperations, memberQueries } from "./member.ts";
import { milestoneOperations } from "./milestone.ts";
import { overviewQueries } from "./overview.ts";
import { progressQueries } from "./progress.ts";
import { projectOperations, projectQueries } from "./project.ts";
import { projectUpdateOperations, projectUpdateQueries } from "./project-update.ts";
import { projectViewOperations, projectViewQueries } from "./project-view.ts";
import { questionOperations, questionQueries } from "./question.ts";
import { reactionOperations } from "./reaction.ts";
import { recurrenceOperations, recurrenceQueries } from "./recurrence.ts";
import { reminderOperations, reminderQueries } from "./reminder.ts";
import { searchQueries } from "./search.ts";
import { statusOperations } from "./status.ts";
import { teamOperations, teamQueries } from "./team.ts";
import { templateOperations, templateQueries } from "./template.ts";
import { textOperations, textQueries } from "./text.ts";
import { traceQueries } from "./trace.ts";
import { viewOperations, viewQueries } from "./view.ts";
import { workspaceOperations, workspaceQueries } from "./workspace.ts";

/**
 * 全部写操作与查询的入参、返回，按对象写在同名文件中。GraphQL 与 MCP 遍历 operations 和 queries
 * 生成各自的接口，不在接口层添加业务规则。
 */
export const operations = {
  ...memberOperations,
  ...inviteOperations,
  ...projectOperations,
  ...labelOperations,
  ...issueOperations,
  ...claimOperations,
  ...questionOperations,
  ...deliveryOperations,
  ...commentOperations,
  ...feedbackOperations,
  ...reactionOperations,
  ...textOperations,
  ...templateOperations,
  ...recurrenceOperations,
  ...reminderOperations,
  ...documentOperations,
  ...graphOperations,
  ...draftOperations,
  ...workspaceOperations,
  ...statusOperations,
  ...viewOperations,
  ...teamOperations,
  ...cycleOperations,
  ...milestoneOperations,
  ...projectViewOperations,
  ...discussionOperations,
  ...favoriteOperations,
  ...followOperations,
  ...inboxOperations,
  ...projectUpdateOperations,
  ...fileOperations,
} as const satisfies Record<string, Definition>;

export const queries = {
  ...memberQueries,
  ...inviteQueries,
  ...projectQueries,
  ...labelQueries,
  ...issueQueries,
  ...claimQueries,
  ...questionQueries,
  ...deliveryQueries,
  ...commentQueries,
  ...templateQueries,
  ...recurrenceQueries,
  ...reminderQueries,
  ...documentQueries,
  ...graphQueries,
  ...draftQueries,
  ...workspaceQueries,
  ...viewQueries,
  ...issueGroupQueries,
  ...overviewQueries,
  ...teamQueries,
  ...cycleQueries,
  ...projectViewQueries,
  ...discussionQueries,
  ...textQueries,
  ...favoriteQueries,
  ...progressQueries,
  ...followQueries,
  ...inboxQueries,
  ...projectUpdateQueries,
  ...fileQueries,
  ...feedQueries,
  ...searchQueries,
  ...linkQueries,
  ...traceQueries,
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
