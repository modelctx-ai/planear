import {
  type IssueTemplate,
  type OperationArgs,
  type Priority,
  SignalError,
  type templateQueries,
} from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import type { Db } from "../../db/open.ts";
import { loadLabels, membersById } from "../read.ts";
import type { Readers } from "../readers.ts";
import { findActiveMember, findProject } from "../refs.ts";
import { newId, type Row, type Tx } from "../tx.ts";
import { diff, emitSettings, type Handlers, nextLabels } from "./shared.ts";

type TemplateRow = Row<"issue_template">;

async function findTemplate(db: Db, id: string): Promise<TemplateRow> {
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

async function readTemplate(db: Db, id: string): Promise<IssueTemplate> {
  const [template] = await toTemplates(db, [await findTemplate(db, id)]);
  if (!template) throw new Error(`模板不存在：${id}`);
  return template;
}

async function requireFreeName(tx: Tx, projectId: string | null, name: string, ownId = "") {
  const existing = await tx.db
    .selectFrom("issue_template")
    .select("id")
    .where("name", "=", name)
    .where("id", "<>", ownId)
    .where("project_id", projectId ? "=" : "is", projectId)
    .executeTakeFirst();
  if (existing) {
    throw new SignalError(
      "invalid_input",
      tr(`已有模板「${name}」`, `Template “${name}” already exists`),
      { refs: [existing.id] },
    );
  }
}

export interface AppliedTemplate {
  description: string;
  acceptance: string;
  priority: Priority;
  labels: string[];
  assigneeId: string | null;
}

/** 新建任务时取模板的内容。模板保存后才停用的标签和成员略过，不挡住新建。 */
export async function applyTemplate(
  tx: Tx,
  id: string,
  projectId: string,
): Promise<AppliedTemplate> {
  const row = await findTemplate(tx.db, id);
  if (row.project_id && row.project_id !== projectId) {
    throw new SignalError(
      "invalid_input",
      tr(`模板「${row.name}」属于其他项目`, `Template “${row.name}” belongs to another project`),
      { refs: [row.id] },
    );
  }
  const labels = await loadLabels(tx.db, JSON.parse(row.labels));
  const assignee = row.assignee_id
    ? await tx.db
        .selectFrom("member")
        .select("id")
        .where("id", "=", row.assignee_id)
        .where("disabled_at", "is", null)
        .executeTakeFirst()
    : null;
  return {
    description: row.description,
    acceptance: row.acceptance,
    priority: row.priority,
    labels: labels.filter((label) => !label.disabled).map((label) => label.id),
    assigneeId: assignee?.id ?? null,
  };
}

type Fields = Omit<OperationArgs<"template.create">, "project">;
const columnsOf = async (tx: Tx, fields: Partial<Fields>, current: string[]) => ({
  ...(fields.name !== undefined && { name: fields.name }),
  ...(fields.title !== undefined && { title: fields.title }),
  ...(fields.description !== undefined && { description: fields.description }),
  ...(fields.acceptance !== undefined && { acceptance: fields.acceptance }),
  ...(fields.priority !== undefined && { priority: fields.priority }),
  ...(fields.labels !== undefined && {
    labels: JSON.stringify(
      await nextLabels(
        tx,
        current,
        fields.labels,
        current.filter((id) => !fields.labels?.includes(id)),
      ),
    ),
  }),
  ...(fields.assignee !== undefined && {
    assignee_id: fields.assignee
      ? (await findActiveMember(tx.db, fields.assignee, tx.member)).id
      : null,
  }),
});

const outcome = (tx: Tx, id: string) => ({
  data: async () => ({ template: await readTemplate(tx.db, id) }),
});

const recorded = (row: TemplateRow) => ({
  name: row.name,
  title: row.title,
  description: row.description,
  acceptance: row.acceptance,
  priority: row.priority,
  labels: JSON.parse(row.labels),
  assignee: row.assignee_id,
});

export const templateOps: Handlers<"template.create" | "template.update" | "template.delete"> = {
  async "template.create"(tx, { project: projectRef, ...fields }) {
    const projectId = projectRef ? (await findProject(tx.db, projectRef)).id : null;
    await requireFreeName(tx, projectId, fields.name);
    const id = newId("tpl");
    await tx.db
      .insertInto("issue_template")
      .values({
        id,
        project_id: projectId,
        name: fields.name,
        title: fields.title,
        description: fields.description,
        acceptance: fields.acceptance,
        priority: fields.priority,
        labels: "[]",
        assignee_id: null,
        ...(await columnsOf(tx, { labels: fields.labels, assignee: fields.assignee }, [])),
        version: 1,
        created_at: tx.at,
        updated_at: tx.at,
      })
      .execute();
    await emitSettings(tx, "template", { id, name: fields.name }, "created", {}, projectId);
    return outcome(tx, id);
  },

  async "template.update"(tx, { template: id, version, ...fields }) {
    const row = await findTemplate(tx.db, id);
    if (row.version !== version) {
      throw new SignalError(
        "version_conflict",
        tr("模板已被修改", "The template has been changed"),
        {
          version: row.version,
          current: await readTemplate(tx.db, id),
        },
      );
    }
    if (fields.name) await requireFreeName(tx, row.project_id, fields.name, id);
    const next = { ...row, ...(await columnsOf(tx, fields, JSON.parse(row.labels))) };
    const changes = diff(recorded(row), recorded(next));
    if (Object.keys(changes).length) {
      await tx.db
        .updateTable("issue_template")
        .set({ ...next, version: row.version + 1, updated_at: tx.at })
        .where("id", "=", id)
        .execute();
    }
    await emitSettings(tx, "template", next, "edited", changes, row.project_id);
    return outcome(tx, id);
  },

  async "template.delete"(tx, args) {
    const row = await findTemplate(tx.db, args.template);
    await tx.db.deleteFrom("issue_template").where("id", "=", row.id).execute();
    await emitSettings(tx, "template", row, "deleted", {}, row.project_id);
    return { data: async () => ({ id: row.id }) };
  },
};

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
