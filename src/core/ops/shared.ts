import type { Updateable } from "kysely";
import type {
  Changes,
  ClaimEndReason,
  EventPayloads,
  OperationArgs,
  OperationName,
  OperationOutput,
  Phase,
  SettingsObject,
  View,
} from "../../contract/index.ts";
import { SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import type { Database } from "../../db/schema.ts";
import { readIssueInbox } from "../exchange/inbox.ts";
import {
  activeClaim,
  loadClaim,
  loadIssue,
  loadIssueDetail,
  loadLabels,
  loadProjectBrief,
} from "../read.ts";
import { findIssue, firstStatus, type IssueRow } from "../refs.ts";
import { newId, type Row, type Tx } from "../tx.ts";

/** data 在事件全部写完后才读取，因此总是反映提交时的事实。 */
export interface Outcome<T> {
  issueId?: string;
  data: () => Promise<T>;
  /** 写入幂等记录的内容，用来去掉只能返回一次的令牌。默认同 data。 */
  stored?: (data: T) => T;
}

export type Handlers<N extends OperationName> = {
  [K in N]: (tx: Tx, args: OperationArgs<K>) => Promise<Outcome<OperationOutput<K>>>;
};

export const isEnded = (phase: Phase) => phase === "done" || phase === "canceled";

export const issueOutcome = (tx: Tx, issue: IssueRow) => ({
  issueId: issue.id,
  data: async () => ({ issue: await loadIssue(tx.db, issue.id, tx.now) }),
});

export const claimOutcome = (tx: Tx, issue: IssueRow, claimId: string) => ({
  issueId: issue.id,
  data: async () => ({
    claim: await loadClaim(tx.db, claimId),
    issue: await loadIssueDetail(tx.db, issue.id, tx.now),
    project: await loadProjectBrief(tx.db, issue.project_id),
  }),
});

export const target = (issue: IssueRow) => ({ projectId: issue.project_id, issue });

export function requireActive(issue: IssueRow) {
  if (issue.archived_at) {
    throw new SignalError(
      "invalid_phase",
      tr(
        `${issue.identifier} 已归档，请先恢复`,
        `${issue.identifier} is archived. Restore it first`,
      ),
      {
        phase: issue.phase,
        archived: true,
      },
    );
  }
}

export function requirePhase(issue: IssueRow, allowed: Phase[], message: string) {
  requireActive(issue);
  if (!allowed.includes(issue.phase)) {
    throw new SignalError("invalid_phase", message, { phase: issue.phase, allowed });
  }
}

export const UNFINISHED: Phase[] = ["backlog", "todo", "in_progress", "in_review"];

/** 对外的字段名。accepted_delivery_id 等内部字段不进入历史。 */
const FIELD_NAMES: Partial<Record<keyof Row<"issue">, string>> = {
  project_id: "project",
  title: "title",
  description: "description",
  acceptance: "acceptance",
  status_id: "status",
  priority: "priority",
  due_date: "dueDate",
  assignee_id: "assignee",
  parent_id: "parent",
  milestone_id: "milestone",
  cycle_id: "cycle",
  review_mode: "reviewMode",
  duplicate_of_id: "duplicateOf",
};

/** 更新 Issue 行、递增版本，返回字段的前后值。没有差异时不写入。 */
export async function patchIssue(
  tx: Tx,
  issue: IssueRow,
  patch: Partial<Row<"issue">> & { phase?: Phase },
  extra: Changes = {},
): Promise<Changes> {
  const { phase, ...columns } = patch;
  const changes: Changes = {};
  const set: Updateable<Database["issue"]> = {};
  for (const [name, value] of Object.entries(columns)) {
    const column = name as keyof Row<"issue">;
    if (value === undefined || issue[column] === value) continue;
    Object.assign(set, { [column]: value });
    const field = FIELD_NAMES[column];
    if (field) changes[field] = [issue[column], value];
  }
  if (phase && phase !== issue.phase) {
    changes.phase = [issue.phase, phase];
    set.ended_at = isEnded(phase) ? tx.at : null;
  }
  Object.assign(changes, extra);
  if (!Object.keys(set).length && !Object.keys(changes).length) return {};
  Object.assign(issue, set, phase ? { phase } : {}, {
    version: issue.version + 1,
    updated_at: tx.at,
  });
  await tx.db
    .updateTable("issue")
    .set({ ...set, version: issue.version, updated_at: tx.at })
    .where("id", "=", issue.id)
    .execute();
  return changes;
}

export async function moveTo(
  tx: Tx,
  issue: IssueRow,
  phase: Phase,
  patch: Partial<Row<"issue">> = {},
): Promise<Changes> {
  const status = await firstStatus(tx.db, issue.project_id, phase);
  return patchIssue(tx, issue, { ...patch, status_id: status.id, phase });
}

/** 不改变 Issue 字段的活动，例如评论和进展，只刷新最近活动时间。 */
export async function touch(tx: Tx, issue: IssueRow) {
  await tx.db.updateTable("issue").set({ updated_at: tx.at }).where("id", "=", issue.id).execute();
}

async function holderOf(tx: Tx, issueId: string) {
  const claim = await activeClaim(tx.db, issueId);
  if (!claim) return null;
  const { id, session, startedAt } = await loadClaim(tx.db, claim.id);
  return { claimId: id, session, startedAt, mine: session.id === tx.session.id };
}

async function claimLost(tx: Tx, claim: Row<"claim">, message: string): Promise<SignalError> {
  return new SignalError("claim_lost", message, {
    claimId: claim.id,
    reason: claim.end_reason,
    note: claim.end_note,
    endedAt: claim.ended_at,
    holder: await holderOf(tx, claim.issue_id),
  });
}

/** 找到仍然有效的领取，不要求由本会话持有。 */
export async function findActiveClaim(tx: Tx, claimId: string): Promise<Row<"claim">> {
  const claim = await tx.db
    .selectFrom("claim")
    .selectAll()
    .where("id", "=", claimId)
    .executeTakeFirst();
  if (!claim)
    throw new SignalError("not_found", tr("领取不存在", "Claim not found"), { ref: claimId });
  if (claim.ended_at) throw await claimLost(tx, claim, tr("该领取已结束", "This claim has ended"));
  return claim;
}

/** 旧会话不能覆盖新会话：只有持有会话能用自己的有效领取写入。 */
export async function requireHeldClaim(tx: Tx, claimId: string): Promise<Row<"claim">> {
  const claim = await findActiveClaim(tx, claimId);
  if (claim.session_id !== tx.session.id)
    throw await claimLost(
      tx,
      claim,
      tr("该领取由其他会话持有", "This claim is held by another session"),
    );
  return claim;
}

export async function startClaim(tx: Tx, issue: IssueRow, blockedReason: string | null) {
  const id = newId("clm");
  const changes = await moveTo(tx, issue, "in_progress", { assignee_id: tx.member.id });
  await tx.db
    .insertInto("claim")
    .values({
      id,
      issue_id: issue.id,
      session_id: tx.session.id,
      blocked_reason: blockedReason,
      // 领取响应已包含此刻的全部上下文。
      read_up_to: tx.seq + 1,
      started_at: tx.at,
      ended_at: null,
      end_reason: null,
      end_note: null,
    })
    .execute();
  await tx.emit("claim.created", target(issue), { claimId: id, blockedReason, changes });
  await readIssueInbox(tx, issue.id);
  return id;
}

export async function endClaim(
  tx: Tx,
  issue: IssueRow,
  claim: Row<"claim">,
  reason: ClaimEndReason,
  note: string | null,
  changes: Changes = {},
) {
  await tx.db
    .updateTable("claim")
    .set({ ended_at: tx.at, end_reason: reason, end_note: note })
    .where("id", "=", claim.id)
    .execute();
  const holder = await loadClaim(tx.db, claim.id);
  await tx.emit("claim.ended", target(issue), {
    claimId: claim.id,
    memberId: holder.session.member.id,
    reason,
    note,
    changes,
  });
}

export async function alreadyClaimed(tx: Tx, issue: IssueRow): Promise<SignalError | null> {
  const holder = await holderOf(tx, issue.id);
  if (!holder) return null;
  const by = `@${holder.session.member.handle}/${holder.session.name ?? holder.session.key}`;
  return new SignalError(
    "already_claimed",
    tr(`${issue.identifier} 已由 ${by} 领取`, `${issue.identifier} is already claimed by ${by}`),
    { holder },
  );
}

export async function openBlockingQuestions(tx: Tx, issueId: string) {
  return tx.db
    .selectFrom("question")
    .select(["id", "body"])
    .where("issue_id", "=", issueId)
    .where("state", "=", "open")
    .where("blocking", "=", 1)
    .execute();
}

async function downstreamFacts(tx: Tx, upstreamId: string) {
  const rows = await tx.db
    .selectFrom("dependency")
    .innerJoin("issue_fact", "issue_fact.issue_id", "dependency.issue_id")
    .innerJoin("issue", "issue.id", "dependency.issue_id")
    .select(["issue.id", "issue.project_id", "issue.version", "issue_fact.dependencies_satisfied"])
    .distinct()
    .where("dependency.upstream_id", "=", upstreamId)
    .orderBy("issue.id")
    .execute();
  const facts = [];
  for (const row of rows) {
    const unmet = await tx.db
      .selectFrom("dependency_fact")
      .select(["upstream_id", "field", "reason"])
      .where("issue_id", "=", row.id)
      .where("reason", "is not", null)
      .orderBy("position")
      .execute();
    facts.push({
      issue: { id: row.id, version: row.version },
      projectId: row.project_id,
      fact: {
        satisfied: row.dependencies_satisfied === 1,
        unmet: unmet.flatMap((u) =>
          u.reason ? [{ upstreamId: u.upstream_id, field: u.field || null, reason: u.reason }] : [],
        ),
      },
    });
  }
  return facts;
}

/** 包住会改变上游事实的步骤；下游的依赖说明有变时，在操作事件之后追加依赖事件。 */
export async function withDownstream(tx: Tx, issue: IssueRow, change: () => Promise<void>) {
  const before = await downstreamFacts(tx, issue.id);
  await change();
  if (!before.length) return;
  const causeId = tx.lastEventId;
  tx.defer(async () => {
    const after = await downstreamFacts(tx, issue.id);
    for (const [index, current] of after.entries()) {
      const previous = before[index];
      if (!previous || JSON.stringify(previous.fact) === JSON.stringify(current.fact)) continue;
      await tx.emit(
        "issue.dependencies_changed",
        current,
        { before: previous.fact, after: current.fact },
        causeId,
      );
      await touch(tx, current.issue as IssueRow);
    }
  });
}

/** 增减后应有的标签 ID，已排序。单选组内新标签替换旧标签。 */
export async function nextLabels(
  tx: Tx,
  before: string[],
  add: string[],
  remove: string[],
): Promise<string[]> {
  const adding = await loadLabels(tx.db, [...new Set(add)]);
  for (const id of [...add, ...remove]) {
    const known = add.includes(id) ? adding : await loadLabels(tx.db, [id]);
    if (!known.some((l) => l.id === id)) {
      throw new SignalError("not_found", tr("标签不存在", "Label not found"), { ref: id });
    }
  }
  const conflict = add.find((id) => remove.includes(id));
  if (conflict)
    throw new SignalError(
      "invalid_input",
      tr("同一标签不能既添加又移除", "A label cannot be both added and removed"),
      { refs: [conflict] },
    );
  const kept = await loadLabels(
    tx.db,
    before.filter((id) => !remove.includes(id)),
  );
  const next = new Map(kept.map((l) => [l.id, l]));
  const chosen = new Map<string, string>();
  for (const label of adding) {
    if (label.disabled && !before.includes(label.id)) {
      throw new SignalError(
        "invalid_input",
        tr(`标签「${label.name}」已停用`, `Label “${label.name}” is disabled`),
        { refs: [label.id] },
      );
    }
    if (label.group?.exclusive) {
      const other = chosen.get(label.group.id);
      if (other) {
        throw new SignalError(
          "invalid_input",
          tr(
            `「${label.group.name}」只能选一个标签`,
            `Only one label from “${label.group.name}” can be applied`,
          ),
          {
            refs: [other, label.id],
          },
        );
      }
      chosen.set(label.group.id, label.id);
      for (const l of next.values()) if (l.group?.id === label.group.id) next.delete(l.id);
    }
    next.set(label.id, label);
  }
  return [...next.keys()].toSorted();
}

/** 逐条改写同一字段，每条写一个事件。用于周期结束、里程碑删除等。 */
export async function patchEach(
  tx: Tx,
  issueIds: string[],
  patch: Pick<Partial<Row<"issue">>, "cycle_id" | "milestone_id">,
) {
  for (const id of issueIds) {
    const issue = await findIssue(tx.db, id);
    const changes = await patchIssue(tx, issue, patch);
    if (Object.keys(changes).length) await tx.emit("issue.updated", target(issue), { changes });
  }
}

/** 记录一次配置改动。编辑没有改变任何字段时不记。 */
export async function emitSettings(
  tx: Tx,
  object: SettingsObject,
  { id, name }: { id: string; name: string },
  action: EventPayloads["settings.updated"]["action"],
  changes: Changes = {},
  projectId: string | null = null,
) {
  if (action === "edited" && !Object.keys(changes).length) return;
  await tx.emit("settings.updated", { projectId }, { object, id, name, action, changes });
}

/** 两份字段的差异。 */
export function diff<T extends object>(before: T, after: NoInfer<T>): Changes {
  const changes: Changes = {};
  for (const field of Object.keys(before) as (keyof T & string)[]) {
    if (JSON.stringify(before[field]) !== JSON.stringify(after[field])) {
      changes[field] = [before[field], after[field]];
    }
  }
  return changes;
}

type ViewFields = { name: string; visibility: View["visibility"]; [field: string]: unknown };
/** 视图的改动。他人看不到的内容不能从记录中泄露，因此只记共享视图，改变可见性时只记这一项。 */
export async function emitView(
  tx: Tx,
  object: "view" | "project_view",
  id: string,
  before: ViewFields | null,
  after: ViewFields | null,
) {
  const shared = [before, after].map((view) => view?.visibility === "shared");
  if (!shared.includes(true)) return;
  const name = (shared[1] ? after : before)?.name ?? "";
  if (!before || !after) {
    return emitSettings(tx, object, { id, name }, after ? "created" : "deleted");
  }
  const changes = diff(before, after);
  const visible = shared[0] && shared[1] ? changes : { visibility: changes.visibility ?? [] };
  await emitSettings(tx, object, { id, name }, "edited", visible as Changes);
}

/** 编辑前保留原文，供 text.revisions 读取。 */
export async function keepRevision(tx: Tx, targetId: string, title: string | null, body: string) {
  const last = await tx.db
    .selectFrom("text_revision")
    .select((eb) => eb.fn.max("number").as("number"))
    .where("target_id", "=", targetId)
    .executeTakeFirst();
  await tx.db
    .insertInto("text_revision")
    .values({
      target_id: targetId,
      number: Number(last?.number ?? 0) + 1,
      title,
      body,
      replaced_at: tx.at,
    })
    .execute();
}

export async function requireAuthor(tx: Tx, sessionId: string) {
  const author = await tx.db
    .selectFrom("session")
    .select("member_id")
    .where("id", "=", sessionId)
    .executeTakeFirstOrThrow();
  if (author.member_id !== tx.member.id) {
    throw new SignalError(
      "not_allowed",
      tr("只有作者能编辑或删除", "Only the author can edit or delete this"),
      { ownerId: author.member_id },
    );
  }
}

/** 删除一处正文时，一并删去它的旧文、表情、引用和送达他人的消息。 */
export async function eraseText(tx: Tx, id: string) {
  await tx.db.deleteFrom("text_revision").where("target_id", "=", id).execute();
  await tx.db.deleteFrom("reaction").where("target_id", "=", id).execute();
  await tx.db.deleteFrom("issue_reference").where("source_id", "=", id).execute();
  await tx.db.deleteFrom("inbox_item").where("source_id", "=", id).execute();
}

/** 内容发出后删除它的草稿。草稿可能已在别处删掉，不算错误。 */
export async function spendDraft(tx: Tx, id: string | undefined) {
  if (!id) return;
  await tx.db
    .deleteFrom("draft")
    .where("id", "=", id)
    .where("member_id", "=", tx.member.id)
    .execute();
}
