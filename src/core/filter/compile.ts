import { type Expression, type RawBuilder, type SqlBool, sql } from "kysely";
import { addDays, type Filter, type FilterCondition, relativeDays } from "../../contract/index.ts";
import type { Db } from "../../db/open.ts";
import { dayOf, startOfDay } from "./day.ts";
import { resolveFilter, usesField } from "./resolve.ts";

export interface Viewer {
  /** 条件中的 "me"。 */
  memberId: string;
  now: Date;
}

interface Facts extends Viewer {
  timeZone: string;
  /** 各项目用到的停滞时长。先算出截止时刻再比较，SQL 中不做日期运算。 */
  stallMinutes: number[];
}

type Where = RawBuilder<SqlBool>;

const TRUE = sql<SqlBool>`1 = 1`;
const list = (values: readonly unknown[]) => sql.join(values.map((value) => sql`${value}`));
const not = (where: Where): Where => sql`not (${where})`;
const and = (parts: Where[]): Where =>
  parts.length ? sql`(${sql.join(parts, sql` and `)})` : TRUE;
const or = (parts: Where[]): Where => sql`(${sql.join(parts, sql` or `)})`;

/** 取自 issue_fact 的事实，此处只比较。 */
const fact = (name: string) =>
  sql`(select f.${sql.ref(name)} from issue_fact f where f.issue_id = issue.id)`;

const phaseIn = (phases: readonly string[]): Where =>
  sql`exists (select 1 from status s where s.id = issue.status_id and s.phase in (${list(phases)}))`;

const hasLabel = (condition: RawBuilder<unknown>): Where =>
  sql`exists (select 1 from issue_label il join label l on l.id = il.label_id
    where il.issue_id = issue.id and ${condition})`;

const activeClaim = (condition: RawBuilder<unknown>): Where =>
  sql`exists (select 1 from claim c join session cs on cs.id = c.session_id
    where c.issue_id = issue.id and c.ended_at is null and ${condition})`;

/** 所在周期是其团队最早的未结束周期。 */
const IN_CURRENT_CYCLE: Where = sql`exists (select 1 from cycle c
  where c.id = issue.cycle_id and c.closed_at is null and not exists (select 1 from cycle earlier
    where earlier.team_id = c.team_id and earlier.closed_at is null
      and earlier.starts_on < c.starts_on))`;

const memberKind = (column: string, kind: string): Where =>
  sql`exists (select 1 from member m where m.id = ${sql.ref(column)} and m.kind = ${kind})`;

function stalled({ now, stallMinutes }: Facts): Where {
  const overdue = stallMinutes.map((minutes) => {
    const cutoff = new Date(now.getTime() - minutes * 60_000).toISOString();
    return sql<SqlBool>`(p.stall_minutes = ${minutes} and cs.last_write_at < ${cutoff})`;
  });
  if (overdue.length === 0) return not(TRUE);
  return and([
    phaseIn(["in_progress"]),
    sql`${fact("open_blocking_questions")} = 0`,
    activeClaim(
      sql`exists (select 1 from project p where p.id = issue.project_id and ${or(overdue)})`,
    ),
  ]);
}

/** 每个词都出现在其中某一列。 */
export function containsWords(value: string, columns: string[]): Where {
  const words = value.trim().split(/\s+/);
  return and(
    words.map((word) => {
      const pattern = `%${word.replace(/[\\%_]/g, "\\$&")}%`;
      return or(columns.map((c) => sql`lower(${sql.ref(c)}) like lower(${pattern}) escape '\\'`));
    }),
  );
}

function text(value: string): Where {
  const search = containsWords(value, ["issue.title", "issue.description"]);
  const [, key, number] = /^([a-z][a-z0-9]*)-(\d{1,9})$/i.exec(value.trim()) ?? [];
  if (!key) return search;
  const project = key.toUpperCase();
  return sql`case when exists (select 1 from project p where p.key = ${project})
    then (issue.number = ${Number(number)} and exists
      (select 1 from project p where p.id = issue.project_id and p.key = ${project}))
      or exists (select 1 from issue_alias a join project p on p.id = a.project_id
        where a.issue_id = issue.id and a.number = ${Number(number)} and p.key = ${project})
    else ${search} end`;
}

function flag(field: string, facts: Facts): Where {
  switch (field) {
    case "top_level":
      return sql`issue.parent_id is null`;
    case "sub_issue":
      return sql`issue.parent_id is not null`;
    case "has_upstream":
      return sql`exists (select 1 from dependency_fact d where d.issue_id = issue.id)`;
    case "leaf":
    case "blocked":
    case "claimable":
    case "dependencies_satisfied":
      return sql`${fact(field)} = 1`;
    case "unattended":
      return sql`(${fact("claimable")} = 1 and issue.assignee_id is not null)`;
    case "open_question":
      return sql`${fact("open_questions")} > 0`;
    case "pending_review":
      return sql`exists (select 1 from delivery d
        where d.issue_id = issue.id and d.state = 'pending')`;
    case "stalled":
      return stalled(facts);
    default:
      throw new Error(`未处理的筛选字段：${field}`);
  }
}

/** 相对日期按工作空间时区的今天代入。 */
function dateOf(day: string, { now, timeZone }: Facts): string {
  const days = relativeDays(day);
  return days === null ? day : addDays(dayOf(now, timeZone), days);
}

/** 单个条件。引用须已解析为 ID。 */
function condition(c: FilterCondition, facts: Facts): Where {
  const members = (values: string[]) =>
    list(values.map((value) => (value === "me" ? facts.memberId : value)));
  const membership = (op: string, where: Where) => (op === "not_in" ? not(where) : where);

  switch (c.field) {
    case "project":
      return membership(c.op, sql`issue.project_id in (${list(c.values)})`);
    case "phase":
      return membership(c.op, phaseIn(c.values));
    case "status":
      return membership(c.op, sql`issue.status_id in (${list(c.values)})`);
    case "team":
      return membership(
        c.op,
        sql`exists (select 1 from project p
          where p.id = issue.project_id and p.team_id in (${list(c.values)}))`,
      );
    case "project_label":
      return membership(
        c.op === "none" ? "not_in" : "in",
        sql`exists (select 1 from project_label pl
          where pl.project_id = issue.project_id and pl.label_id in (${list(c.values)}))`,
      );
    case "milestone":
      if (!("values" in c)) return sql`issue.milestone_id is null`;
      return membership(
        c.op,
        sql`(issue.milestone_id is not null and issue.milestone_id in (${list(c.values)}))`,
      );
    case "cycle": {
      if (!("values" in c)) return sql`issue.cycle_id is null`;
      const ids = c.values.filter((value) => value !== "current");
      const parts: Where[] = [];
      if (ids.length) {
        parts.push(sql`(issue.cycle_id is not null and issue.cycle_id in (${list(ids)}))`);
      }
      if (ids.length < c.values.length) parts.push(IN_CURRENT_CYCLE);
      return membership(c.op, or(parts));
    }
    case "priority":
      return membership(c.op, sql`issue.priority in (${list(c.values)})`);
    case "estimate":
      if (!("values" in c)) return sql`issue.estimate is null`;
      return membership(
        c.op,
        sql`(issue.estimate is not null and issue.estimate in (${list(c.values)}))`,
      );
    case "creator":
      return membership(c.op, sql`issue.creator_id in (${members(c.values)})`);
    case "assignee":
      if (!("values" in c)) {
        const unassigned = sql<SqlBool>`issue.assignee_id is null`;
        return c.op === "empty" ? unassigned : not(unassigned);
      }
      // 先排除空值，取反后未指派的 Issue 才会命中。
      return membership(
        c.op,
        sql`(issue.assignee_id is not null and issue.assignee_id in (${members(c.values)}))`,
      );
    case "claimant":
      return membership(c.op, activeClaim(sql`cs.member_id in (${members(c.values)})`));
    case "follower":
      return membership(
        c.op,
        sql`exists (select 1 from follow w where w.issue_id = issue.id
          and w.following = 1 and w.member_id in (${members(c.values)}))`,
      );
    case "claimant_session":
      return activeClaim(sql`cs.id in (${list(c.values)})`);
    case "creator_kind":
      return memberKind("issue.creator_id", c.value);
    case "assignee_kind":
      return memberKind("issue.assignee_id", c.value);
    case "label":
      if (c.op === "empty") return not(hasLabel(TRUE));
      if (c.op === "all") return and(c.values.map((id) => hasLabel(sql`l.id = ${id}`)));
      return membership(
        c.op === "none" ? "not_in" : "in",
        hasLabel(sql`l.id in (${list(c.values)})`),
      );
    case "label_group":
      return not(hasLabel(sql`l.group_id = ${c.value}`));
    case "issue":
      return sql`issue.id in (${list(c.values)})`;
    case "parent":
      return sql`(issue.parent_id is not null and issue.parent_id in (${list(c.values)}))`;
    case "question_addressee":
      return sql`exists (select 1 from question q where q.issue_id = issue.id and q.state = 'open'
        and ${"values" in c ? sql`q.addressee_id in (${members(c.values)})` : sql`q.addressee_id is null`})`;
    case "created":
    case "updated":
    case "ended": {
      const column = sql.ref(`issue.${c.field}_at`);
      const start = (day: string, days = 0) => startOfDay(dateOf(day, facts), facts.timeZone, days);
      return and([
        sql`${column} is not null`,
        c.from ? sql`${column} >= ${start(c.from)}` : TRUE,
        c.to ? sql`${column} < ${start(c.to, 1)}` : TRUE,
      ]);
    }
    case "due":
      if (c.op === "empty") return sql`issue.due_date is null`;
      return and([
        sql`issue.due_date is not null`,
        c.from ? sql`issue.due_date >= ${dateOf(c.from, facts)}` : TRUE,
        c.to ? sql`issue.due_date <= ${dateOf(c.to, facts)}` : TRUE,
      ]);
    case "archived":
      if (c.value === "deleted") return sql`issue.deleted_at is not null`;
      return c.value === "all"
        ? sql`issue.deleted_at is null`
        : sql`(issue.archived_at is not null and issue.deleted_at is null)`;
    case "text":
      return text(c.value);
    case "comment":
      return sql`exists (select 1 from comment where comment.issue_id = issue.id
        and ${containsWords(c.value, ["comment.body"])})`;
    default: {
      const where = flag(c.field, facts);
      return c.value ? where : not(where);
    }
  }
}

export function build(filter: Filter, facts: Facts): Where {
  if ("all" in filter) return and(filter.all.map((node) => build(node, facts)));
  if ("any" in filter) return or(filter.any.map((node) => build(node, facts)));
  return condition(filter, facts);
}

export const NOT_ARCHIVED = sql<SqlBool>`issue.archived_at is null`;

/** 解析引用，并读取编译所需的时区和停滞时长。 */
export async function prepareFilter(db: Db, filter: Filter, viewer: Viewer) {
  const resolved = await resolveFilter(db, filter);
  const { time_zone: timeZone } = await db
    .selectFrom("workspace")
    .select("time_zone")
    .executeTakeFirstOrThrow();
  const projects = await db.selectFrom("project").select("stall_minutes").distinct().execute();
  const facts: Facts = {
    ...viewer,
    timeZone,
    stallMinutes: projects.map((project) => project.stall_minutes),
  };
  return { filter: resolved, facts, excludesArchived: !usesField(resolved, "archived") };
}

/**
 * 把筛选条件编译成可放进任何 from issue 查询的 where 条件。
 * 不含 archived 条件时排除归档。引用失效时抛出 SignalError，不扩大结果集。
 */
export async function compileFilter(
  db: Db,
  filter: Filter | undefined,
  viewer: Viewer,
): Promise<Expression<SqlBool>> {
  if (!filter) return NOT_ARCHIVED;
  const prepared = await prepareFilter(db, filter, viewer);
  const where = build(prepared.filter, prepared.facts);
  return prepared.excludesArchived ? and([NOT_ARCHIVED, where]) : where;
}
