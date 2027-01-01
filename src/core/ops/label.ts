import { SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import { loadIssueRefs } from "../read/issue-ref.ts";
import { loadLabels, loadVocabulary } from "../read/label.ts";
import { newId, type Row, type Tx } from "../tx.ts";
import type { Handlers } from "./shared/handlers.ts";
import { labelIds } from "./shared/label.ts";
import { mergeLabels } from "./shared/merge-label.ts";
import { diff, duplicate, emitSettings } from "./shared/settings.ts";

/** 单选组内，同一 Issue 或项目不能挂多个标签。label 为将要移入该组的标签。 */
async function requireSingleLabel(tx: Tx, group: Row<"label_group">, label?: string) {
  const inGroup = await tx.db
    .selectFrom("label")
    .select("id")
    .where("group_id", "=", group.id)
    .execute();
  const labels = [...inGroup.map((row) => row.id), ...(label ? [label] : [])];
  if (labels.length < 2) return;
  const issues = await tx.db
    .selectFrom("issue_label")
    .select("issue_id")
    .where("label_id", "in", labels)
    .groupBy("issue_id")
    .having((eb) => eb.fn.countAll(), ">", 1)
    .execute();
  const projects = await tx.db
    .selectFrom("project_label")
    .innerJoin("project", "project.id", "project_label.project_id")
    .select("project.key")
    .where("project_label.label_id", "in", labels)
    .groupBy("project.key")
    .having((eb) => eb.fn.countAll(), ">", 1)
    .execute();
  if (!issues.length && !projects.length) return;
  const refs = await loadIssueRefs(
    tx.db,
    issues.map((row) => row.issue_id),
  );
  throw new SignalError(
    "invalid_input",
    tr(
      `有任务或项目挂了「${group.name}」中的多个标签`,
      `Some issues or projects have more than one label from “${group.name}”`,
    ),
    {
      refs: [...projects.map((row) => row.key), ...refs.map((issue) => issue.identifier)],
    },
  );
}

export const labelOps: Handlers<
  "label_group.create" | "label_group.update" | "label.create" | "label.update" | "label.merge"
> = {
  async "label_group.create"(tx, args) {
    const existing = await tx.db
      .selectFrom("label_group")
      .select("id")
      .where("name", "=", args.name)
      .executeTakeFirst();
    if (existing) throw duplicate(tr("标签组", "Label group"), args.name, { refs: [existing.id] });
    const group = { id: newId("lgr"), name: args.name, exclusive: args.exclusive };
    await tx.db
      .insertInto("label_group")
      .values({ ...group, exclusive: args.exclusive ? 1 : 0 })
      .execute();
    await emitSettings(tx, "label_group", group, "created");
    return { data: async () => ({ group }) };
  },

  async "label_group.update"(tx, args) {
    const group = await tx.db
      .selectFrom("label_group")
      .selectAll()
      .where("id", "=", args.group)
      .executeTakeFirst();
    if (!group)
      throw new SignalError("not_found", tr("标签组不存在", "Label group not found"), {
        ref: args.group,
      });
    if (args.name && args.name !== group.name) {
      const existing = await tx.db
        .selectFrom("label_group")
        .select("id")
        .where("name", "=", args.name)
        .executeTakeFirst();
      if (existing) throw duplicate(tr("标签组", "Label group"), args.name);
    }
    if (args.exclusive && !group.exclusive) await requireSingleLabel(tx, group);
    const name = args.name ?? group.name;
    const exclusive = args.exclusive ?? group.exclusive === 1;
    await tx.db
      .updateTable("label_group")
      .set({ name, exclusive: exclusive ? 1 : 0 })
      .where("id", "=", group.id)
      .execute();
    const before = { name: group.name, exclusive: group.exclusive === 1 };
    const changes = diff(before, { name, exclusive });
    await emitSettings(tx, "label_group", { id: group.id, name }, "edited", changes);
    return { data: async () => ({ group: { id: group.id, name, exclusive } }) };
  },

  async "label.create"(tx, args) {
    if (args.group) {
      const group = await tx.db
        .selectFrom("label_group")
        .select("id")
        .where("id", "=", args.group)
        .executeTakeFirst();
      if (!group)
        throw new SignalError("not_found", tr("标签组不存在", "Label group not found"), {
          ref: args.group,
        });
    }
    const existing = await tx.db
      .selectFrom("label")
      .select("id")
      .where("name", "=", args.name)
      .where("group_id", args.group ? "=" : "is", args.group ?? null)
      .executeTakeFirst();
    if (existing) throw duplicate(tr("标签", "Label"), args.name, { refs: [existing.id] });
    const id = newId("lbl");
    await tx.db
      .insertInto("label")
      .values({
        id,
        group_id: args.group ?? null,
        name: args.name,
        color: args.color ?? null,
        description: args.description,
      })
      .execute();
    await emitSettings(tx, "label", { id, name: args.name }, "created");
    return {
      data: async () => {
        const [label] = await loadVocabulary(tx.db, id);
        if (!label) throw new Error(`标签不存在：${id}`);
        return { label };
      },
    };
  },

  async "label.update"(tx, args) {
    const label = await tx.db
      .selectFrom("label")
      .selectAll()
      .where("id", "=", args.label)
      .executeTakeFirst();
    if (!label)
      throw new SignalError("not_found", tr("标签不存在", "Label not found"), { ref: args.label });
    const name = args.name ?? label.name;
    const groupId = args.group === undefined ? label.group_id : args.group;
    if (name !== label.name || groupId !== label.group_id) {
      const existing = await tx.db
        .selectFrom("label")
        .select("id")
        .where("name", "=", name)
        .where("group_id", groupId ? "=" : "is", groupId)
        .executeTakeFirst();
      if (existing) throw duplicate(tr("标签", "Label"), name);
    }
    if (groupId && groupId !== label.group_id) {
      const group = await tx.db
        .selectFrom("label_group")
        .selectAll()
        .where("id", "=", groupId)
        .executeTakeFirst();
      if (!group)
        throw new SignalError("not_found", tr("标签组不存在", "Label group not found"), {
          ref: groupId,
        });
      if (group.exclusive) await requireSingleLabel(tx, group, label.id);
    }
    const before = {
      name: label.name,
      group: label.group_id,
      color: label.color,
      description: label.description,
      disabled: label.disabled === 1,
    };
    const after = {
      name,
      group: groupId,
      color: args.color === undefined ? label.color : args.color,
      description: args.description ?? label.description,
      disabled: args.disabled ?? before.disabled,
    };
    const { group, disabled, ...rest } = after;
    await tx.db
      .updateTable("label")
      .set({ ...rest, group_id: group, disabled: disabled ? 1 : 0 })
      .where("id", "=", label.id)
      .execute();
    await emitSettings(tx, "label", { id: label.id, name }, "edited", diff(before, after));
    return {
      data: async () => {
        const [updated] = await loadVocabulary(tx.db, label.id);
        if (!updated) throw new Error(`标签不存在：${label.id}`);
        return { label: updated };
      },
    };
  },

  async "label.merge"(tx, args) {
    tx.requireHuman(tr("只有人能合并标签", "Only a human can merge labels"));
    const [into = ""] = await labelIds(tx, [args.into]);
    const ids = new Set(await labelIds(tx, args.labels));
    if (ids.has(into))
      throw new SignalError(
        "invalid_input",
        tr("不能把标签合并到它自己", "A label cannot be merged into itself"),
        { refs: [into] },
      );
    const labels = await loadLabels(tx.db, [into, ...ids]);
    const kept = labels.find(({ id }) => id === into);
    if (!kept) throw new Error(`标签不存在：${into}`);
    if (kept.disabled)
      throw new SignalError(
        "invalid_input",
        tr(`标签「${kept.name}」已停用`, `Label “${kept.name}” is disabled`),
        { refs: [into] },
      );
    const gone = labels.filter(({ id }) => id !== into);
    const issues = await mergeLabels(tx, gone, kept);
    for (const label of gone)
      await emitSettings(tx, "label", label, "deleted", { mergedInto: [null, kept.name] });
    return {
      data: async () => {
        const [label] = await loadVocabulary(tx.db, into);
        if (!label) throw new Error(`标签不存在：${into}`);
        return { label, issues };
      },
    };
  },
};
