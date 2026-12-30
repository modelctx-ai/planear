import type { Changes, Phase, ProjectState, ReviewMode } from "../../contract/index.ts";
import { PlanearError } from "../../contract/index.ts";
import { isLooser, loadProjects, loadVocabulary } from "../read.ts";
import { findMember, findProject } from "../refs.ts";
import { newId, type Tx } from "../tx.ts";
import type { Handlers } from "./shared.ts";

const DEFAULT_STATUSES: [name: string, phase: Phase][] = [
  ["待整理", "backlog"],
  ["待办", "todo"],
  ["进行中", "in_progress"],
  ["待审核", "in_review"],
  ["已完成", "done"],
  ["已取消", "canceled"],
];

const isClosed = (state: ProjectState) => state === "completed" || state === "canceled";

const projectOutcome = (tx: Tx, id: string) => ({
  data: async () => {
    const [project] = await loadProjects(tx.db, id);
    if (!project) throw new Error(`项目不存在：${id}`);
    return { project };
  },
});

export const projectOps: Handlers<
  "project.create" | "project.update" | "label_group.create" | "label.create"
> = {
  async "project.create"(tx, args) {
    if (isLooser(args.reviewMode, "peer")) tx.requireHuman("只有人能把验收方式设得更宽松");
    const existing = await tx.db
      .selectFrom("project")
      .select("id")
      .where("key", "=", args.key)
      .executeTakeFirst();
    if (existing)
      throw new PlanearError("invalid_input", `短码 ${args.key} 已被使用`, { refs: [existing.id] });
    const id = newId("prj");
    const lead = args.lead ? await findMember(tx.db, args.lead, tx.member) : null;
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
        DEFAULT_STATUSES.map(([name, phase], position) => ({
          id: newId("sts"),
          project_id: id,
          name,
          phase,
          position,
        })),
      )
      .execute();
    await tx.emit("project.created", { projectId: id }, { key: args.key });
    return projectOutcome(tx, id);
  },

  async "project.update"(tx, args) {
    const project = await findProject(tx.db, args.project);
    if (project.version !== args.version) {
      throw new PlanearError("version_conflict", "项目已被他人修改", {
        version: project.version,
        current: (await loadProjects(tx.db, project.id))[0],
      });
    }
    if (args.reviewMode && args.reviewMode !== project.review_mode) {
      tx.requireHuman("只有人能修改项目的默认验收方式");
    }
    const lead =
      args.lead === undefined
        ? undefined
        : args.lead === null
          ? null
          : (await findMember(tx.db, args.lead, tx.member)).id;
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
      throw new PlanearError("invalid_input", `标签组「${args.name}」已存在`, {
        refs: [existing.id],
      });
    const group = { id: newId("lgr"), name: args.name, exclusive: args.exclusive };
    await tx.db
      .insertInto("label_group")
      .values({ ...group, exclusive: args.exclusive ? 1 : 0 })
      .execute();
    return { data: async () => ({ group }) };
  },

  async "label.create"(tx, args) {
    if (args.group) {
      const group = await tx.db
        .selectFrom("label_group")
        .select("id")
        .where("id", "=", args.group)
        .executeTakeFirst();
      if (!group) throw new PlanearError("not_found", "标签组不存在", { ref: args.group });
    }
    const existing = await tx.db
      .selectFrom("label")
      .select("id")
      .where("name", "=", args.name)
      .where("group_id", args.group ? "=" : "is", args.group ?? null)
      .executeTakeFirst();
    if (existing)
      throw new PlanearError("invalid_input", `标签「${args.name}」已存在`, {
        refs: [existing.id],
      });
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
    return {
      data: async () => {
        const [label] = await loadVocabulary(tx.db, id);
        if (!label) throw new Error(`标签不存在：${id}`);
        return { label };
      },
    };
  },
};
