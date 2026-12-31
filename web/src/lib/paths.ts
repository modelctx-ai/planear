import type { Cycle } from "../../../src/contract/index.ts";

export const issuePath = (issue: { identifier: string }) => `/issue/${issue.identifier}`;

export const cyclePath = (cycle: Pick<Cycle, "teamKey" | "number">) =>
  `/team/${cycle.teamKey}/cycle/${cycle.number}`;

export const memberPath = (handle: string) => `/settings/members/${handle}`;
