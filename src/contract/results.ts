import { z } from "zod";
import { tr } from "./locale.ts";
import { Claim, Issue, IssueDetail, ProjectBrief } from "./types.ts";

/** 几个对象的操作共用的返回。不从 index.ts 导出：GraphQL 以导出名作类型名，导出会使类型改名。 */

export const IssueResult = z.object({ issue: Issue });
export const ClaimResult = z.object({ claim: Claim, issue: IssueDetail, project: ProjectBrief });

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
