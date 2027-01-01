import { z } from "zod";
import { tr } from "./locale.ts";
import { Claim, Issue, IssueDetail, ProjectBrief } from "./types.ts";

/** 几个对象的操作共用的返回。不从 index.ts 导出：GraphQL 以导出名作类型名，导出会使类型改名。 */

export const IssueResult = z.object({ issue: Issue });
export const ClaimResult = z.object({
  claim: Claim,
  issue: IssueDetail,
  project: ProjectBrief,
  guidance: z
    .array(z.object({ scope: z.enum(["workspace", "project"]), text: z.string() }))
    .describe(
      tr(
        "人给 Agent 的说明，须照做。工作空间的在前，与项目的冲突时以项目为准",
        "Guidance from humans that you must follow. The workspace's comes first; the project's wins where they conflict",
      ),
    ),
});

/** 带密文的页面地址。 */
export const OneTimePath = z
  .string()
  .nullable()
  .describe(
    tr(
      "接在本站地址之后即为链接。只在此时返回，以相同幂等键重试时为空",
      "Append to the site address to get the link. Returned only this time; null when retrying with the same idempotency key",
    ),
  );
