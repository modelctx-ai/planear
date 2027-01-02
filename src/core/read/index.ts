import type { QueryName } from "../../contract/index.ts";
import { commentReaders } from "./comment.ts";
import type { Readers } from "./context.ts";
import { cycleReaders } from "./cycle.ts";
import { deliveryReaders } from "./delivery.ts";
import { discussionReaders } from "./discussion.ts";
import { documentReaders } from "./document.ts";
import { draftReaders } from "./draft.ts";
import { favoriteReaders } from "./favorite.ts";
import { fileReaders } from "./file.ts";
import { followReaders } from "./follow.ts";
import { graphReaders } from "./graph.ts";
import { graphLogReaders } from "./graph-log.ts";
import { graphProblemReaders } from "./graph-problems.ts";
import { graphViewReaders } from "./graph-view.ts";
import { historyReaders } from "./history.ts";
import { inboxReaders } from "./inbox.ts";
import { inviteReaders } from "./invite.ts";
import { issueReaders } from "./issue.ts";
import { issueDetailReaders } from "./issue-detail.ts";
import { issueGroupReaders } from "./issue-group.ts";
import { labelReaders } from "./label.ts";
import { memberReaders } from "./member.ts";
import { overviewReaders } from "./overview.ts";
import { progressReaders } from "./progress.ts";
import { projectReaders } from "./project.ts";
import { projectUpdateReaders } from "./project-update.ts";
import { projectViewReaders } from "./project-view.ts";
import { questionReaders } from "./question.ts";
import { recurrenceReaders } from "./recurrence.ts";
import { reminderReaders } from "./reminder.ts";
import { searchReaders } from "./search.ts";
import { teamReaders } from "./team.ts";
import { templateReaders } from "./template.ts";
import { textReaders } from "./text.ts";
import { traceReaders } from "./trace.ts";
import { viewReaders } from "./view.ts";
import { workspaceReaders } from "./workspace.ts";

/** 由 src/events 的 withEvents 和 src/links 的 withLinks 处理；graph.query 不占着连接，见 service.ts。 */
type OuterQuery = "graph.query" | "event.list" | "view.snapshot" | "view.changes" | "link.preview";

export const readers: Readers<Exclude<QueryName, OuterQuery>> = {
  ...commentReaders,
  ...cycleReaders,
  ...deliveryReaders,
  ...discussionReaders,
  ...documentReaders,
  ...draftReaders,
  ...favoriteReaders,
  ...fileReaders,
  ...followReaders,
  ...graphReaders,
  ...graphProblemReaders,
  ...graphLogReaders,
  ...graphViewReaders,
  ...historyReaders,
  ...inboxReaders,
  ...inviteReaders,
  ...issueDetailReaders,
  ...issueGroupReaders,
  ...issueReaders,
  ...labelReaders,
  ...memberReaders,
  ...overviewReaders,
  ...projectUpdateReaders,
  ...projectViewReaders,
  ...progressReaders,
  ...projectReaders,
  ...questionReaders,
  ...recurrenceReaders,
  ...reminderReaders,
  ...searchReaders,
  ...teamReaders,
  ...templateReaders,
  ...textReaders,
  ...traceReaders,
  ...viewReaders,
  ...workspaceReaders,
};
