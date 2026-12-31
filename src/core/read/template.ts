import { type IssueTemplate, SignalError, type templateQueries } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import type { Db } from "../../db/open.ts";
import { findProject } from "../refs.ts";
import type { Row } from "../tx.ts";
import type { Readers } from "./context.ts";
import { loadLabels } from "./label.ts";
import { membersById } from "./member.ts";

export type TemplateRow = Row<"issue_template">;

export async function findTemplate(db: Db, id: string): Promise<TemplateRow> {
  const row = await db
    .selectFrom("issue_template")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirst();
  if (!row) throw new SignalError("not_found", tr("模板不存在", "Template not found"), { ref: id });
  return row;
}

async function toTemplates(db: Db, rows: TemplateRow[]): Promise<IssueTemplate[]> {
  const projects = await db.selectFrom("project").select(["id", "key", "name"]).execute();
  const labels = await loadLabels(db);
  const members = await membersById(
    db,
    rows.map((row) => row.assignee_id),
  );
  return rows.map((row) => {
    const own: string[] = JSON.parse(row.labels);
    return {
      id: row.id,
      name: row.name,
      project: projects.find((project) => project.id === row.project_id) ?? null,
      title: row.title,
      description: row.description,
      acceptance: row.acceptance,
      priority: row.priority,
      labels: labels.filter((label) => own.includes(label.id)),
      assignee: members.get(row.assignee_id ?? "") ?? null,
      version: row.version,
      updatedAt: row.updated_at,
    };
  });
}

export async function readTemplate(db: Db, id: string): Promise<IssueTemplate> {
  const [template] = await toTemplates(db, [await findTemplate(db, id)]);
  if (!template) throw new Error(`模板不存在：${id}`);
  return template;
}

export const templateReaders: Readers<keyof typeof templateQueries> = {
  "template.list": async ({ db }, args) => {
    const project = args.project ? await findProject(db, args.project) : null;
    const rows = await db
      .selectFrom("issue_template")
      .selectAll()
      .$if(project !== null, (q) =>
        q.where((eb) =>
          eb.or([eb("project_id", "is", null), eb("project_id", "=", project?.id ?? "")]),
        ),
      )
      .orderBy("name")
      .execute();
    return toTemplates(db, rows);
  },
};
