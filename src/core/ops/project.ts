import {
  type Changes,
  type Phase,
  type ProjectState,
  type ReviewMode,
  SignalError,
} from "../../contract/index.ts";
import { repositoryUrl } from "../../contract/link-target.ts";
import { tr } from "../../contract/locale.ts";
import { loadProjects } from "../read/project.ts";
import { findActiveMember, findProject, findTeam } from "../refs.ts";
import { isLooser } from "../review-mode.ts";
import { newId, type Tx } from "../tx.ts";
import { requireOpenProject, setProjectArchived, unfinishedIn } from "./shared/archive.ts";
import { restoreProject } from "./shared/cleanup.ts";
import type { Handlers } from "./shared/handlers.ts";
import { patchEach } from "./shared/issue.ts";
import { nextLabels } from "./shared/label.ts";
import { requireGuide } from "./shared/settings.ts";

/** 用创建项目时的语言。 */
const defaultStatuses = (): [name: string, phase: Phase][] => [
  [tr("待整理", "Backlog"), "backlog"],
  [tr("待办", "Todo"), "todo"],
  [tr("进行中", "In Progress"), "in_progress"],
  [tr("待审核", "In Review"), "in_review"],
  [tr("已完成", "Done"), "done"],
  [tr("已取消", "Canceled"), "canceled"],
];

function repositoriesOf(input: string[]): string {
  const urls = input.map((text) => {
    const url = repositoryUrl(text);
    if (url) return url;
    throw new SignalError(
      "invalid_input",
      tr(`不是仓库地址：${text}`, `Not a repository URL: ${text}`),
    );
  });
  return JSON.stringify([...new Set(urls)]);
}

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

/** 除版本以外的检查和修改，单个与批量共用。 */
async function updateProject(
  tx: Tx,
  project: Awaited<ReturnType<typeof findProject>>,
  args: Omit<Parameters<Handlers<"project.update">["project.update"]>[1], "project" | "version">,
) {
  requireOpenProject(project);
  if (args.reviewMode && args.reviewMode !== project.review_mode) {
    tx.requireHuman(
      tr(
        "只有人能修改项目的默认验收方式",
        "Only a human can change the default review mode of a project",
      ),
    );
  }
  if (args.guidance !== undefined && args.guidance !== project.guidance) requireGuide(tx);
  const lead =
    args.lead === undefined
      ? undefined
      : args.lead === null
        ? null
        : (await findActiveMember(tx.db, args.lead, tx.member)).id;
  const next = {
    name: args.name,
    icon: args.icon,
    color: args.color,
    goal: args.goal,
    description: args.description,
    repositories: args.repositories && repositoriesOf(args.repositories),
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
    guidance: args.guidance,
  };
  const fields: Record<keyof typeof next, string> = {
    name: "name",
    icon: "icon",
    color: "color",
    goal: "goal",
    description: "description",
    repositories: "repositories",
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
    guidance: "guidance",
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
}

export const projectOps: Handlers<
  | "project.create"
  | "project.update"
  | "project.update_many"
  | "project.archive"
  | "project.restore"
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
        icon: args.icon ?? null,
        color: args.color ?? null,
        goal: args.goal,
        description: args.description,
        repositories: repositoriesOf(args.repositories),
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
    await updateProject(tx, project, args);
    return projectOutcome(tx, project.id);
  },

  async "project.update_many"(tx, { projects: refs, ...args }) {
    const ids = new Set<string>();
    for (const ref of refs) ids.add((await findProject(tx.db, ref)).id);
    for (const id of ids) {
      const project = await findProject(tx.db, id);
      try {
        await updateProject(tx, project, args);
      } catch (error) {
        if (!(error instanceof SignalError)) throw error;
        throw new SignalError(
          error.code,
          `${project.name}${tr("：", ": ")}${error.message}`,
          error.facts,
        );
      }
    }
    return {
      data: async () => ({
        projects: (await loadProjects(tx.db)).filter((project) => ids.has(project.id)),
      }),
    };
  },

  async "project.archive"(tx, args) {
    const project = await findProject(tx.db, args.project);
    if (project.archived_at) return projectOutcome(tx, project.id);
    if (!isClosed(project.state))
      throw new SignalError(
        "not_allowed",
        tr("已完成或已取消的项目才能归档", "Only a completed or canceled project can be archived"),
      );
    const unfinished = await unfinishedIn(tx, project.id);
    if (unfinished.length)
      throw new SignalError(
        "invalid_input",
        tr(`还有 ${unfinished.length} 条任务没有结束`, `Issues still open: ${unfinished.length}`),
        { refs: unfinished },
      );
    await setProjectArchived(tx, project, true);
    return projectOutcome(tx, project.id);
  },

  async "project.restore"(tx, args) {
    const project = await findProject(tx.db, args.project);
    if (project.deleted_at) await restoreProject(tx, project);
    else if (project.archived_at) await setProjectArchived(tx, project, false);
    return projectOutcome(tx, project.id);
  },
};
