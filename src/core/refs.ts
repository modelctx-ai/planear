import { type Phase, PlanearError, type ReviewMode } from "../contract/index.ts";
import type { Db } from "../db/open.ts";
import type { Row } from "./tx.ts";

/** Issue 行加上判断规则时总要用到的项目信息。 */
export interface IssueRow extends Row<"issue"> {
  phase: Phase;
  project_key: string;
  identifier: string;
  default_review_mode: ReviewMode;
}

const missing = (kind: string, ref: string) =>
  new PlanearError("not_found", `${kind}不存在：${ref}`, { ref });

export async function findIssue(db: Db, ref: string): Promise<IssueRow> {
  const numbered = /^([A-Za-z][A-Za-z0-9]*)-(\d+)$/.exec(ref);
  const row = await db
    .selectFrom("issue")
    .innerJoin("status", "status.id", "issue.status_id")
    .innerJoin("project", "project.id", "issue.project_id")
    .selectAll("issue")
    .select(["status.phase", "project.key as project_key"])
    .select("project.review_mode as default_review_mode")
    .where((eb) =>
      numbered
        ? eb.and([
            eb("project.key", "=", String(numbered[1]).toUpperCase()),
            eb("issue.number", "=", Number(numbered[2])),
          ])
        : eb("issue.id", "=", ref),
    )
    .executeTakeFirst();
  if (!row) throw missing("Issue ", ref);
  return { ...row, identifier: `${row.project_key}-${row.number}` };
}

export async function findProject(db: Db, ref: string): Promise<Row<"project">> {
  const row = await db
    .selectFrom("project")
    .selectAll()
    .where((eb) => eb.or([eb("id", "=", ref), eb("key", "=", ref.toUpperCase())]))
    .executeTakeFirst();
  if (!row) throw missing("项目", ref);
  return row;
}

export async function findMember(db: Db, ref: string, me: Row<"member">): Promise<Row<"member">> {
  if (ref === "me") return me;
  const row = await db
    .selectFrom("member")
    .selectAll()
    .where((eb) => eb.or([eb("id", "=", ref), eb("handle", "=", ref.replace(/^@/, ""))]))
    .executeTakeFirst();
  if (!row) throw missing("成员", ref);
  return row;
}

export async function findStatus(db: Db, projectId: string, ref: string): Promise<Row<"status">> {
  const row = await db
    .selectFrom("status")
    .selectAll()
    .where("project_id", "=", projectId)
    .where((eb) => eb.or([eb("id", "=", ref), eb("name", "=", ref)]))
    .executeTakeFirst();
  if (!row) throw missing("状态", ref);
  return row;
}

/** 某阶段的首个状态，领取、交付、验收等进入该阶段时使用。 */
export async function firstStatus(db: Db, projectId: string, phase: Phase): Promise<Row<"status">> {
  return db
    .selectFrom("status")
    .selectAll()
    .where("project_id", "=", projectId)
    .where("phase", "=", phase)
    .orderBy("position")
    .limit(1)
    .executeTakeFirstOrThrow();
}
