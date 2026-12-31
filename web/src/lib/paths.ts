import type { Cycle } from "../../../src/contract/index.ts";

export const issuePath = (issue: { identifier: string }) => `/issue/${issue.identifier}`;

export const cyclePath = (cycle: Pick<Cycle, "teamKey" | "number">) =>
  `/team/${cycle.teamKey}/cycle/${cycle.number}`;

/** 某个会话的轨迹，可用轨迹 ID 或会话标识。 */
export const tracePath = (trace: string) => `/trace/${encodeURIComponent(trace)}`;

export const memberPath = (handle: string) => `/settings/members/${handle}`;
