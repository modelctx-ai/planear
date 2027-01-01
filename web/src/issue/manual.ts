import { useEffect } from "react";
import type { Issue } from "../../../src/contract/index.ts";
import { together } from "../ui/undo.ts";
import { type Manual, reorder } from "./drag.ts";

/** 手动排序的列表里，把任务移一位或移到本组两端。操作清单从这里得知能不能移。 */
export type Step = "top" | "up" | "down" | "bottom";

let groups: Issue[][] | null = null;
let manual: Manual = null;

/** sections 为各组的任务，不是手动排序时为空。 */
export function useManualOrder(sections: Issue[][] | null, direction: Manual) {
  useEffect(() => {
    [groups, manual] = [sections, direction];
    return () => {
      [groups, manual] = [null, null];
    };
  });
}

const homeOf = (issues: Issue[]) =>
  groups?.find((own) => issues.every((issue) => own.some(({ id }) => id === issue.id)));
/** 都在同一组里才能一起移。 */
export const canMove = (issues: Issue[]) => manual !== null && homeOf(issues) !== undefined;

export function moveBy(issues: Issue[], step: Step) {
  const own = homeOf(issues);
  if (!own) return;
  const isMoved = (issue: Issue | undefined) => issues.some(({ id }) => id === issue?.id);
  const moved = own.filter(isMoved);
  const rest = own.filter((issue) => !isMoved(issue));
  const before = step === "top" || step === "up";
  const edge = own.indexOf((before ? moved[0] : moved.at(-1)) as Issue);
  const target = {
    top: rest[0],
    up: own.slice(0, edge).findLast((issue) => !isMoved(issue)),
    down: own.slice(edge + 1).find((issue) => !isMoved(issue)),
    bottom: rest.at(-1),
  }[step];
  const [first] = moved;
  if (!target || !first) return;
  return together(async () => {
    await reorder(first, target.id, !before, manual);
    for (const [index, issue] of moved.entries())
      if (index > 0) await reorder(issue, (moved[index - 1] as Issue).id, true, manual);
  });
}
