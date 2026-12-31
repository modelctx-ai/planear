import { z } from "zod";
import { Claim, Issue, IssueDetail, ProjectBrief } from "./types.ts";

/** 几个对象的操作共用的返回。不从 index.ts 导出：GraphQL 以导出名作类型名，导出会使类型改名。 */

export const IssueResult = z.object({ issue: Issue });
export const ClaimResult = z.object({ claim: Claim, issue: IssueDetail, project: ProjectBrief });
