import { SignalError } from "../contract/index.ts";
import { dayOf } from "./filter/day.ts";
import { createDueIssue } from "./ops/recurrence.ts";
import { archiveStale } from "./ops/shared/archive.ts";
import {
  deleteProject,
  projectsToDelete,
  projectsToPurge,
  purgeIssues,
  purgeProject,
} from "./ops/shared/cleanup.ts";
import { runCycleSchedule } from "./ops/shared/cycle.ts";
import { deliverReminders, notifyDue } from "./ops/shared/due.ts";
import { readWorkspace } from "./read/workspace.ts";
import { type CoreOptions, commit } from "./service.ts";
import { requireMember, Tx } from "./tx.ts";

/**
 * 按时间发生的事：定时任务、周期排期、到期与提醒、自动归档与清理。每分钟执行一次，可重复执行，
 * 停机期间错过的在下次执行时补上。每项各自一个事务，一项失败不影响其他。
 */
export function createAutomation({ db, now = () => new Date(), onCommit }: CoreOptions) {
  async function attempt(member: string | null, task: (tx: Tx) => Promise<unknown>) {
    try {
      await db.transaction().execute(async (trx) => {
        const tx = await Tx.automatic(trx, now(), member ? await requireMember(trx, member) : null);
        await task(tx);
        await commit(trx, tx, onCommit);
      });
    } catch (error) {
      console.error(error instanceof SignalError ? error.message : error);
    }
  }

  return async function run() {
    const today = dayOf(now(), (await readWorkspace(db)).timeZone);
    const recurrences = await db
      .selectFrom("recurrence")
      .innerJoin("project", "project.id", "recurrence.project_id")
      .selectAll("recurrence")
      .where("recurrence.last_due", "<", today)
      .where("project.archived_at", "is", null)
      .execute();
    for (const row of recurrences) await attempt(row.creator_id, (tx) => createDueIssue(tx, row));

    const teams = await db
      .selectFrom("team")
      .selectAll()
      .where("cycle_weeks", "is not", null)
      .execute();
    for (const team of teams) await attempt(null, (tx) => runCycleSchedule(tx, team));

    await attempt(null, notifyDue);
    await attempt(null, deliverReminders);
    await attempt(null, archiveStale);

    for (const id of await projectsToDelete(db, now()))
      await attempt(null, (tx) => deleteProject(tx, id));
    await attempt(null, purgeIssues);
    for (const id of await projectsToPurge(db, now()))
      await attempt(null, (tx) => purgeProject(tx, id));
  };
}
