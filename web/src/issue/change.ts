import type { Issue, IssueDetail, OperationInput } from "../../../src/contract/index.ts";
import { read, write } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { attempt } from "../ui/overlay.tsx";
import { remember } from "../ui/undo.ts";

/** 属性菜单只需要列表中的字段，详情页同样适用。 */
export type Target = Issue;
/** 属性菜单也可一次改多条。 */
export type Targets = Issue | Issue[];
export const listOf = (issues: Targets): Issue[] => (Array.isArray(issues) ? issues : [issues]);

type SharedChange = Omit<OperationInput<"issue.update_many">, "issues">;
type OwnChange = Omit<OperationInput<"issue.update">, "issue" | "version">;
type Change = SharedChange & OwnChange;

/** 只能逐条修改的字段。 */
const OWN = [
  "title",
  "description",
  "acceptance",
  "related",
  "dependencies",
  "reviewMode",
  "addLinks",
  "removeLinks",
] as const satisfies (keyof OwnChange)[];

/** 改回原样要做的修改。issue 为改动前的，不含所改的字段时该项为 undefined。 */
function inverseOf(issue: Issue & Partial<IssueDetail>, after: Issue, change: Change): Change {
  const ids = (list: { id: string }[]) => list.map(({ id }) => id);
  const missing = (from: string[], other: string[]) => from.filter((id) => !other.includes(id));
  const [had, has] = [ids(issue.labels), ids(after.labels)];
  const urls = (change.addLinks ?? []).map(({ url }) => url);
  const links = issue.links?.filter(({ url }) =>
    [...urls, ...(change.removeLinks ?? [])].includes(url),
  );
  const all: Change = {
    title: issue.title,
    description: issue.description,
    acceptance: issue.acceptance,
    status: issue.status.id,
    priority: issue.priority,
    estimate: issue.estimate,
    dueDate: issue.dueDate,
    assignee: issue.assignee?.id ?? null,
    parent: issue.parentId,
    milestone: issue.milestone?.id ?? null,
    cycle: issue.cycle?.id ?? null,
    related: issue.related && ids(issue.related),
    reviewMode: issue.reviewMode?.override,
    dependencies: issue.dependencies && {
      mode: issue.dependencies.mode,
      conditions: issue.dependencies.conditions.map(inputOf),
    },
  };
  return {
    ...Object.fromEntries(Object.entries(all).filter(([field]) => field in change)),
    ...((change.addLabels || change.removeLabels) && {
      addLabels: missing(had, has),
      removeLabels: missing(has, had),
    }),
    ...(links && {
      addLinks: links,
      removeLinks: missing(
        urls,
        links.map(({ url }) => url),
      ),
    }),
  };
}
type Condition = IssueDetail["dependencies"]["conditions"][number];
export const inputOf = ({ upstream, field, equals }: Condition) => ({
  upstream: upstream.id,
  ...(field !== null && equals !== null && { field, equals }),
});

/** 重新读取，取得现在的版本。 */
export const latest = async (ids: string[]): Promise<Issue[]> =>
  (await read("issue.list", { filter: { field: "issue", op: "in", values: ids }, limit: 200 }))
    .items;

/** 写入修改，返回改后的任务。单条带版本，多条全部成功或全部不改。 */
async function save(issues: Pick<Issue, "id" | "version">[], change: Change): Promise<Issue[]> {
  const { assignee, ...fields } = change;
  const [only] = issues;
  if (!only) return [];
  if (issues.length > 1 || (assignee !== undefined && Object.keys(fields).length))
    return (await write("issue.update_many", { issues: issues.map(({ id }) => id), ...change }))
      .issues;
  const { issue } =
    assignee === undefined
      ? await write("issue.update", { issue: only.id, version: only.version, ...fields })
      : await write("issue.assign", { issue: only.id, assignee });
  return [issue];
}

/** 修改任务并记下，可用 ⌘Z 撤销。被拒绝时抛出。 */
export async function commit(targets: Targets, change: Change): Promise<void> {
  const issues = listOf(targets);
  const after = new Map((await save(issues, change)).map((issue) => [issue.id, issue]));
  /** 改回同样内容的合在一起，一次改完。 */
  const groups = new Map<string, { inverse: Change; ids: string[] }>();
  const versions = new Map<string, { before: number; after: number }>();
  for (const issue of issues) {
    const next = after.get(issue.id);
    // 没有变化，或改动时手里的已不是最新，不知道原样。
    if (next?.version !== issue.version + 1) continue;
    versions.set(issue.id, { before: issue.version, after: next.version });
    const inverse = inverseOf(issue, next, change);
    if (Object.values(inverse).some((value) => value === undefined)) return;
    const own = OWN.some((field) => field in inverse);
    const key = own ? issue.id : JSON.stringify(inverse);
    const group = groups.get(key) ?? { inverse, ids: [] };
    group.ids.push(issue.id);
    groups.set(key, group);
  }
  if (!versions.size) return;
  remember({
    versions,
    revert: async () => {
      const ids = [...versions.keys()];
      const items = await latest(ids);
      const changed = ids.filter(
        (id) => items.find((issue) => issue.id === id)?.version !== versions.get(id)?.after,
      );
      if (changed.length)
        throw new Error(
          tr("之后又有别的改动，没有撤销", "Not undone, because it has been changed since"),
        );
      const reverted: Issue[] = [];
      for (const { inverse, ids: own } of groups.values())
        reverted.push(
          ...(await save(
            items.filter(({ id }) => own.includes(id)),
            inverse,
          )),
        );
      return reverted;
    },
  });
}

export const updateIssue = (issue: Target, fields: OwnChange) =>
  attempt(() => commit(issue, fields));
export const change = (issues: Targets, fields: SharedChange) =>
  attempt(() => commit(issues, fields));

/** 全部相同时的取值，不同时为 undefined。 */
export function common<T>(issues: Targets, pickFrom: (issue: Issue) => T): T | undefined {
  const [first, ...rest] = listOf(issues).map(pickFrom);
  return rest.every((value) => value === first) ? first : undefined;
}

export const isOpen = (phase: Issue["phase"]) => phase === "backlog" || phase === "todo";
export const isEnded = (phase: Issue["phase"]) => phase === "done" || phase === "canceled";
