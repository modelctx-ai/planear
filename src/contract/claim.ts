import { z } from "zod";
import { ClaimKey, type Definition, define, IssueKey, ProjectKey, text } from "./define.ts";
import { Filter } from "./filter.ts";
import { tr } from "./locale.ts";
import { ClaimResult, IssueResult } from "./results.ts";
import { Claim, Issue } from "./types.ts";

export const claimOperations = {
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
} as const satisfies Record<string, Definition>;

export const claimQueries = {
  "claim.mine": define(
    tr("有效领取，默认为本会话", "List active claims, by default those of this session"),
    z.object({ scope: z.enum(["session", "member"]).default("session") }),
    z.array(z.object({ claim: Claim, issue: Issue })),
  ),
} as const satisfies Record<string, Definition>;
