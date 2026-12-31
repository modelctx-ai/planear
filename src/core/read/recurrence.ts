import { type Recurrence, type recurrenceQueries, SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import type { Db } from "../../db/open.ts";
import { required } from "../lookup.ts";
import { findProject } from "../refs.ts";
import type { Row } from "../tx.ts";
import type { Readers } from "./context.ts";
import { loadLabels } from "./label.ts";
import { membersById } from "./member.ts";

export type RecurrenceRow = Row<"recurrence">;

export async function findRecurrence(db: Db, id: string): Promise<RecurrenceRow> {
  const row = await db.selectFrom("recurrence").selectAll().where("id", "=", id).executeTakeFirst();
  if (!row)
    throw new SignalError("not_found", tr("定时任务不存在", "Recurring issue not found"), {
      ref: id,
    });
  return row;
}

async function toRecurrences(db: Db, rows: RecurrenceRow[]): Promise<Recurrence[]> {
  const projects = await db.selectFrom("project").select(["id", "key", "name"]).execute();
  const labels = await loadLabels(db);
  const members = await membersById(
    db,
    rows.flatMap((row) => [row.assignee_id, row.creator_id]),
  );
  return rows.map((row) => {
    const own: string[] = JSON.parse(row.labels);
    return {
      id: row.id,
      project: required(new Map(projects.map((p) => [p.id, p])), row.project_id),
      title: row.title,
      description: row.description,
      acceptance: row.acceptance,
      priority: row.priority,
      estimate: row.estimate,
      labels: labels.filter((label) => own.includes(label.id)),
      assignee: members.get(row.assignee_id ?? "") ?? null,
      every: { unit: row.unit, count: row.count },
      nextDue: row.next_due,
      creator: required(members, row.creator_id),
      version: row.version,
      updatedAt: row.updated_at,
    };
  });
}

export async function readRecurrence(db: Db, id: string): Promise<Recurrence> {
  const [recurrence] = await toRecurrences(db, [await findRecurrence(db, id)]);
  if (!recurrence) throw new Error(`定时任务不存在：${id}`);
  return recurrence;
}

export const recurrenceReaders: Readers<keyof typeof recurrenceQueries> = {
  "recurrence.list": async ({ db }, args) => {
    const project = args.project ? await findProject(db, args.project) : null;
    const rows = await db
      .selectFrom("recurrence")
      .selectAll()
      .$if(project !== null, (q) => q.where("project_id", "=", project?.id ?? ""))
      .orderBy("next_due")
      .orderBy("id")
      .execute();
    return toRecurrences(db, rows);
  },
};
