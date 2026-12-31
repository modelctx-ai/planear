import { SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import { findRecurrence, type RecurrenceRow, readRecurrence } from "../read/recurrence.ts";
import { findActiveMember, findIssue } from "../refs.ts";
import { isLooser } from "../review-mode.ts";
import { newId, type Tx } from "../tx.ts";
import { issueOps } from "./issue.ts";
import { today } from "./shared/cycle.ts";
import type { Handlers } from "./shared/handlers.ts";
import { patchIssue, requireActive, target } from "./shared/issue.ts";
import { nextLabels } from "./shared/label.ts";
import { nextOccurrence } from "./shared/recurrence.ts";
import { diff, emitSettings } from "./shared/settings.ts";
import { usableDefaults } from "./template.ts";

const outcome = (tx: Tx, id: string) => ({
  data: async () => ({ recurrence: await readRecurrence(tx.db, id) }),
});

const recorded = (row: RecurrenceRow) => ({
  title: row.title,
  description: row.description,
  acceptance: row.acceptance,
  priority: row.priority,
  estimate: row.estimate,
  labels: JSON.parse(row.labels),
  assignee: row.assignee_id,
  every: { unit: row.unit, count: row.count },
  nextDue: row.next_due,
});

const named = (row: RecurrenceRow) => ({ id: row.id, name: row.title });

export const recurrenceOps: Handlers<
  "recurrence.create" | "recurrence.update" | "recurrence.delete"
> = {
  async "recurrence.create"(tx, args) {
    const issue = await findIssue(tx.db, args.issue);
    requireActive(issue);
    if (issue.recurrence_id)
      throw new SignalError(
        "invalid_input",
        tr(`${issue.identifier} 已经定时重复`, `${issue.identifier} already recurs`),
        { refs: [issue.recurrence_id] },
      );
    const labels = await tx.db
      .selectFrom("issue_label")
      .select("label_id")
      .where("issue_id", "=", issue.id)
      .execute();
    const due = args.firstDue ?? issue.due_date ?? (await today(tx));
    const row: RecurrenceRow = {
      id: newId("rec"),
      project_id: issue.project_id,
      creator_id: tx.member.id,
      title: issue.title,
      description: issue.description,
      acceptance: issue.acceptance,
      priority: issue.priority,
      estimate: issue.estimate,
      labels: JSON.stringify(labels.map((label) => label.label_id).toSorted()),
      assignee_id: issue.assignee_id,
      review_mode: issue.review_mode,
      unit: args.every.unit,
      count: args.every.count,
      starts_on: due,
      last_due: due,
      next_due: nextOccurrence(due, args.every, due),
      version: 1,
      created_at: tx.at,
      updated_at: tx.at,
    };
    await tx.db.insertInto("recurrence").values(row).execute();
    await emitSettings(tx, "recurrence", named(row), "created", {}, row.project_id);
    const changes = await patchIssue(
      tx,
      issue,
      { recurrence_id: row.id, due_date: due },
      { recurrence: [null, row.id] },
    );
    await tx.emit("issue.updated", target(issue), { changes });
    return outcome(tx, row.id);
  },

  async "recurrence.update"(tx, { recurrence: id, version, every, nextDue, ...fields }) {
    const row = await findRecurrence(tx.db, id);
    if (row.version !== version)
      throw new SignalError(
        "version_conflict",
        tr("定时任务已被修改", "The recurring issue has been changed"),
        { version: row.version, current: await readRecurrence(tx.db, id) },
      );
    if (nextDue && nextDue <= row.last_due)
      throw new SignalError(
        "invalid_input",
        tr(
          `下次截止日须晚于上一次的 ${row.last_due}`,
          `The next due date must be after the previous one, ${row.last_due}`,
        ),
      );
    const current: string[] = JSON.parse(row.labels);
    const interval = every ?? { unit: row.unit, count: row.count };
    const next: RecurrenceRow = {
      ...row,
      title: fields.title ?? row.title,
      description: fields.description ?? row.description,
      acceptance: fields.acceptance ?? row.acceptance,
      priority: fields.priority ?? row.priority,
      estimate: fields.estimate === undefined ? row.estimate : fields.estimate,
      labels: fields.labels
        ? JSON.stringify(
            await nextLabels(
              tx,
              current,
              fields.labels,
              current.filter((label) => !fields.labels?.includes(label)),
            ),
          )
        : row.labels,
      assignee_id:
        fields.assignee === undefined
          ? row.assignee_id
          : fields.assignee && (await findActiveMember(tx.db, fields.assignee, tx.member)).id,
      unit: interval.unit,
      count: interval.count,
      ...(nextDue
        ? { starts_on: nextDue, next_due: nextDue }
        : every && {
            starts_on: row.last_due,
            next_due: nextOccurrence(row.last_due, interval, row.last_due),
          }),
    };
    const changes = diff(recorded(row), recorded(next));
    if (Object.keys(changes).length)
      await tx.db
        .updateTable("recurrence")
        .set({ ...next, version: row.version + 1, updated_at: tx.at })
        .where("id", "=", id)
        .execute();
    await emitSettings(tx, "recurrence", named(next), "edited", changes, row.project_id);
    return outcome(tx, id);
  },

  async "recurrence.delete"(tx, args) {
    const row = await findRecurrence(tx.db, args.recurrence);
    await tx.db.deleteFrom("recurrence").where("id", "=", row.id).execute();
    await emitSettings(tx, "recurrence", named(row), "deleted", {}, row.project_id);
    return { data: async () => ({ id: row.id }) };
  },
};

/** 新建到期的下一条。错过几次时只建最近的一条。tx 的成员是设定重复的人。 */
export async function createDueIssue(tx: Tx, row: RecurrenceRow) {
  const now = await today(tx);
  const every = { unit: row.unit, count: row.count };
  const due =
    row.next_due >= now ? row.next_due : nextOccurrence(row.starts_on, every, row.last_due, now);
  const { labels, assigneeId } = await usableDefaults(tx, row.labels, row.assignee_id);
  const project = await tx.db
    .selectFrom("project")
    .select("review_mode")
    .where("id", "=", row.project_id)
    .executeTakeFirstOrThrow();
  // 项目后来收紧了验收方式时，Agent 设定的重复不再放宽它。
  const kept = row.review_mode && (tx.isHuman || !isLooser(row.review_mode, project.review_mode));
  const { issueId = "" } = await issueOps["issue.create"](tx, {
    project: row.project_id,
    title: row.title,
    description: row.description,
    acceptance: row.acceptance,
    priority: row.priority,
    ...(row.estimate && { estimate: row.estimate }),
    dueDate: due,
    labels,
    related: [],
    links: [],
    ...(assigneeId && { assignee: assigneeId }),
    ...(kept && row.review_mode && { reviewMode: row.review_mode }),
  });
  await tx.db
    .updateTable("issue")
    .set({ recurrence_id: row.id })
    .where("id", "=", issueId)
    .execute();
  await tx.db
    .updateTable("recurrence")
    .set({ last_due: due, next_due: nextOccurrence(row.starts_on, every, due) })
    .where("id", "=", row.id)
    .execute();
}
