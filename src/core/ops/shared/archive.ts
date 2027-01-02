import { type Changes, SignalError } from "../../../contract/index.ts";
import { tr } from "../../../contract/locale.ts";
import { readWorkspace } from "../../read/workspace.ts";
import { findIssue, type IssueRow } from "../../refs.ts";
import type { Row, Tx } from "../../tx.ts";
import { withDownstream } from "./downstream.ts";
import { patchIssue, target, UNFINISHED } from "./issue.ts";

/** 每次最多归档的条数。其余留给下一次，不让一个事务太长。 */
const BATCH = 200;

export function monthsBefore(now: Date, months: number): string {
  const limit = new Date(now);
  limit.setUTCMonth(limit.getUTCMonth() - months);
  return limit.toISOString();
}

export async function setArchived(tx: Tx, issue: IssueRow, archived: boolean) {
  const changes = await patchIssue(
    tx,
    issue,
    { archived_at: archived ? tx.at : null },
    { archived: [!archived, archived] },
  );
  await tx.emit("issue.updated", target(issue), { changes });
}

export async function setProjectArchived(tx: Tx, project: Row<"project">, archived: boolean) {
  const changes: Changes = { archived: [!archived, archived] };
  await tx.db
    .updateTable("project")
    .set({
      archived_at: archived ? tx.at : null,
      version: project.version + 1,
      updated_at: tx.at,
    })
    .where("id", "=", project.id)
    .execute();
  await tx.emit("project.updated", { projectId: project.id }, { changes });
}

/** 已删除的项目 30 天后连同其中的内容清除，不能再往里放东西。 */
export function requirePresentProject(project: Pick<Row<"project">, "deleted_at" | "name">) {
  if (project.deleted_at)
    throw new SignalError(
      "not_allowed",
      tr(
        `项目「${project.name}」已删除，请先恢复项目`,
        `Project “${project.name}” is deleted. Restore the project first`,
      ),
    );
}

export function requireOpenProject(
  project: Pick<Row<"project">, "archived_at" | "deleted_at" | "name">,
) {
  requirePresentProject(project);
  if (project.archived_at)
    throw new SignalError(
      "not_allowed",
      tr(
        `项目「${project.name}」已归档，请先恢复`,
        `Project “${project.name}” is archived. Restore it first`,
      ),
    );
}

/** 删除的任务同时视为归档，因此各处默认看不到。 */
export async function setDeleted(
  tx: Tx,
  issue: IssueRow,
  deleted: boolean,
  patch: Partial<Row<"issue">>,
) {
  await withDownstream(tx, issue, async () => {
    const changes = await patchIssue(
      tx,
      issue,
      { ...patch, deleted_at: deleted ? tx.at : null },
      { deleted: [!deleted, deleted] },
    );
    await tx.emit("issue.updated", target(issue), { changes });
  });
}

/** 归档早已结束的任务和项目。上级、下级或所在周期未结束的任务先留着。 */
export async function archiveStale(tx: Tx) {
  const { archiveMonths } = await readWorkspace(tx.db);
  if (!archiveMonths) return;
  const before = monthsBefore(tx.now, archiveMonths);
  const issues = await tx.db
    .selectFrom("issue")
    .innerJoin("issue_fact", "issue_fact.issue_id", "issue.id")
    .leftJoin("cycle", "cycle.id", "issue.cycle_id")
    .leftJoin("issue as parent", "parent.id", "issue.parent_id")
    .select("issue.id")
    .where("issue.archived_at", "is", null)
    .where("issue.ended_at", "<", before)
    .where("issue.updated_at", "<", before)
    .where("issue_fact.unfinished_children", "=", 0)
    .where((eb) => eb.or([eb("issue.cycle_id", "is", null), eb("cycle.closed_at", "<", before)]))
    .where((eb) =>
      eb.or([
        eb("issue.parent_id", "is", null),
        eb("parent.ended_at", "is not", null),
        eb("parent.archived_at", "is not", null),
      ]),
    )
    .orderBy("issue.ended_at")
    .limit(BATCH)
    .execute();
  for (const { id } of issues) await setArchived(tx, await findIssue(tx.db, id), true);

  const projects = await tx.db
    .selectFrom("project")
    .selectAll()
    .where("archived_at", "is", null)
    .where("ended_at", "<", before)
    .where("updated_at", "<", before)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom("issue")
            .select("issue.id")
            .whereRef("issue.project_id", "=", "project.id")
            .where("issue.archived_at", "is", null),
        ),
      ),
    )
    .execute();
  for (const project of projects) await setProjectArchived(tx, project, true);
}

export async function unfinishedIn(tx: Tx, projectId: string): Promise<string[]> {
  const rows = await tx.db
    .selectFrom("issue")
    .innerJoin("status", "status.id", "issue.status_id")
    .innerJoin("project", "project.id", "issue.project_id")
    .select(["project.key", "issue.number"])
    .where("issue.project_id", "=", projectId)
    .where("issue.archived_at", "is", null)
    .where("status.phase", "in", UNFINISHED)
    .orderBy("issue.number")
    .execute();
  return rows.map((row) => `${row.key}-${row.number}`);
}
