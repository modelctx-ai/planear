import type { OperationName } from "../../contract/index.ts";
import { claimOps } from "./claim.ts";
import { commentOps } from "./comment.ts";
import { cycleOps } from "./cycle.ts";
import { deliveryOps } from "./delivery.ts";
import { discussionOps } from "./discussion.ts";
import { documentOps } from "./document.ts";
import { draftOps } from "./draft.ts";
import { favoriteOps } from "./favorite.ts";
import { feedbackOps } from "./feedback.ts";
import { fileOps } from "./file.ts";
import { followOps } from "./follow.ts";
import { graphOps } from "./graph.ts";
import { graphNodeOps } from "./graph-node.ts";
import { graphUploadOps } from "./graph-upload.ts";
import { inboxOps } from "./inbox.ts";
import { inviteOps } from "./invite.ts";
import { issueOps } from "./issue.ts";
import { issueActionOps } from "./issue-actions.ts";
import { labelOps } from "./label.ts";
import { memberOps } from "./member.ts";
import { milestoneOps } from "./milestone.ts";
import { projectOps } from "./project.ts";
import { projectUpdateOps } from "./project-update.ts";
import { projectViewOps } from "./project-view.ts";
import { questionOps } from "./question.ts";
import { reactionOps } from "./reaction.ts";
import { recurrenceOps } from "./recurrence.ts";
import { reminderOps } from "./reminder.ts";
import type { Handlers } from "./shared/handlers.ts";
import { statusOps } from "./status.ts";
import { teamOps } from "./team.ts";
import { templateOps } from "./template.ts";
import { textOps } from "./text.ts";
import { viewOps } from "./view.ts";
import { workspaceOps } from "./workspace.ts";

export const handlers: Handlers<OperationName> = {
  ...claimOps,
  ...commentOps,
  ...cycleOps,
  ...deliveryOps,
  ...discussionOps,
  ...documentOps,
  ...draftOps,
  ...favoriteOps,
  ...feedbackOps,
  ...fileOps,
  ...followOps,
  ...graphOps,
  ...graphNodeOps,
  ...graphUploadOps,
  ...inboxOps,
  ...inviteOps,
  ...issueActionOps,
  ...issueOps,
  ...labelOps,
  ...memberOps,
  ...milestoneOps,
  ...projectUpdateOps,
  ...projectViewOps,
  ...projectOps,
  ...questionOps,
  ...reactionOps,
  ...recurrenceOps,
  ...reminderOps,
  ...statusOps,
  ...teamOps,
  ...templateOps,
  ...textOps,
  ...viewOps,
  ...workspaceOps,
};
