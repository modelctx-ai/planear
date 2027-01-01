import {
  type Changes,
  type LinkItem,
  type OperationArgs,
  type ReviewMode,
  SignalError,
} from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import { activeClaim } from "../read/claim.ts";
import { loadIssue, loadIssues } from "../read/issue.ts";
import {
  findActiveMember,
  findCycle,
  findIssue,
  findMilestone,
  findProject,
  findStatus,
  firstStatus,
  type IssueRow,
} from "../refs.ts";
import { effectiveReviewMode, isLooser } from "../review-mode.ts";
import { newId, type Row, type Tx } from "../tx.ts";
import { requireOpenProject, setArchived } from "./shared/archive.ts";
import { endClaim } from "./shared/claim.ts";
import { withDownstream } from "./shared/downstream.ts";
import type { Handlers } from "./shared/handlers.ts";
import { notifyAssignee } from "./shared/inbox.ts";
import {
  isEnded,
  issueOutcome,
  moveTo,
  patchIssue,
  requireActive,
  requirePhase,
  target,
  UNFINISHED,
} from "./shared/issue.ts";
import { nextLabels } from "./shared/label.ts";
import { lastPosition } from "./shared/position.ts";
import { publish } from "./shared/publish.ts";
import { replaceDependencies, replaceRelated, resolveParent, subtree } from "./shared/relation.ts";
import { spendDraft } from "./shared/text.ts";
import { applyTemplate } from "./template.ts";

async function resolveCycle(tx: Tx, teamId: string | null, ref: string): Promise<string> {
  if (!teamId)
    throw new SignalError(
      "invalid_input",
      tr(
        "项目不属于任何团队，不能放入周期",
        "The project has no team, so its issues cannot be put in a cycle",
      ),
    );
  const cycle = await findCycle(tx.db, teamId, ref);
  if (cycle.closed_at)
    throw new SignalError(
      "invalid_input",
      tr(`周期 ${cycle.number} 已结束`, `Cycle ${cycle.number} is already completed`),
    );
  return cycle.id;
}

async function changeLabels(
  tx: Tx,
  issue: IssueRow,
  add: string[],
  remove: string[],
): Promise<Changes> {
  const rows = await tx.db
    .selectFrom("issue_label")
    .select("label_id")
    .where("issue_id", "=", issue.id)
    .execute();
  const before = rows.map((r) => r.label_id).toSorted();
  const after = await nextLabels(tx, before, add, remove);
  if (JSON.stringify(before) === JSON.stringify(after)) return {};
  await tx.db.deleteFrom("issue_label").where("issue_id", "=", issue.id).execute();
  if (after.length) {
    await tx.db
      .insertInto("issue_label")
      .values(after.map((label_id) => ({ issue_id: issue.id, label_id })))
      .execute();
  }
  return { labels: [before, after] };
}

function reviewModePatch(tx: Tx, issue: IssueRow, mode: ReviewMode | null) {
  const next = { review_mode: mode, review_mode_by_human: mode && tx.isHuman ? 1 : 0 };
  if (isLooser(mode ?? issue.default_review_mode, effectiveReviewMode(issue))) {
    tx.requireHuman(tr("只有人能把验收方式改得更宽松", "Only a human can loosen the review mode"));
  }
  // 与现值相同时不改写是谁设置的，避免 Agent 的无效修改抹掉人的决定。
  return mode === issue.review_mode ? {} : next;
}

async function versionConflict(tx: Tx, issue: IssueRow, version: number): Promise<SignalError> {
  const events = await tx.db
    .selectFrom("event")
    .select("payload")
    .where("issue_id", "=", issue.id)
    .orderBy("seq")
    .execute();
  const fields = new Set<string>();
  for (const event of events) {
    const payload = JSON.parse(event.payload);
    if (payload.version > version) {
      for (const field of Object.keys(payload.changes ?? {})) fields.add(field);
    }
  }
  return new SignalError(
    "version_conflict",
    tr(
      `${issue.identifier} 已被修改，请读取新版本`,
      `${issue.identifier} has been changed. Read the new version`,
    ),
    {
      version: issue.version,
      changedFields: [...fields],
      current: {
        ...(await loadIssue(tx.db, issue.id, tx.now)),
        description: issue.description,
        acceptance: issue.acceptance,
      },
    },
  );
}

type UpdateArgs = Omit<OperationArgs<"issue.update">, "issue" | "version">;

/** 修改属性并写事件。版本由调用方核对。 */
async function updateIssue(tx: Tx, issue: IssueRow, args: UpdateArgs) {
  requireActive(issue);
  // 放入周期说明已经决定要做。
  const planned = args.cycle != null && issue.phase === "backlog";
  const status = args.status
    ? await findStatus(tx.db, issue.project_id, args.status)
    : planned
      ? await firstStatus(tx.db, issue.project_id, "todo")
      : { id: issue.status_id, phase: issue.phase };
  const open = ["backlog", "todo"];
  if (
    status.phase !== issue.phase &&
    !(open.includes(issue.phase) && open.includes(status.phase))
  ) {
    throw new SignalError(
      "invalid_phase",
      tr(
        "该阶段变化须用领取、交付、验收、取消等操作完成",
        "Make this phase change by claiming, delivering, reviewing or canceling",
      ),
      {
        phase: issue.phase,
        requested: status.phase,
      },
    );
  }

  const written = [issue.description, issue.acceptance];
  const changes: Changes = {};
  if (args.addLabels || args.removeLabels) {
    Object.assign(
      changes,
      await changeLabels(tx, issue, args.addLabels ?? [], args.removeLabels ?? []),
    );
  }
  if (args.related) Object.assign(changes, await replaceRelated(tx, issue, args.related));
  if (args.dependencies) {
    Object.assign(changes, await replaceDependencies(tx, issue, args.dependencies));
  }
  const links = nextLinks(issue, args.addLinks ?? [], args.removeLinks ?? []);
  if (links) changes.links = [JSON.parse(issue.links), links];
  const applied = await patchIssue(
    tx,
    issue,
    {
      title: args.title,
      description: args.description,
      acceptance: args.acceptance,
      priority: args.priority,
      estimate: args.estimate,
      due_date: args.dueDate,
      links: links && JSON.stringify(links),
      status_id: status.id,
      phase: status.phase,
      dependency_mode: args.dependencies?.mode,
      parent_id:
        args.parent == null
          ? args.parent
          : await resolveParent(tx, issue.project_id, issue.id, args.parent),
      milestone_id:
        args.milestone == null
          ? args.milestone
          : (await findMilestone(tx.db, issue.project_id, args.milestone)).id,
      cycle_id:
        args.cycle == null
          ? args.cycle
          : await resolveCycle(
              tx,
              (await findProject(tx.db, issue.project_id)).team_id,
              args.cycle,
            ),
      ...(args.reviewMode === undefined ? {} : reviewModePatch(tx, issue, args.reviewMode)),
    },
    changes,
  );
  if (Object.keys(applied).length) {
    const seq = await tx.emit("issue.updated", target(issue), { changes: applied });
    if ("description" in applied || "acceptance" in applied) {
      await publish(tx, {
        source: { kind: "issue", id: issue.id, issue },
        before: written,
        after: [issue.description, issue.acceptance],
        seq,
      });
    }
  }
}

/** 增减后的链接，没有变化时为空。网址相同的只保留一条。 */
function nextLinks(issue: IssueRow, add: LinkItem[], remove: string[]): LinkItem[] | undefined {
  const before: LinkItem[] = JSON.parse(issue.links);
  const next = new Map(before.map((link) => [link.url, link]));
  for (const url of remove) next.delete(url);
  for (const link of add) next.set(link.url, link);
  const after = [...next.values()];
  return JSON.stringify(after) === JSON.stringify(before) ? undefined : after;
}

async function assignIssue(tx: Tx, issue: IssueRow, ref: string | null) {
  requirePhase(
    issue,
    UNFINISHED,
    tr("已结束的任务不能改经办人", "The assignee of a closed issue cannot be changed"),
  );
  const assignee = ref === null ? null : (await findActiveMember(tx.db, ref, tx.member)).id;
  const changes = await patchIssue(tx, issue, { assignee_id: assignee });
  if (Object.keys(changes).length) {
    const seq = await tx.emit("issue.assigned", target(issue), { changes });
    await notifyAssignee(tx, issue, seq);
    const claim = await activeClaim(tx.db, issue.id);
    if (claim) {
      await endClaim(tx, issue, claim, "reassigned", null, await moveTo(tx, issue, "todo"));
    }
  }
}

/** 结束领取，撤回未答复的提问和待验收的交付。 */
export async function cancelIssue(
  tx: Tx,
  issue: IssueRow,
  reason: string,
  patch: Partial<Row<"issue">> = {},
) {
  await withDownstream(tx, issue, async () => {
    const claim = await activeClaim(tx.db, issue.id);
    if (claim) await endClaim(tx, issue, claim, "canceled", reason);
    const questions = await tx.db
      .updateTable("question")
      .set({ state: "withdrawn" })
      .where("issue_id", "=", issue.id)
      .where("state", "=", "open")
      .returning(["id", "blocking"])
      .execute();
    for (const q of questions) {
      const payload = { questionId: q.id, blocking: q.blocking === 1 };
      await tx.emit("question.withdrawn", target(issue), payload);
    }
    const deliveries = await tx.db
      .updateTable("delivery")
      .set({ state: "withdrawn" })
      .where("issue_id", "=", issue.id)
      .where("state", "=", "pending")
      .returning("id")
      .execute();
    for (const d of deliveries) {
      await tx.emit("delivery.withdrawn", target(issue), { deliveryId: d.id, changes: {} });
    }
    const changes = await moveTo(tx, issue, "canceled", patch);
    await tx.emit("issue.updated", target(issue), { changes, reason });
  });
}

/** 恢复任务和当时一起删除的下级。删除前就已归档的仍为归档。 */
async function restoreDeleted(tx: Tx, root: IssueRow, deletedAt: string) {
  for (const id of await subtree(tx, root.id)) {
    const issue = id === root.id ? root : await findIssue(tx.db, id);
    if (issue.deleted_at !== deletedAt) continue;
    const parent = issue.parent_id ? await findIssue(tx.db, issue.parent_id) : null;
    await withDownstream(tx, issue, async () => {
      const changes = await patchIssue(
        tx,
        issue,
        {
          deleted_at: null,
          ...(issue.archived_at === deletedAt && { archived_at: null }),
          // 上级没有恢复时离开它，否则在列表里找不到归属。
          ...(parent?.deleted_at && { parent_id: null }),
        },
        { deleted: [true, false] },
      );
      await tx.emit("issue.updated", target(issue), { changes });
    });
  }
}

export const issueOps: Handlers<
  | "issue.create"
  | "issue.update"
  | "issue.update_many"
  | "issue.assign"
  | "issue.cancel"
  | "issue.archive"
  | "issue.restore"
  | "issue.delete"
  | "issue.reopen"
> = {
  async "issue.create"(tx, args) {
    const project = await findProject(tx.db, args.project);
    requireOpenProject(project);
    const status = args.status
      ? await findStatus(tx.db, project.id, args.status)
      : await firstStatus(tx.db, project.id, "todo");
    if (status.phase !== "backlog" && status.phase !== "todo") {
      throw new SignalError(
        "invalid_phase",
        tr("新任务只能位于待整理或待办", "A new issue can only be in the backlog or todo phase"),
        {
          phase: status.phase,
          allowed: ["backlog", "todo"],
        },
      );
    }
    if (args.reviewMode && isLooser(args.reviewMode, project.review_mode)) {
      tx.requireHuman(
        tr(
          "只有人能把验收方式设得比项目默认更宽松",
          "Only a human can set a looser review mode than the project default",
        ),
      );
    }
    const template = args.template ? await applyTemplate(tx, args.template, project.id) : null;
    const description = args.description ?? template?.description ?? "";
    const acceptance = args.acceptance ?? template?.acceptance ?? "";
    const id = newId("iss");
    const number = project.last_number + 1;
    await tx.db
      .updateTable("project")
      .set({ last_number: number })
      .where("id", "=", project.id)
      .execute();
    await tx.db
      .insertInto("issue")
      .values({
        id,
        project_id: project.id,
        number,
        title: args.title,
        description,
        acceptance,
        status_id: status.id,
        priority: args.priority ?? template?.priority ?? "none",
        estimate: args.estimate ?? null,
        due_date: args.dueDate,
        creator_id: tx.member.id,
        assignee_id: args.assignee
          ? (await findActiveMember(tx.db, args.assignee, tx.member)).id
          : (template?.assigneeId ?? null),
        parent_id: args.parent ? await resolveParent(tx, project.id, null, args.parent) : null,
        milestone_id: args.milestone
          ? (await findMilestone(tx.db, project.id, args.milestone)).id
          : null,
        cycle_id: args.cycle ? await resolveCycle(tx, project.team_id, args.cycle) : null,
        discovered_from_id: args.discoveredFrom
          ? (await findIssue(tx.db, args.discoveredFrom)).id
          : null,
        dependency_mode: args.dependencies?.mode ?? "all",
        review_mode: args.reviewMode ?? null,
        review_mode_by_human: args.reviewMode && tx.isHuman ? 1 : 0,
        accepted_delivery_id: null,
        archived_at: null,
        links: JSON.stringify([...new Map(args.links.map((link) => [link.url, link])).values()]),
        position: await lastPosition(tx),
        version: 1,
        created_at: tx.at,
        updated_at: tx.at,
      })
      .execute();
    await spendDraft(tx, args.draft);
    const issue = await findIssue(tx.db, id);
    if (template?.labels.length) await changeLabels(tx, issue, template.labels, []);
    if (args.labels.length) await changeLabels(tx, issue, args.labels, []);
    if (args.related.length) await replaceRelated(tx, issue, args.related);
    if (args.dependencies) await replaceDependencies(tx, issue, args.dependencies);
    const seq = await tx.emit("issue.created", target(issue), {
      identifier: issue.identifier,
      phase: issue.phase,
      title: issue.title,
    });
    await publish(tx, {
      source: { kind: "issue", id, issue },
      after: [description, acceptance],
      seq,
      assignment: issue.assignee_id ? { memberId: issue.assignee_id, title: issue.title } : null,
    });
    return issueOutcome(tx, issue);
  },

  async "issue.update"(tx, args) {
    const issue = await findIssue(tx.db, args.issue);
    requireActive(issue);
    if (issue.version !== args.version) throw await versionConflict(tx, issue, args.version);
    await updateIssue(tx, issue, args);
    return issueOutcome(tx, issue);
  },

  async "issue.update_many"(tx, { issues: refs, assignee, ...args }) {
    const ids = new Set<string>();
    for (const ref of refs) ids.add((await findIssue(tx.db, ref)).id);
    for (const id of ids) {
      const issue = await findIssue(tx.db, id);
      try {
        await updateIssue(tx, issue, args);
        if (assignee !== undefined) await assignIssue(tx, issue, assignee);
      } catch (error) {
        if (!(error instanceof SignalError)) throw error;
        throw new SignalError(
          error.code,
          `${issue.identifier}${tr("：", ": ")}${error.message}`,
          error.facts,
        );
      }
    }
    return { data: async () => ({ issues: await loadIssues(tx.db, [...ids], tx.now) }) };
  },

  async "issue.assign"(tx, args) {
    const issue = await findIssue(tx.db, args.issue);
    await assignIssue(tx, issue, args.assignee);
    return issueOutcome(tx, issue);
  },

  async "issue.cancel"(tx, args) {
    const issue = await findIssue(tx.db, args.issue);
    requirePhase(issue, UNFINISHED, tr("任务已结束", "The issue is closed"));
    await cancelIssue(tx, issue, args.reason);
    return issueOutcome(tx, issue);
  },

  async "issue.archive"(tx, args) {
    const issue = await findIssue(tx.db, args.issue);
    if (issue.archived_at) return issueOutcome(tx, issue);
    requirePhase(
      issue,
      ["backlog", "todo", "done", "canceled"],
      tr(
        "进行中或待审核的任务不能归档，请先释放、撤回或完成",
        "An issue in progress or in review cannot be archived. Release, withdraw or complete it first",
      ),
    );
    await setArchived(tx, issue, true);
    return issueOutcome(tx, issue);
  },

  async "issue.restore"(tx, args) {
    const issue = await findIssue(tx.db, args.issue);
    if (issue.deleted_at) await restoreDeleted(tx, issue, issue.deleted_at);
    else if (issue.archived_at) await setArchived(tx, issue, false);
    return issueOutcome(tx, issue);
  },

  async "issue.delete"(tx, args) {
    tx.requireHuman(
      tr(
        "只有人能删除任务，不再需要的请取消",
        "Only a human can delete issues. Cancel the ones no longer needed",
      ),
    );
    const roots: string[] = [];
    for (const ref of args.issues) roots.push((await findIssue(tx.db, ref)).id);
    const doomed: IssueRow[] = [];
    for (const root of new Set(roots))
      for (const id of await subtree(tx, root))
        if (!doomed.some((issue) => issue.id === id)) doomed.push(await findIssue(tx.db, id));
    const held = doomed.filter((issue) => issue.phase === "in_progress" && !issue.deleted_at);
    if (held.length)
      throw new SignalError(
        "invalid_phase",
        tr(
          `${held.map((issue) => issue.identifier).join("、")} 有人在做，请先收回`,
          `${held.map((issue) => issue.identifier).join(", ")} is in progress. Take it back first`,
        ),
        { phase: "in_progress" },
      );
    for (const issue of doomed) {
      if (issue.deleted_at) continue;
      await withDownstream(tx, issue, async () => {
        const changes = await patchIssue(
          tx,
          issue,
          { deleted_at: tx.at, archived_at: issue.archived_at ?? tx.at },
          { deleted: [false, true] },
        );
        await tx.emit("issue.updated", target(issue), { changes });
      });
    }
    const ids = doomed.map((issue) => issue.id);
    return { data: async () => ({ issues: await loadIssues(tx.db, ids, tx.now) }) };
  },

  async "issue.reopen"(tx, args) {
    const issue = await findIssue(tx.db, args.issue);
    requireActive(issue);
    if (!isEnded(issue.phase)) {
      throw new SignalError("invalid_phase", tr("任务尚未结束", "The issue is not closed yet"), {
        phase: issue.phase,
      });
    }
    requireOpenProject(await findProject(tx.db, issue.project_id));
    // 返工应由原交付者接手，与退回一致；否则经办人会停在验收人身上。
    const deliverer = issue.accepted_delivery_id
      ? await tx.db
          .selectFrom("delivery")
          .innerJoin("session", "session.id", "delivery.session_id")
          .select("session.member_id")
          .where("delivery.id", "=", issue.accepted_delivery_id)
          .executeTakeFirstOrThrow()
      : null;
    // 已结束的周期里只有已结束的任务。
    const cycle = issue.cycle_id ? await findCycle(tx.db, null, issue.cycle_id) : null;
    await withDownstream(tx, issue, async () => {
      const changes = await moveTo(tx, issue, "todo", {
        accepted_delivery_id: null,
        duplicate_of_id: null,
        ...(cycle?.closed_at && { cycle_id: null }),
        ...(deliverer ? { assignee_id: deliverer.member_id } : {}),
      });
      const payload = { changes, reason: args.reason };
      const seq = await tx.emit("issue.updated", target(issue), payload);
      await notifyAssignee(tx, issue, seq, args.reason);
    });
    return issueOutcome(tx, issue);
  },
};
