import { type Phase, SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import { conditions, usesField } from "../filter/index.ts";
import { loadIssueRefs, loadVocabulary } from "../read.ts";
import { findIssue, findProject, findStatus } from "../refs.ts";
import { newId, type Row, type Tx } from "../tx.ts";
import { allViews, readWorkspace } from "../views/index.ts";
import { diff, emitSettings, type Handlers, patchIssue, target } from "./shared.ts";

const duplicate = (what: string, name: string) =>
  new SignalError(
    "invalid_input",
    tr(`${what}「${name}」已存在`, `${what} “${name}” already exists`),
  );

function requireTimeZone(timeZone: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
  } catch {
    throw new SignalError(
      "invalid_input",
      tr(`无效的时区：${timeZone}`, `Invalid time zone: ${timeZone}`),
    );
  }
}

const statusesOf = (tx: Tx, projectId: string) =>
  tx.db
    .selectFrom("status")
    .selectAll()
    .where("project_id", "=", projectId)
    .orderBy("position")
    .execute();

/** 按给定次序重写位置，保持从 0 连续。 */
async function reorder(tx: Tx, ids: string[]) {
  for (const [position, id] of ids.entries()) {
    await tx.db.updateTable("status").set({ position }).where("id", "=", id).execute();
  }
}

const place = (ids: string[], id: string, position = ids.length) =>
  ids.filter((other) => other !== id).toSpliced(position, 0, id);

const statusOutcome = (tx: Tx, id: string) => ({
  data: async () => ({
    status: await tx.db
      .selectFrom("status")
      .select(["id", "name", "phase"])
      .where("id", "=", id)
      .executeTakeFirstOrThrow(),
  }),
});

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

export const vocabularyOps: Handlers<
  | "workspace.update"
  | "label_group.update"
  | "label.update"
  | "status.create"
  | "status.update"
  | "status.delete"
> = {
  async "workspace.update"(tx, args) {
    const current = await readWorkspace(tx.db);
    const timeZone = args.timeZone ?? current.timeZone;
    requireTimeZone(timeZone);
    await tx.db
      .updateTable("workspace")
      .set({ name: args.name ?? current.name, time_zone: timeZone })
      .execute();
    if (timeZone !== current.timeZone) {
      // 自然日的边界变了，按日期筛选的视图等于换了条件。
      for (const view of await allViews(tx.db)) {
        if (!usesField(view.ownFilter, "created", "updated", "ended")) continue;
        await tx.db
          .updateTable("saved_view")
          .set({ query_version: view.queryVersion + 1 })
          .where("id", "=", view.id)
          .execute();
      }
    }
    const before = { name: current.name, timeZone: current.timeZone };
    const after = { name: args.name ?? current.name, timeZone };
    const named = { id: "workspace", name: after.name };
    await emitSettings(tx, "workspace", named, "edited", diff(before, after));
    return { data: async () => ({ workspace: await readWorkspace(tx.db) }) };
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
      if (existing) throw duplicate(tr("标签组", "List label groups"), args.name);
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

  async "status.create"(tx, args) {
    const project = await findProject(tx.db, args.project);
    const existing = await statusesOf(tx, project.id);
    if (existing.some((s) => s.name === args.name))
      throw duplicate(tr("状态", "Status"), args.name);
    const id = newId("sts");
    await tx.db
      .insertInto("status")
      .values({
        id,
        project_id: project.id,
        name: args.name,
        phase: args.phase as Phase,
        position: existing.length,
      })
      .execute();
    const ids = existing.map((s) => s.id);
    await reorder(tx, place(ids, id, args.position));
    await emitSettings(tx, "status", { id, name: args.name }, "created", {}, project.id);
    return statusOutcome(tx, id);
  },

  async "status.update"(tx, args) {
    const project = await findProject(tx.db, args.project);
    const status = await findStatus(tx.db, project.id, args.status);
    const existing = await statusesOf(tx, project.id);
    if (args.name && existing.some((s) => s.name === args.name && s.id !== status.id)) {
      throw duplicate(tr("状态", "Status"), args.name);
    }
    if (args.name) {
      await tx.db
        .updateTable("status")
        .set({ name: args.name })
        .where("id", "=", status.id)
        .execute();
    }
    if (args.position !== undefined) {
      const ids = existing.map((s) => s.id);
      await reorder(tx, place(ids, status.id, args.position));
    }
    const after = (await statusesOf(tx, project.id)).find((s) => s.id === status.id) ?? status;
    const fields = ({ name, position }: Row<"status">) => ({ name, position });
    const changes = diff(fields(status), fields(after));
    await emitSettings(tx, "status", after, "edited", changes, project.id);
    return statusOutcome(tx, status.id);
  },

  async "status.delete"(tx, args) {
    const project = await findProject(tx.db, args.project);
    const status = await findStatus(tx.db, project.id, args.status);
    const remaining = (await statusesOf(tx, project.id)).filter((s) => s.id !== status.id);
    const samePhase = remaining.filter((s) => s.phase === status.phase);
    if (!samePhase.length) {
      throw new SignalError(
        "invalid_input",
        tr("每个阶段至少保留一个状态", "Every phase must keep at least one status"),
      );
    }
    const issues = await tx.db
      .selectFrom("issue")
      .select("id")
      .where("status_id", "=", status.id)
      .orderBy("number")
      .execute();
    const destination = args.moveTo ? await findStatus(tx.db, project.id, args.moveTo) : null;
    if (issues.length && !destination) {
      throw new SignalError(
        "invalid_input",
        tr(
          "仍有 Issue 使用该状态，请指定 moveTo",
          "Some issues still use this status. Specify moveTo",
        ),
        {
          candidates: samePhase.map((s) => s.name),
        },
      );
    }
    if (destination && !samePhase.some((s) => s.id === destination.id)) {
      throw new SignalError(
        "invalid_input",
        tr("迁移目标须为同一阶段的其他状态", "moveTo must be another status in the same phase"),
        {
          candidates: samePhase.map((s) => s.name),
        },
      );
    }
    for (const { id } of issues) {
      const issue = await findIssue(tx.db, id);
      const changes = await patchIssue(tx, issue, { status_id: destination?.id });
      await tx.emit("issue.updated", target(issue), { changes });
    }
    await tx.db.deleteFrom("status").where("id", "=", status.id).execute();
    await reorder(
      tx,
      remaining.map((s) => s.id),
    );
    await emitSettings(tx, "status", status, "deleted", {}, project.id);
    const affected = (await allViews(tx.db)).filter(
      (view) =>
        (view.visibility === "shared" || view.ownerId === tx.member.id) &&
        [...conditions(view.ownFilter)].some(
          ([, c]) => c.field === "status" && c.values.includes(status.id),
        ),
    );
    return {
      data: async () => ({
        moved: issues.length,
        affectedViews: affected.map(({ id, name }) => ({ id, name })),
      }),
    };
  },
};
