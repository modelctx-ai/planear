import type { Cycle } from "../../../src/contract/index.ts";

/** 编号之后可接评论的锚点。几个编号用逗号隔开时是只含它们的列表，见 pages/issues.tsx。 */
export const issuePath = (issue: { identifier: string }) => `/issues/${issue.identifier}`;
/** 路径是一条任务的详情页时，返回其编号。/issues 之下还有按阶段分的列表。 */
export const issueAt = (path: string): string | null =>
  /^\/issues\/([^/,]*\d[^/,]*)$/.exec(path)?.[1] ?? null;

export const cyclePath = (cycle: Pick<Cycle, "teamKey" | "number">) =>
  `/team/${cycle.teamKey}/cycle/${cycle.number}`;

export const memberPath = (handle: string) => `/settings/members/${handle}`;

/** 页面在某个路径之下。任务详情虽在 /issues 之下，但不属于「所有任务」列表。 */
export const isUnder = (path: string, parent: string) =>
  path.startsWith(`${parent}/`) && issueAt(path) === null;
