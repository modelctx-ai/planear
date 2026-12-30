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
      .map((branch) => branch.flatMap(flatten))
      .filter((branch) => branch.length > 0)
      .sort((a, b) => a.length - b.length || depth(b) - depth(a));
    const closest = branches[0];
    if (closest) return closest.map((i) => ({ ...i, path: [...issue.path, ...i.path] }));
  }
  return [{ path: issue.path, message: issue.message }];
}

const depth = (issues: { path: PropertyKey[] }[]) => Math.max(...issues.map((i) => i.path.length));

export const describeIssues = (issues: readonly RawIssue[]): InputIssue[] =>
  issues.flatMap(flatten).map((i) => ({ path: i.path.map(String).join("."), message: i.message }));
