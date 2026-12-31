import { type Changes, SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import { effectiveReviewMode, isLooser, loadIssueRefs } from "../read.ts";
import { findCycle, findIssue, findProject, firstStatus, type IssueRow } from "../refs.ts";
import type { Row, Tx } from "../tx.ts";
import { cancelIssue } from "./issue.ts";
import {
  type Handlers,
  issueOutcome,
  patchIssue,
  requireActive,
  requirePhase,
  target,
  UNFINISHED,
} from "./shared.ts";

/** 新任务排在最后。 */
export async function lastPosition(tx: Tx): Promise<number> {
  const row = await tx.db
    .selectFrom("issue")
    .select((eb) => eb.fn.max("position").as("position"))
    .executeTakeFirst();
  return Number(row?.position ?? 0) + 1;
}

async function neighborOf(tx: Tx, anchor: IssueRow, side: "before" | "after", movingId: string) {
  const [operator, direction] =
    side === "before" ? (["<", "desc"] as const) : ([">", "asc"] as const);
  const row = await tx.db
    .selectFrom("issue")
    .select("position")
    .where("position", operator, anchor.position)
    .where("id", "<>", movingId)
    .orderBy("position", direction)
    .limit(1)
    .executeTakeFirst();
  return row?.position ?? anchor.position + (side === "before" ? -2 : 2);
}

/** 相邻两条之间已容不下新的浮点数时，全部重新编号。 */
async function spreadPositions(tx: Tx) {
  const rows = await tx.db.selectFrom("issue").select("id").orderBy("position").execute();
  for (const [index, { id }] of rows.entries()) {
    await tx.db
      .updateTable("issue")
      .set({ position: index + 1 })
      .where("id", "=", id)
      .execute();
  }
}

/** 任务和它的全部下级，上级在前。 */
async function subtree(tx: Tx, rootId: string): Promise<string[]> {
  const ids = [rootId];
  for (const id of ids) {
    const children = await tx.db
      .selectFrom("issue")
      .select("id")
      .where("parent_id", "=", id)
      .orderBy("number")
      .execute();
    ids.push(...children.map((child) => child.id));
  }
  return ids;
}

/** 移回曾经所在的项目时，恢复当时的编号。 */
async function numberIn(tx: Tx, project: Row<"project">, issueId: string): Promise<number> {
  const former = await tx.db
    .deleteFrom("issue_alias")
    .where("project_id", "=", project.id)
    .where("issue_id", "=", issueId)
    .returning("number")
    .executeTakeFirst();
  if (former) return former.number;
  project.last_number += 1;
  await tx.db
    .updateTable("project")
    .set({ last_number: project.last_number })
    .where("id", "=", project.id)
    .execute();
  return project.last_number;
}

/** 目标项目中同一阶段的状态，同名优先。 */
async function matchingStatus(tx: Tx, issue: IssueRow, projectId: string) {
  const { name } = await tx.db
    .selectFrom("status")
    .select("name")
    .where("id", "=", issue.status_id)
    .executeTakeFirstOrThrow();
  const same = await tx.db
    .selectFrom("status")
    .selectAll()
    .where("project_id", "=", projectId)
    .where("phase", "=", issue.phase)
    .where("name", "=", name)
    .executeTakeFirst();
  return same ?? (await firstStatus(tx.db, projectId, issue.phase));
}

async function moveOne(tx: Tx, id: string, project: Row<"project">, isRoot: boolean) {
  const issue = await findIssue(tx.db, id);
  const former = { project_id: issue.project_id, number: issue.number };
  const identifier = issue.identifier;
  const status = await matchingStatus(tx, issue, project.id);
  const cycle = issue.cycle_id ? await findCycle(tx.db, null, issue.cycle_id) : null;
  const reviewMode = effectiveReviewMode(issue);
  const loosened = isLooser(
    effectiveReviewMode({ ...issue, default_review_mode: project.review_mode }),
    reviewMode,
  );
  const number = await numberIn(tx, project, id);
  issue.project_key = project.key;
  issue.identifier = `${project.key}-${number}`;
  issue.default_review_mode = project.review_mode;
  const renamed: Changes = { identifier: [identifier, issue.identifier] };
  const changes = await patchIssue(
    tx,
    issue,
    {
      project_id: project.id,
      number,
      status_id: status.id,
      milestone_id: null,
      ...(isRoot && { parent_id: null }),
      ...(cycle && !cycle.closed_at && cycle.team_id !== project.team_id && { cycle_id: null }),
      // 目标项目的默认方式更宽松时，沿用原来的方式。
      ...(loosened && { review_mode: reviewMode }),
    },
    renamed,
  );
  await tx.db
    .insertInto("issue_alias")
    .values({ ...former, issue_id: id })
    .execute();
  await tx.emit("issue.updated", target(issue), { changes });
}

export const issueActionOps: Handlers<"issue.reorder" | "issue.move" | "issue.mark_duplicate"> = {
  async "issue.reorder"(tx, args) {
    const issue = await findIssue(tx.db, args.issue);
    const side = args.before === undefined ? "after" : "before";
    const anchorRef = args.before ?? args.after ?? "";
    let anchor = await findIssue(tx.db, anchorRef);
    if (anchor.id === issue.id)
      throw new SignalError(
        "invalid_input",
        tr("不能相对自己排序", "An issue cannot be ordered relative to itself"),
      );
    const between = async () => {
      const neighbor = await neighborOf(tx, anchor, side, issue.id);
      const position = (anchor.position + neighbor) / 2;
      return position === anchor.position || position === neighbor ? null : position;
    };
    let position = await between();
    if (position === null) {
      await spreadPositions(tx);
      anchor = await findIssue(tx.db, anchor.id);
      position = await between();
    }
    if (position === null) throw new Error("重新编号后仍没有空位");
    await tx.db.updateTable("issue").set({ position }).where("id", "=", issue.id).execute();
    await tx.emit("issue.reordered", target(issue), { anchorId: anchor.id, side });
    return issueOutcome(tx, issue);
  },

  async "issue.move"(tx, args) {
    const issue = await findIssue(tx.db, args.issue);
    requireActive(issue);
    const project = await findProject(tx.db, args.project);
    if (project.id !== issue.project_id) {
      for (const id of await subtree(tx, issue.id)) {
        await moveOne(tx, id, project, id === issue.id);
      }
    }
    return issueOutcome(tx, issue);
  },

  async "issue.mark_duplicate"(tx, args) {
    const issue = await findIssue(tx.db, args.issue);
    requirePhase(
      issue,
      [...UNFINISHED, "canceled"],
      tr("已完成的任务不能标为重复", "A done issue cannot be marked as a duplicate"),
    );
    const original = await findIssue(tx.db, args.duplicateOf);
    if (original.id === issue.id)
      throw new SignalError(
        "invalid_input",
        tr("不能与自己重复", "An issue cannot duplicate itself"),
      );
    if (original.duplicate_of_id) {
      const candidates = await loadIssueRefs(tx.db, [original.duplicate_of_id]);
      throw new SignalError(
        "invalid_input",
        tr(`${original.identifier} 本身是重复的`, `${original.identifier} is itself a duplicate`),
        {
          refs: [original.identifier],
          candidates: candidates.map((ref) => ref.identifier),
        },
      );
    }
    // 原来指向本任务的改指保留的那条，不形成一串。
    const followers = await tx.db
      .selectFrom("issue")
      .select("id")
      .where("duplicate_of_id", "=", issue.id)
      .execute();
    for (const { id } of followers) await pointTo(tx, await findIssue(tx.db, id), original.id);
    if (issue.phase === "canceled") await pointTo(tx, issue, original.id);
    else {
      const patch = { duplicate_of_id: original.id };
      await cancelIssue(
        tx,
        issue,
        tr(`与 ${original.identifier} 重复`, `Duplicate of ${original.identifier}`),
        patch,
      );
    }
    return issueOutcome(tx, issue);
  },
};

async function pointTo(tx: Tx, issue: IssueRow, originalId: string) {
  const changes = await patchIssue(tx, issue, { duplicate_of_id: originalId });
  if (Object.keys(changes).length) await tx.emit("issue.updated", target(issue), { changes });
}
