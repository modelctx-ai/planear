import type { Changes, Phase, ProjectState, ReviewMode } from "../../contract/index.ts";
import { SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import { isLooser, loadProjects, loadVocabulary } from "../read.ts";
import { findActiveMember, findProject, findTeam } from "../refs.ts";
import { newId, type Tx } from "../tx.ts";
import { emitSettings, type Handlers, nextLabels, patchEach } from "./shared.ts";

/** 用创建项目时的语言。 */
const defaultStatuses = (): [name: string, phase: Phase][] => [
  [tr("待整理", "Backlog"), "backlog"],
  [tr("待办", "Todo"), "todo"],
  [tr("进行中", "In Progress"), "in_progress"],
  [tr("待审核", "In Review"), "in_review"],
  [tr("已完成", "Done"), "done"],
  [tr("已取消", "Canceled"), "canceled"],
];

const isClosed = (state: ProjectState) => state === "completed" || state === "canceled";

const projectOutcome = (tx: Tx, id: string) => ({
  data: async () => {
    const [project] = await loadProjects(tx.db, id);
    if (!project) throw new Error(`项目不存在：${id}`);
    return { project };
  },
});

async function replaceLabels(tx: Tx, projectId: string, labels: string[]) {
  await tx.db.deleteFrom("project_label").where("project_id", "=", projectId).execute();
  if (!labels.length) return;
  await tx.db
    .insertInto("project_label")
    .values(labels.map((label_id) => ({ project_id: projectId, label_id })))
    .execute();
}

/** 任务不能留在其他团队未结束的周期里。 */
async function leaveCycles(tx: Tx, projectId: string) {
  const rows = await tx.db
    .selectFrom("issue")
    .innerJoin("cycle", "cycle.id", "issue.cycle_id")
    .select("issue.id")
    .where("issue.project_id", "=", projectId)
    .where("cycle.closed_at", "is", null)
    .orderBy("issue.number")
    .execute();
  await patchEach(
    tx,
    rows.map((row) => row.id),
    { cycle_id: null },
  );
}

export const projectOps: Handlers<
  "project.create" | "project.update" | "label_group.create" | "label.create"
> = {
  async "project.create"(tx, args) {
    if (isLooser(args.reviewMode, "peer"))
      tx.requireHuman(
        tr("只有人能把验收方式设得更宽松", "Only a human can set a looser review mode"),
      );
    const existing = await tx.db
      .selectFrom("project")
      .select("id")
      .where("key", "=", args.key)
      .executeTakeFirst();
    if (existing)
      throw new SignalError(
        "invalid_input",
        tr(`短码 ${args.key} 已被使用`, `Key ${args.key} is already in use`),
        { refs: [existing.id] },
      );
    const id = newId("prj");
    const lead = args.lead ? await findActiveMember(tx.db, args.lead, tx.member) : null;
    await tx.db
      .insertInto("project")
      .values({
        id,
        key: args.key,
        name: args.name,
        goal: args.goal,
        description: args.description,
        links: JSON.stringify(args.links),
        state: args.state,
        priority: args.priority,
        health: null,
        start_date: args.startDate,
        ended_at: isClosed(args.state) ? tx.at : null,
        target_date: args.targetDate,
        team_id: args.team ? (await findTeam(tx.db, args.team)).id : null,
        lead_id: lead?.id ?? null,
        review_mode: args.reviewMode,
        stall_minutes: args.stallMinutes,
        progress: null,
        last_number: 0,
        version: 1,
        created_at: tx.at,
        updated_at: tx.at,
      })
      .execute();
    await tx.db
      .insertInto("status")
      .values(
        defaultStatuses().map(([name, phase], position) => ({
          id: newId("sts"),
          project_id: id,
          name,
          phase,
          position,
        })),
      )
      .execute();
    await replaceLabels(tx, id, await nextLabels(tx, [], args.labels, []));
    await tx.emit("project.created", { projectId: id }, { key: args.key });
    return projectOutcome(tx, id);
  },

  async "project.update"(tx, args) {
    const project = await findProject(tx.db, args.project);
    if (project.version !== args.version) {
      throw new SignalError(
        "version_conflict",
        tr("项目已被他人修改", "The project has been changed"),
        {
          version: project.version,
          current: (await loadProjects(tx.db, project.id))[0],
        },
      );
    }
    if (args.reviewMode && args.reviewMode !== project.review_mode) {
      tx.requireHuman(
        tr(
          "只有人能修改项目的默认验收方式",
          "Only a human can change the default review mode of a project",
        ),
      );
    }
    const lead =
      args.lead === undefined
        ? undefined
        : args.lead === null
          ? null
          : (await findActiveMember(tx.db, args.lead, tx.member)).id;
    const next = {
      name: args.name,
      goal: args.goal,
      description: args.description,
      links: args.links && JSON.stringify(args.links),
      state: args.state,
      priority: args.priority,
      health: args.health,
      start_date: args.startDate,
      target_date: args.targetDate,
      team_id: args.team ? (await findTeam(tx.db, args.team)).id : args.team,
      lead_id: lead,
      review_mode: args.reviewMode as ReviewMode | undefined,
      stall_minutes: args.stallMinutes,
      progress: args.progress,
    };
    const fields: Record<keyof typeof next, string> = {
      name: "name",
      goal: "goal",
      description: "description",
      links: "links",
      state: "state",
      priority: "priority",
      health: "health",
      start_date: "startDate",
      target_date: "targetDate",
      team_id: "team",
      lead_id: "lead",
      review_mode: "reviewMode",
      stall_minutes: "stallMinutes",
      progress: "progress",
    };
    const changes: Changes = {};
    for (const column of Object.keys(next) as (keyof typeof next)[]) {
      const value = next[column];
      if (value === undefined || value === project[column]) delete next[column];
      else changes[fields[column]] = [project[column], value];
    }
    if (args.addLabels || args.removeLabels) {
      const rows = await tx.db
        .selectFrom("project_label")
        .select("label_id")
        .where("project_id", "=", project.id)
        .execute();
      const before = rows.map((row) => row.label_id).toSorted();
      const after = await nextLabels(tx, before, args.addLabels ?? [], args.removeLabels ?? []);
      if (JSON.stringify(before) !== JSON.stringify(after)) {
        await replaceLabels(tx, project.id, after);
        changes.labels = [before, after];
      }
    }
    if (Object.keys(changes).length) {
      await tx.db
        .updateTable("project")
        .set({
          ...next,
          ...(next.state && { ended_at: isClosed(next.state) ? tx.at : null }),
          version: project.version + 1,
          updated_at: tx.at,
        })
        .where("id", "=", project.id)
        .execute();
      await tx.emit("project.updated", { projectId: project.id }, { changes });
      if (changes.team) await leaveCycles(tx, project.id);
    }
    return projectOutcome(tx, project.id);
  },

  async "label_group.create"(tx, args) {
    const existing = await tx.db
      .selectFrom("label_group")
      .select("id")
      .where("name", "=", args.name)
      .executeTakeFirst();
    if (existing)
      throw new SignalError(
        "invalid_input",
        tr(`标签组「${args.name}」已存在`, `Label group “${args.name}” already exists`),
        {
          refs: [existing.id],
        },
      );
    const group = { id: newId("lgr"), name: args.name, exclusive: args.exclusive };
    await tx.db
      .insertInto("label_group")
      .values({ ...group, exclusive: args.exclusive ? 1 : 0 })
      .execute();
    await emitSettings(tx, "label_group", group, "created");
    return { data: async () => ({ group }) };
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
    if (existing)
      throw new SignalError(
        "invalid_input",
        tr(`标签「${args.name}」已存在`, `Label “${args.name}” already exists`),
        {
          refs: [existing.id],
        },
      );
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
};
