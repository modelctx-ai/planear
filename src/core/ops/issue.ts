import type { Changes, OperationArgs, ReviewMode } from "../../contract/index.ts";
import { PlanearError } from "../../contract/index.ts";
import { publish } from "../exchange/publish.ts";
import {
  activeClaim,
  effectiveReviewMode,
  isLooser,
  loadConditions,
  loadIssue,
  loadIssueRefs,
  loadLabels,
} from "../read.ts";
import {
  findIssue,
  findMember,
  findProject,
  findStatus,
  firstStatus,
  type IssueRow,
} from "../refs.ts";
import { newId, type Tx } from "../tx.ts";
import {
  endClaim,
  type Handlers,
  isEnded,
  issueOutcome,
  moveTo,
  patchIssue,
  requireActive,
  requirePhase,
  spendDraft,
  target,
  UNFINISHED,
  withDownstream,
} from "./shared.ts";

type DependencyArgs = NonNullable<OperationArgs<"issue.create">["dependencies"]>;

/** 从 start 沿 next 走到 goal 的路径，走不到则为空。 */
async function findPath(
  start: string,
  goal: string,
  next: (id: string) => Promise<string[]>,
): Promise<string[] | null> {
  const previous = new Map<string, string | null>([[start, null]]);
  const queue = [start];
  for (const id of queue) {
    if (id === goal) {
      const path: string[] = [];
      for (let at: string | null = id; at; at = previous.get(at) ?? null) path.unshift(at);
      return path;
    }
    for (const following of await next(id)) {
      if (previous.has(following)) continue;
      previous.set(following, id);
      queue.push(following);
    }
  }
  return null;
}

async function rejectCycle(tx: Tx, message: string, path: string[]): Promise<never> {
  const refs = new Map((await loadIssueRefs(tx.db, path)).map((r) => [r.id, r.identifier]));
  const identifiers = path.map((id) => refs.get(id) ?? id);
  throw new PlanearError("dependency_cycle", `${message}：${identifiers.join(" → ")}`, {
    path: identifiers,
  });
}

async function resolveParent(tx: Tx, projectId: string, issueId: string | null, ref: string) {
  const parent = await findIssue(tx.db, ref);
  if (parent.project_id !== projectId) {
    throw new PlanearError("invalid_input", "父任务必须在同一项目", { refs: [parent.identifier] });
  }
  if (issueId) {
    const path = await findPath(parent.id, issueId, async (id) => {
      const row = await tx.db
        .selectFrom("issue")
        .select("parent_id")
        .where("id", "=", id)
        .executeTakeFirst();
      return row?.parent_id ? [row.parent_id] : [];
    });
    if (path) await rejectCycle(tx, "父子关系形成环路", [issueId, ...path]);
  }
  return parent.id;
}

const dependencySummary = async (tx: Tx, issue: IssueRow, mode: string) => ({
  mode,
  conditions: (await loadConditions(tx.db, issue.id)).map((c) => ({
    upstream: c.upstream.id,
    field: c.field,
    equals: c.equals,
  })),
});

async function replaceDependencies(
  tx: Tx,
  issue: IssueRow,
  input: DependencyArgs,
): Promise<Changes> {
  const before = await dependencySummary(tx, issue, issue.dependency_mode);
  const rows = [];
  const seen = new Set<string>();
  for (const [position, condition] of input.conditions.entries()) {
    const upstream = await findIssue(tx.db, condition.upstream);
    const field = condition.field ?? "";
    const key = JSON.stringify([upstream.id, field]);
    if (seen.has(key)) {
      throw new PlanearError("invalid_input", `依赖条件重复：${upstream.identifier} ${field}`);
    }
    seen.add(key);
    const path = await findPath(upstream.id, issue.id, async (id) =>
      (
        await tx.db
          .selectFrom("dependency")
          .select("upstream_id")
          // 本次会整体替换自己的条件，旧条件不参与判断。
          .where("issue_id", "=", id)
          .where("issue_id", "<>", issue.id)
          .execute()
      ).map((d) => d.upstream_id),
    );
    if (path) await rejectCycle(tx, "依赖形成环路", [issue.id, ...path]);
    rows.push({
      issue_id: issue.id,
      upstream_id: upstream.id,
      field,
      expected: condition.equals === undefined ? null : JSON.stringify(condition.equals),
      position,
    });
  }
  await tx.db.deleteFrom("dependency").where("issue_id", "=", issue.id).execute();
  if (rows.length) await tx.db.insertInto("dependency").values(rows).execute();
  const after = await dependencySummary(tx, issue, input.mode);
  return JSON.stringify(before) === JSON.stringify(after) ? {} : { dependencies: [before, after] };
}

async function replaceRelated(tx: Tx, issue: IssueRow, refs: string[]): Promise<Changes> {
  const wanted = new Set<string>();
  for (const ref of refs) {
    const other = await findIssue(tx.db, ref);
    if (other.id === issue.id) throw new PlanearError("invalid_input", "不能关联自己");
    wanted.add(other.id);
  }
  const rows = await tx.db
    .selectFrom("issue_relation")
    .selectAll()
    .where((eb) => eb.or([eb("issue_id", "=", issue.id), eb("related_id", "=", issue.id)]))
    .execute();
  const before = rows.map((r) => (r.issue_id === issue.id ? r.related_id : r.issue_id)).toSorted();
  const after = [...wanted].toSorted();
  if (JSON.stringify(before) === JSON.stringify(after)) return {};
  await tx.db
    .deleteFrom("issue_relation")
    .where((eb) => eb.or([eb("issue_id", "=", issue.id), eb("related_id", "=", issue.id)]))
    .execute();
  if (after.length) {
    await tx.db
      .insertInto("issue_relation")
      .values(
        after.map((id) =>
          id < issue.id
            ? { issue_id: id, related_id: issue.id }
            : { issue_id: issue.id, related_id: id },
        ),
      )
      .execute();
  }
  return { related: [before, after] };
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
  const adding = await loadLabels(tx.db, [...new Set(add)]);
  for (const id of [...add, ...remove]) {
    const known = add.includes(id) ? adding : await loadLabels(tx.db, [id]);
    if (!known.some((l) => l.id === id)) {
      throw new PlanearError("not_found", "标签不存在", { ref: id });
    }
  }
  const conflict = add.find((id) => remove.includes(id));
  if (conflict)
    throw new PlanearError("invalid_input", "同一标签不能既添加又移除", { refs: [conflict] });
  const kept = await loadLabels(
    tx.db,
    before.filter((id) => !remove.includes(id)),
  );
  const next = new Map(kept.map((l) => [l.id, l]));
  const chosen = new Map<string, string>();
  for (const label of adding) {
    if (label.disabled && !before.includes(label.id)) {
      throw new PlanearError("invalid_input", `标签「${label.name}」已停用`, { refs: [label.id] });
    }
    if (label.group?.exclusive) {
      const other = chosen.get(label.group.id);
      if (other) {
        throw new PlanearError("invalid_input", `「${label.group.name}」只能选一个标签`, {
          refs: [other, label.id],
        });
      }
      chosen.set(label.group.id, label.id);
      for (const l of next.values()) if (l.group?.id === label.group.id) next.delete(l.id);
    }
    next.set(label.id, label);
  }
  const after = [...next.keys()].toSorted();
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
    tx.requireHuman("只有人能把验收方式改得更宽松");
  }
  // 与现值相同时不改写是谁设置的，避免 Agent 的无效修改抹掉人的决定。
  return mode === issue.review_mode ? {} : next;
}

async function versionConflict(tx: Tx, issue: IssueRow, version: number): Promise<PlanearError> {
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
  return new PlanearError("version_conflict", `${issue.identifier} 已被修改，请读取新版本`, {
    version: issue.version,
    changedFields: [...fields],
    current: {
      ...(await loadIssue(tx.db, issue.id, tx.now)),
      description: issue.description,
      acceptance: issue.acceptance,
    },
  });
}

export const issueOps: Handlers<
  | "issue.create"
  | "issue.update"
  | "issue.assign"
  | "issue.cancel"
  | "issue.archive"
  | "issue.restore"
  | "issue.reopen"
> = {
  async "issue.create"(tx, args) {
    const project = await findProject(tx.db, args.project);
    const status = args.status
      ? await findStatus(tx.db, project.id, args.status)
      : await firstStatus(tx.db, project.id, "todo");
    if (status.phase !== "backlog" && status.phase !== "todo") {
      throw new PlanearError("invalid_phase", "新任务只能位于待整理或待办", {
        phase: status.phase,
        allowed: ["backlog", "todo"],
      });
    }
    if (args.reviewMode && isLooser(args.reviewMode, project.review_mode)) {
      tx.requireHuman("只有人能把验收方式设得比项目默认更宽松");
    }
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
        description: args.description,
        acceptance: args.acceptance,
        status_id: status.id,
        priority: args.priority,
        due_date: args.dueDate,
        creator_id: tx.member.id,
        assignee_id: args.assignee ? (await findMember(tx.db, args.assignee, tx.member)).id : null,
        parent_id: args.parent ? await resolveParent(tx, project.id, null, args.parent) : null,
        discovered_from_id: args.discoveredFrom
          ? (await findIssue(tx.db, args.discoveredFrom)).id
          : null,
        dependency_mode: args.dependencies?.mode ?? "all",
        review_mode: args.reviewMode ?? null,
        review_mode_by_human: args.reviewMode && tx.isHuman ? 1 : 0,
        accepted_delivery_id: null,
        archived_at: null,
        version: 1,
        created_at: tx.at,
        updated_at: tx.at,
      })
      .execute();
    await spendDraft(tx, args.draft);
    const issue = await findIssue(tx.db, id);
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
      after: [args.description, args.acceptance],
      seq,
    });
    return issueOutcome(tx, issue);
  },

  async "issue.update"(tx, args) {
    const issue = await findIssue(tx.db, args.issue);
    requireActive(issue);
    if (issue.version !== args.version) throw await versionConflict(tx, issue, args.version);

    const status = args.status
      ? await findStatus(tx.db, issue.project_id, args.status)
      : { id: issue.status_id, phase: issue.phase };
    const open = ["backlog", "todo"];
    if (
      status.phase !== issue.phase &&
      !(open.includes(issue.phase) && open.includes(status.phase))
    ) {
      throw new PlanearError("invalid_phase", "该阶段变化须用领取、交付、验收、取消等操作完成", {
        phase: issue.phase,
        requested: status.phase,
      });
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
    const applied = await patchIssue(
      tx,
      issue,
      {
        title: args.title,
        description: args.description,
        acceptance: args.acceptance,
        priority: args.priority,
        due_date: args.dueDate,
        status_id: status.id,
        phase: status.phase,
        dependency_mode: args.dependencies?.mode,
        parent_id:
          args.parent == null
            ? args.parent
            : await resolveParent(tx, issue.project_id, issue.id, args.parent),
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
    return issueOutcome(tx, issue);
  },

  async "issue.assign"(tx, args) {
    const issue = await findIssue(tx.db, args.issue);
    requirePhase(issue, UNFINISHED, "已结束的任务不能改经办人");
    const assignee =
      args.assignee === null ? null : (await findMember(tx.db, args.assignee, tx.member)).id;
    const changes = await patchIssue(tx, issue, { assignee_id: assignee });
    if (Object.keys(changes).length) {
      await tx.emit("issue.assigned", target(issue), { changes });
      const claim = await activeClaim(tx.db, issue.id);
      if (claim) {
        await endClaim(tx, issue, claim, "reassigned", null, await moveTo(tx, issue, "todo"));
      }
    }
    return issueOutcome(tx, issue);
  },

  async "issue.cancel"(tx, args) {
    const issue = await findIssue(tx.db, args.issue);
    requirePhase(issue, UNFINISHED, "任务已结束");
    await withDownstream(tx, issue, async () => {
      const claim = await activeClaim(tx.db, issue.id);
      if (claim) await endClaim(tx, issue, claim, "canceled", args.reason);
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
      const changes = await moveTo(tx, issue, "canceled");
      await tx.emit("issue.updated", target(issue), { changes, reason: args.reason });
    });
    return issueOutcome(tx, issue);
  },

  async "issue.archive"(tx, args) {
    const issue = await findIssue(tx.db, args.issue);
    if (issue.archived_at) return issueOutcome(tx, issue);
    requirePhase(
      issue,
      ["backlog", "todo", "done", "canceled"],
      "进行中或待审核的任务不能归档，请先释放、撤回或完成",
    );
    const changes = await patchIssue(
      tx,
      issue,
      { archived_at: tx.at },
      { archived: [false, true] },
    );
    await tx.emit("issue.updated", target(issue), { changes });
    return issueOutcome(tx, issue);
  },

  async "issue.restore"(tx, args) {
    const issue = await findIssue(tx.db, args.issue);
    if (!issue.archived_at) return issueOutcome(tx, issue);
    const changes = await patchIssue(tx, issue, { archived_at: null }, { archived: [true, false] });
    await tx.emit("issue.updated", target(issue), { changes });
    return issueOutcome(tx, issue);
  },

  async "issue.reopen"(tx, args) {
    const issue = await findIssue(tx.db, args.issue);
    requireActive(issue);
    if (!isEnded(issue.phase)) {
      throw new PlanearError("invalid_phase", "任务尚未结束", { phase: issue.phase });
    }
    // 返工应由原交付者接手，与退回一致；否则经办人会停在验收人身上。
    const deliverer = issue.accepted_delivery_id
      ? await tx.db
          .selectFrom("delivery")
          .innerJoin("session", "session.id", "delivery.session_id")
          .select("session.member_id")
          .where("delivery.id", "=", issue.accepted_delivery_id)
          .executeTakeFirstOrThrow()
      : null;
    await withDownstream(tx, issue, async () => {
      const changes = await moveTo(tx, issue, "todo", {
        accepted_delivery_id: null,
        ...(deliverer ? { assignee_id: deliverer.member_id } : {}),
      });
      await tx.emit("issue.updated", target(issue), { changes, reason: args.reason });
    });
    return issueOutcome(tx, issue);
  },
};
