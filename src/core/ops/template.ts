import { type OperationArgs, type Priority, SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import { loadLabels } from "../read/label.ts";
import { findTemplate, readTemplate, type TemplateRow } from "../read/template.ts";
import { findActiveMember, findProject } from "../refs.ts";
import { newId, type Tx } from "../tx.ts";
import type { Handlers } from "./shared/handlers.ts";
import { nextLabels } from "./shared/label.ts";
import { diff, emitSettings } from "./shared/settings.ts";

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

interface AppliedTemplate {
  description: string;
  acceptance: string;
  priority: Priority;
  labels: string[];
  assigneeId: string | null;
}

/** 保存后才停用的标签和成员略过，不挡住新建。savedLabels 为标签 ID 的 JSON 数组。 */
export async function usableDefaults(tx: Tx, savedLabels: string, assigneeId: string | null) {
  const labels = await loadLabels(tx.db, JSON.parse(savedLabels));
  const assignee = assigneeId
    ? await tx.db
        .selectFrom("member")
        .select("id")
        .where("id", "=", assigneeId)
        .where("disabled_at", "is", null)
        .executeTakeFirst()
    : null;
  return {
    labels: labels.filter((label) => !label.disabled).map((label) => label.id),
    assigneeId: assignee?.id ?? null,
  };
}

/** 新建任务时取模板的内容。 */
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
  return {
    description: row.description,
    acceptance: row.acceptance,
    priority: row.priority,
    ...(await usableDefaults(tx, row.labels, row.assignee_id)),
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
