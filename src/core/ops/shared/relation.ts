import { type Changes, type OperationArgs, SignalError } from "../../../contract/index.ts";
import { tr } from "../../../contract/locale.ts";
import { loadConditions } from "../../read/dependency.ts";
import { loadIssueRefs } from "../../read/issue-ref.ts";
import { findIssue, type IssueRow } from "../../refs.ts";
import type { Tx } from "../../tx.ts";

type DependencyArgs = NonNullable<OperationArgs<"issue.create">["dependencies"]>;

/** 从 start 沿 next 走到 goal 的路径，走不到则为空。 */
async function findPath(
  start: string,
  goal: string,
  next: (id: string) => Promise<string[]>,
): Promise<string[] | null> {
  const previous = new Map<string, string | null>([[start, null]]);
  const queue = [start];
  for (const id of queue) {
    if (id === goal) {
      const path: string[] = [];
      for (let at: string | null = id; at; at = previous.get(at) ?? null) path.unshift(at);
      return path;
    }
    for (const following of await next(id)) {
      if (previous.has(following)) continue;
      previous.set(following, id);
      queue.push(following);
    }
  }
  return null;
}

/** 任务和它的全部下级，上级在前。 */
export async function subtree(tx: Tx, rootId: string): Promise<string[]> {
  const ids = [rootId];
  for (const id of ids) {
    const children = await tx.db
      .selectFrom("issue")
      .select("id")
      .where("parent_id", "=", id)
      .orderBy("number")
      .execute();
    ids.push(...children.map((child) => child.id));
  }
  return ids;
}

function rejectDeleted(issue: IssueRow) {
  if (issue.deleted_at)
    throw new SignalError(
      "invalid_input",
      tr(`${issue.identifier} 已删除`, `${issue.identifier} is deleted`),
      { refs: [issue.identifier] },
    );
}

async function rejectCycle(tx: Tx, message: string, path: string[]): Promise<never> {
  const refs = new Map((await loadIssueRefs(tx.db, path)).map((r) => [r.id, r.identifier]));
  const identifiers = path.map((id) => refs.get(id) ?? id);
  throw new SignalError(
    "dependency_cycle",
    `${message}${tr("：", ": ")}${identifiers.join(" → ")}`,
    {
      path: identifiers,
    },
  );
}

export async function resolveParent(
  tx: Tx,
  projectId: string,
  issueId: string | null,
  ref: string,
) {
  const parent = await findIssue(tx.db, ref);
  rejectDeleted(parent);
  if (parent.project_id !== projectId) {
    throw new SignalError(
      "invalid_input",
      tr("父任务必须在同一项目", "The parent issue must be in the same project"),
      { refs: [parent.identifier] },
    );
  }
  if (issueId) {
    const path = await findPath(parent.id, issueId, async (id) => {
      const row = await tx.db
        .selectFrom("issue")
        .select("parent_id")
        .where("id", "=", id)
        .executeTakeFirst();
      return row?.parent_id ? [row.parent_id] : [];
    });
    if (path)
      await rejectCycle(tx, tr("父子关系形成环路", "The parent relationship forms a cycle"), [
        issueId,
        ...path,
      ]);
  }
  return parent.id;
}

const dependencySummary = async (tx: Tx, issue: IssueRow, mode: string) => ({
  mode,
  conditions: (await loadConditions(tx.db, issue.id)).map((c) => ({
    upstream: c.upstream.id,
    field: c.field,
    equals: c.equals,
  })),
});

export async function replaceDependencies(
  tx: Tx,
  issue: IssueRow,
  input: DependencyArgs,
): Promise<Changes> {
  const before = await dependencySummary(tx, issue, issue.dependency_mode);
  const rows = [];
  const seen = new Set<string>();
  for (const [position, condition] of input.conditions.entries()) {
    const upstream = await findIssue(tx.db, condition.upstream);
    rejectDeleted(upstream);
    const field = condition.field ?? "";
    const key = JSON.stringify([upstream.id, field]);
    if (seen.has(key)) {
      throw new SignalError(
        "invalid_input",
        tr(
          `依赖条件重复：${upstream.identifier} ${field}`,
          `Duplicate dependency condition: ${upstream.identifier} ${field}`,
        ),
      );
    }
    seen.add(key);
    const path = await findPath(upstream.id, issue.id, async (id) =>
      (
        await tx.db
          .selectFrom("dependency")
          .select("upstream_id")
          // 本次会整体替换自己的条件，旧条件不参与判断。
          .where("issue_id", "=", id)
          .where("issue_id", "<>", issue.id)
          .execute()
      ).map((d) => d.upstream_id),
    );
    if (path)
      await rejectCycle(tx, tr("依赖形成环路", "The dependencies form a cycle"), [
        issue.id,
        ...path,
      ]);
    rows.push({
      issue_id: issue.id,
      upstream_id: upstream.id,
      field,
      expected: condition.equals === undefined ? null : JSON.stringify(condition.equals),
      position,
    });
  }
  await tx.db.deleteFrom("dependency").where("issue_id", "=", issue.id).execute();
  if (rows.length) await tx.db.insertInto("dependency").values(rows).execute();
  const after = await dependencySummary(tx, issue, input.mode);
  return JSON.stringify(before) === JSON.stringify(after) ? {} : { dependencies: [before, after] };
}

export async function replaceRelated(tx: Tx, issue: IssueRow, refs: string[]): Promise<Changes> {
  const wanted = new Set<string>();
  for (const ref of refs) {
    const other = await findIssue(tx.db, ref);
    if (other.id === issue.id)
      throw new SignalError(
        "invalid_input",
        tr("不能关联自己", "An issue cannot be related to itself"),
      );
    wanted.add(other.id);
  }
  const rows = await tx.db
    .selectFrom("issue_relation")
    .selectAll()
    .where((eb) => eb.or([eb("issue_id", "=", issue.id), eb("related_id", "=", issue.id)]))
    .execute();
  const before = rows.map((r) => (r.issue_id === issue.id ? r.related_id : r.issue_id)).toSorted();
  const after = [...wanted].toSorted();
  if (JSON.stringify(before) === JSON.stringify(after)) return {};
  await tx.db
    .deleteFrom("issue_relation")
    .where((eb) => eb.or([eb("issue_id", "=", issue.id), eb("related_id", "=", issue.id)]))
    .execute();
  if (after.length) {
    await tx.db
      .insertInto("issue_relation")
      .values(
        after.map((id) =>
          id < issue.id
            ? { issue_id: id, related_id: issue.id }
            : { issue_id: issue.id, related_id: id },
        ),
      )
      .execute();
  }
  return { related: [before, after] };
}
