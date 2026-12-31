import type { z } from "zod";

export interface InputIssue {
  path: string;
  message: string;
}

type RawIssue = z.core.$ZodIssue;

/** 联合类型只报「无效输入」，这里取最接近的一支，指出具体哪里不对。 */
function flatten(issue: RawIssue): { path: PropertyKey[]; message: string }[] {
  if (issue.code === "invalid_union") {
    const branches = issue.errors
      .map((branch) => ({ wrong: branch.some(wrongKind), issues: branch.flatMap(flatten) }))
      .filter((branch) => branch.issues.length > 0)
      .sort(
        (a, b) =>
          Number(a.wrong) - Number(b.wrong) ||
          a.issues.length - b.issues.length ||
          depth(b.issues) - depth(a.issues),
      );
    const closest = branches[0]?.issues;
    if (closest) return closest.map((i) => ({ ...i, path: [...issue.path, ...i.path] }));
  }
  return [{ path: issue.path, message: issue.message }];
}

/** field 对不上，或这一支根本没有 field，说明不是用户想写的那一支。 */
const wrongKind = (issue: RawIssue) =>
  (issue.path.length === 1 && issue.path[0] === "field") ||
  (issue.code === "unrecognized_keys" && issue.keys.includes("field"));

const depth = (issues: { path: PropertyKey[] }[]) => Math.max(...issues.map((i) => i.path.length));

export const describeIssues = (issues: readonly RawIssue[]): InputIssue[] =>
  issues.flatMap(flatten).map((i) => ({ path: i.path.map(String).join("."), message: i.message }));
