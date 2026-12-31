import type { Issue, OperationInput } from "../../../src/contract/index.ts";
import { write } from "../lib/api.ts";
import { attempt } from "../ui/overlay.tsx";

/** 属性菜单只需要列表中的字段，详情页同样适用。 */
export type Target = Issue;
/** 属性菜单也可一次改多条。 */
export type Targets = Issue | Issue[];
export const listOf = (issues: Targets): Issue[] => (Array.isArray(issues) ? issues : [issues]);

export const updateIssue = (
  issue: Target,
  change: Omit<OperationInput<"issue.update">, "issue" | "version">,
) => attempt(() => write("issue.update", { issue: issue.id, version: issue.version, ...change }));

type SharedChange = Omit<OperationInput<"issue.update_many">, "issues">;
/** 单条带版本提交，多条全部成功或全部不改。 */
export function change(issues: Targets, { assignee, ...fields }: SharedChange) {
  const all = listOf(issues);
  const [only] = all;
  if (only && all.length === 1) {
    if (assignee === undefined) return updateIssue(only, fields);
    return attempt(() => write("issue.assign", { issue: only.id, assignee }));
  }
  return attempt(() =>
    write("issue.update_many", {
      issues: all.map((issue) => issue.id),
      ...fields,
      ...(assignee !== undefined && { assignee }),
    }),
  );
}
/** 全部相同时的取值，不同时为 undefined。 */
export function common<T>(issues: Targets, pickFrom: (issue: Issue) => T): T | undefined {
  const [first, ...rest] = listOf(issues).map(pickFrom);
  return rest.every((value) => value === first) ? first : undefined;
}

export const isOpen = (phase: Issue["phase"]) => phase === "backlog" || phase === "todo";
export const isEnded = (phase: Issue["phase"]) => phase === "done" || phase === "canceled";
