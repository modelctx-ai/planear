import { type Phase, PlanearError } from "../../contract/index.ts";
import { conditions, usesField } from "../filter/index.ts";
import { loadIssueRefs, loadVocabulary } from "../read.ts";
import { findIssue, findProject, findStatus } from "../refs.ts";
import { newId, type Row, type Tx } from "../tx.ts";
import { allViews, readWorkspace } from "../views/index.ts";
import { type Handlers, patchIssue, target } from "./shared.ts";

const duplicate = (what: string, name: string) =>
  new PlanearError("invalid_input", `${what}「${name}」已存在`, { name });

function requireTimeZone(timeZone: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
  } catch {
    throw new PlanearError("invalid_input", `无效的时区：${timeZone}`, { timeZone });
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

/** 改为单选前，找出已挂同组多个标签的 Issue。 */
async function requireSingleLabel(tx: Tx, group: Row<"label_group">) {
  const rows = await tx.db
    .selectFrom("issue_label")
    .innerJoin("label", "label.id", "issue_label.label_id")
    .select("issue_label.issue_id")
    .where("label.group_id", "=", group.id)
    .groupBy("issue_label.issue_id")
    .having((eb) => eb.fn.countAll(), ">", 1)
    .execute();
  if (!rows.length) return;
  const issues = await loadIssueRefs(
    tx.db,
    rows.map((r) => r.issue_id),
  );
  throw new PlanearError("invalid_input", `有 Issue 挂了「${group.name}」中的多个标签`, {
    issues: issues.map((i) => i.identifier),
  });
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
        if (!usesField(view.ownFilter, "created", "updated")) continue;
        await tx.db
          .updateTable("saved_view")
          .set({ query_version: view.queryVersion + 1 })
          .where("id", "=", view.id)
          .execute();
      }
    }
    return { data: async () => ({ workspace: await readWorkspace(tx.db) }) };
  },

  async "label_group.update"(tx, args) {
    const group = await tx.db
      .selectFrom("label_group")
      .selectAll()
      .where("id", "=", args.group)
      .executeTakeFirst();
    if (!group) throw new PlanearError("not_found", "标签组不存在", { ref: args.group });
    if (args.name && args.name !== group.name) {
      const existing = await tx.db
        .selectFrom("label_group")
        .select("id")
        .where("name", "=", args.name)
        .executeTakeFirst();
      if (existing) throw duplicate("标签组", args.name);
    }
    if (args.exclusive && !group.exclusive) await requireSingleLabel(tx, group);
    const name = args.name ?? group.name;
    const exclusive = args.exclusive ?? group.exclusive === 1;
    await tx.db
      .updateTable("label_group")
      .set({ name, exclusive: exclusive ? 1 : 0 })
      .where("id", "=", group.id)
      .execute();
    return { data: async () => ({ group: { id: group.id, name, exclusive } }) };
  },

  async "label.update"(tx, args) {
    const label = await tx.db
      .selectFrom("label")
      .selectAll()
      .where("id", "=", args.label)
      .executeTakeFirst();
    if (!label) throw new PlanearError("not_found", "标签不存在", { ref: args.label });
    if (args.name && args.name !== label.name) {
      const existing = await tx.db
        .selectFrom("label")
        .select("id")
        .where("name", "=", args.name)
        .where("group_id", label.group_id ? "=" : "is", label.group_id)
        .executeTakeFirst();
      if (existing) throw duplicate("标签", args.name);
    }
    await tx.db
      .updateTable("label")
      .set({
        name: args.name ?? label.name,
        color: args.color === undefined ? label.color : args.color,
        description: args.description ?? label.description,
        disabled: args.disabled === undefined ? label.disabled : args.disabled ? 1 : 0,
      })
      .where("id", "=", label.id)
      .execute();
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
    if (existing.some((s) => s.name === args.name)) throw duplicate("状态", args.name);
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
    return statusOutcome(tx, id);
  },

  async "status.update"(tx, args) {
    const project = await findProject(tx.db, args.project);
    const status = await findStatus(tx.db, project.id, args.status);
    const existing = await statusesOf(tx, project.id);
    if (args.name && existing.some((s) => s.name === args.name && s.id !== status.id)) {
      throw duplicate("状态", args.name);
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
    return statusOutcome(tx, status.id);
  },

  async "status.delete"(tx, args) {
    const project = await findProject(tx.db, args.project);
    const status = await findStatus(tx.db, project.id, args.status);
    const remaining = (await statusesOf(tx, project.id)).filter((s) => s.id !== status.id);
    const samePhase = remaining.filter((s) => s.phase === status.phase);
    if (!samePhase.length) {
      throw new PlanearError("invalid_input", "每个阶段至少保留一个状态", { phase: status.phase });
    }
    const issues = await tx.db
      .selectFrom("issue")
      .select("id")
      .where("status_id", "=", status.id)
      .orderBy("number")
      .execute();
    const destination = args.moveTo ? await findStatus(tx.db, project.id, args.moveTo) : null;
    if (issues.length && !destination) {
      throw new PlanearError("invalid_input", "仍有 Issue 使用该状态，请指定 moveTo", {
        issues: issues.length,
        candidates: samePhase.map((s) => s.name),
      });
    }
    if (destination && !samePhase.some((s) => s.id === destination.id)) {
      throw new PlanearError("invalid_input", "迁移目标须为同一阶段的其他状态", {
        phase: status.phase,
        candidates: samePhase.map((s) => s.name),
      });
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
