import type { Updateable } from "kysely";
import { type Changes, type Phase, SignalError } from "../../../contract/index.ts";
import { tr } from "../../../contract/locale.ts";
import type { Database } from "../../../db/schema.ts";
import { loadIssue } from "../../read/issue.ts";
import { findIssue, firstStatus, type IssueRow } from "../../refs.ts";
import type { Row, Tx } from "../../tx.ts";

export const isEnded = (phase: Phase) => phase === "done" || phase === "canceled";

export const issueOutcome = (tx: Tx, issue: IssueRow) => ({
  issueId: issue.id,
  data: async () => ({ issue: await loadIssue(tx.db, issue.id, tx.now) }),
});

export const target = (issue: IssueRow) => ({ projectId: issue.project_id, issue });

export function requireActive(issue: IssueRow) {
  if (issue.archived_at) {
    throw new SignalError(
      "invalid_phase",
      tr(
        `${issue.identifier} 已归档，请先恢复`,
        `${issue.identifier} is archived. Restore it first`,
      ),
      {
        phase: issue.phase,
        archived: true,
      },
    );
  }
}

export function requirePhase(issue: IssueRow, allowed: Phase[], message: string) {
  requireActive(issue);
  if (!allowed.includes(issue.phase)) {
    throw new SignalError("invalid_phase", message, { phase: issue.phase, allowed });
  }
}

export const UNFINISHED: Phase[] = ["backlog", "todo", "in_progress", "in_review"];

/** 对外的字段名。accepted_delivery_id 等内部字段不进入历史。 */
const FIELD_NAMES: Partial<Record<keyof Row<"issue">, string>> = {
  project_id: "project",
  title: "title",
  description: "description",
  acceptance: "acceptance",
  status_id: "status",
  priority: "priority",
  due_date: "dueDate",
  assignee_id: "assignee",
  parent_id: "parent",
  milestone_id: "milestone",
  cycle_id: "cycle",
  review_mode: "reviewMode",
  duplicate_of_id: "duplicateOf",
};

/** 更新 Issue 行、递增版本，返回字段的前后值。没有差异时不写入。 */
export async function patchIssue(
  tx: Tx,
  issue: IssueRow,
  patch: Partial<Row<"issue">> & { phase?: Phase },
  extra: Changes = {},
): Promise<Changes> {
  const { phase, ...columns } = patch;
  const changes: Changes = {};
  const set: Updateable<Database["issue"]> = {};
  for (const [name, value] of Object.entries(columns)) {
    const column = name as keyof Row<"issue">;
    if (value === undefined || issue[column] === value) continue;
    Object.assign(set, { [column]: value });
    const field = FIELD_NAMES[column];
    if (field) changes[field] = [issue[column], value];
  }
  if (phase && phase !== issue.phase) {
    changes.phase = [issue.phase, phase];
    set.ended_at = isEnded(phase) ? tx.at : null;
  }
  Object.assign(changes, extra);
  if (!Object.keys(set).length && !Object.keys(changes).length) return {};
  Object.assign(issue, set, phase ? { phase } : {}, {
    version: issue.version + 1,
    updated_at: tx.at,
  });
  await tx.db
    .updateTable("issue")
    .set({ ...set, version: issue.version, updated_at: tx.at })
    .where("id", "=", issue.id)
    .execute();
  return changes;
}

export async function moveTo(
  tx: Tx,
  issue: IssueRow,
  phase: Phase,
  patch: Partial<Row<"issue">> = {},
): Promise<Changes> {
  const status = await firstStatus(tx.db, issue.project_id, phase);
  return patchIssue(tx, issue, { ...patch, status_id: status.id, phase });
}

/** 不改变 Issue 字段的活动，例如评论和进展，只刷新最近活动时间。 */
export async function touch(tx: Tx, issue: IssueRow) {
  await tx.db.updateTable("issue").set({ updated_at: tx.at }).where("id", "=", issue.id).execute();
}

/** 逐条改写同一字段，每条写一个事件。用于周期结束、里程碑删除等。 */
export async function patchEach(
  tx: Tx,
  issueIds: string[],
  patch: Pick<Partial<Row<"issue">>, "cycle_id" | "milestone_id">,
) {
  for (const id of issueIds) {
    const issue = await findIssue(tx.db, id);
    const changes = await patchIssue(tx, issue, patch);
    if (Object.keys(changes).length) await tx.emit("issue.updated", target(issue), { changes });
  }
}
