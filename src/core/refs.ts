import { type Phase, type ReviewMode, SignalError } from "../contract/index.ts";
import { repositoryKey } from "../contract/link-target.ts";
import { tr } from "../contract/locale.ts";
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
  new SignalError("not_found", tr(`${kind}不存在：${ref}`, `${kind} not found: ${ref}`), { ref });

/** 编号对应的 Issue ID。移到其他项目之前的编号同样有效。 */
async function idOf(db: Db, key: string, number: number): Promise<string | undefined> {
  const current = await db
    .selectFrom("issue")
    .innerJoin("project", "project.id", "issue.project_id")
    .select("issue.id")
    .where("project.key", "=", key)
    .where("issue.number", "=", number)
    .executeTakeFirst();
  if (current) return current.id;
  const former = await db
    .selectFrom("issue_alias")
    .innerJoin("project", "project.id", "issue_alias.project_id")
    .select("issue_alias.issue_id")
    .where("project.key", "=", key)
    .where("issue_alias.number", "=", number)
    .executeTakeFirst();
  return former?.issue_id;
}

export async function findIssue(db: Db, ref: string): Promise<IssueRow> {
  const numbered = /^([A-Za-z][A-Za-z0-9]*)-(\d+)$/.exec(ref);
  const id = numbered
    ? await idOf(db, String(numbered[1]).toUpperCase(), Number(numbered[2]))
    : ref;
  if (!id) throw missing(tr("Issue ", "Issue"), ref);
  const row = await db
    .selectFrom("issue")
    .innerJoin("status", "status.id", "issue.status_id")
    .innerJoin("project", "project.id", "issue.project_id")
    .selectAll("issue")
    .select(["status.phase", "project.key as project_key"])
    .select("project.review_mode as default_review_mode")
    .where("issue.id", "=", id)
    .executeTakeFirst();
  if (!row) throw missing(tr("Issue ", "Issue"), ref);
  return { ...row, identifier: `${row.project_key}-${row.number}` };
}

/** 短码和 ID 都不含这两个字符，含有的就是仓库地址。 */
export const isRepository = (ref: string) => /[/:]/.test(ref);

/**
 * 按绑定的仓库找项目。已归档的不算；还有未结束的项目时，已完成和已取消的也不算。
 * 仍有多个时拒绝并给出候选，由用户选。报错只写主机和路径，不带地址里可能有的凭据。
 */
async function findProjectByRepository(db: Db, address: string): Promise<Row<"project">> {
  const repository = repositoryKey(address);
  if (!repository) {
    throw new SignalError(
      "invalid_input",
      tr(
        "不是仓库地址。写完整的远端地址，如 https://github.com/acme/shop",
        "Not a repository URL. Give the full remote URL, e.g. https://github.com/acme/shop",
      ),
    );
  }
  const bound = (await db.selectFrom("project").selectAll().orderBy("key").execute()).filter((p) =>
    (JSON.parse(p.repositories) as string[]).some((url) => repositoryKey(url) === repository),
  );
  const listed = bound.filter((p) => !p.archived_at);
  const open = listed.filter((p) => p.state !== "completed" && p.state !== "canceled");
  const [project, ...others] = open.length ? open : listed;
  if (!project) {
    const archived = bound.map((p) => p.key).join(", ");
    throw new SignalError(
      "not_found",
      archived
        ? tr(
            `绑定 ${repository} 的项目已归档：${archived}`,
            `The projects linked to ${repository} are archived: ${archived}`,
          )
        : tr(
            `没有项目绑定 ${repository}。问用户用哪个项目，改用项目短码；要绑定就把地址加进 project.update 的 repositories`,
            `No project is linked to ${repository}. Ask the user which project to use and give its key. To link it, add the URL to repositories with project.update`,
          ),
      { ref: repository },
    );
  }
  if (others.length) {
    const candidates = [project, ...others].map(({ key, name }) => ({ key, name }));
    const names = candidates.map(({ key, name }) => tr(`${key}「${name}」`, `${key} (${name})`));
    throw new SignalError(
      "ambiguous_project",
      tr(
        `${repository} 绑定了多个项目：${names.join("、")}。请用户选一个，再用它的短码重试`,
        `${repository} is linked to several projects: ${names.join(", ")}. Ask the user to choose one, then retry with its key`,
      ),
      { candidates },
    );
  }
  return project;
}

export async function findProject(db: Db, ref: string): Promise<Row<"project">> {
  if (isRepository(ref)) return findProjectByRepository(db, ref);
  const row = await db
    .selectFrom("project")
    .selectAll()
    .where((eb) => eb.or([eb("id", "=", ref), eb("key", "=", ref.toUpperCase())]))
    .executeTakeFirst();
  if (!row) throw missing(tr("项目", "Project"), ref);
  return row;
}

export async function findMember(db: Db, ref: string, me: Row<"member">): Promise<Row<"member">> {
  if (ref === "me") return me;
  const row = await db
    .selectFrom("member")
    .selectAll()
    .where((eb) => eb.or([eb("id", "=", ref), eb("handle", "=", ref.replace(/^@/, ""))]))
    .executeTakeFirst();
  if (!row) throw missing(tr("成员", "Member"), ref);
  return row;
}

/** 可以指派、负责或加入团队的成员。 */
export async function findActiveMember(db: Db, ref: string, me: Row<"member">) {
  const member = await findMember(db, ref, me);
  if (member.disabled_at) {
    throw new SignalError(
      "invalid_input",
      tr(`@${member.handle} 已停用`, `@${member.handle} is disabled`),
      { refs: [member.id] },
    );
  }
  return member;
}

/** 系统代为填入的成员：已停用的按没有处理，不让任务停在他名下。 */
export async function activeMemberId(db: Db, id: string | null | undefined) {
  const member = id
    ? await db
        .selectFrom("member")
        .select("id")
        .where("id", "=", id)
        .where("disabled_at", "is", null)
        .executeTakeFirst()
    : null;
  return member?.id ?? null;
}

export async function findTeam(db: Db, ref: string): Promise<Row<"team">> {
  const row = await db
    .selectFrom("team")
    .selectAll()
    .where((eb) => eb.or([eb("id", "=", ref), eb("key", "=", ref.toUpperCase())]))
    .executeTakeFirst();
  if (!row) throw missing(tr("团队", "Team"), ref);
  return row;
}

export async function findMilestone(
  db: Db,
  projectId: string,
  ref: string,
): Promise<Row<"milestone">> {
  const row = await db
    .selectFrom("milestone")
    .selectAll()
    .where("project_id", "=", projectId)
    .where((eb) => eb.or([eb("id", "=", ref), eb("name", "=", ref)]))
    .executeTakeFirst();
  if (!row) throw missing(tr("里程碑", "Milestone"), ref);
  return row;
}

/** 团队最早的未结束周期。 */
export async function currentCycle(db: Db, teamId: string): Promise<Row<"cycle"> | undefined> {
  return db
    .selectFrom("cycle")
    .selectAll()
    .where("team_id", "=", teamId)
    .where("closed_at", "is", null)
    .orderBy("starts_on")
    .limit(1)
    .executeTakeFirst();
}

/** 编号和 current 只在给定团队内有意义，未给出团队时只认 ID。 */
export async function findCycle(db: Db, teamId: string | null, ref: string): Promise<Row<"cycle">> {
  if (!teamId && (ref === "current" || /^\d+$/.test(ref))) {
    throw new SignalError(
      "invalid_input",
      tr(
        "用编号或 current 指定周期时须说明团队",
        "Give the team when identifying a cycle by number or as current",
      ),
    );
  }
  const row =
    teamId && ref === "current"
      ? await currentCycle(db, teamId)
      : await db
          .selectFrom("cycle")
          .selectAll()
          .$if(teamId !== null, (q) => q.where("team_id", "=", teamId ?? ""))
          .where((eb) =>
            /^\d{1,9}$/.test(ref) ? eb("number", "=", Number(ref)) : eb("id", "=", ref),
          )
          .executeTakeFirst();
  if (!row) throw missing(tr("周期", "Cycle"), ref);
  return row;
}

export async function findStatus(db: Db, projectId: string, ref: string): Promise<Row<"status">> {
  const row = await db
    .selectFrom("status")
    .selectAll()
    .where("project_id", "=", projectId)
    .where((eb) => eb.or([eb("id", "=", ref), eb("name", "=", ref)]))
    .executeTakeFirst();
  if (!row) throw missing(tr("状态", "Status"), ref);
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
