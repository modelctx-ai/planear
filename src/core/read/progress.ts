import type {
  Changes,
  Completion,
  LabelRef,
  MemberRef,
  Phase,
  ProgressChart,
  ProgressDay,
} from "../../contract/index.ts";
import { addDays } from "../../contract/index.ts";
import type { Db } from "../../db/open.ts";
import { dayOf, inOrder, startOfDay } from "../filter/day.ts";
import { required } from "../lookup.ts";
import { findCycle, findProject } from "../refs.ts";
import type { Readers } from "./context.ts";
import { loadLabels } from "./label.ts";
import { membersById } from "./member.ts";
import { readWorkspace } from "./workspace.ts";

/** 最多取这么多个点，更长的跨度隔几天取一次。 */
const MAX_POINTS = 180;
const STARTED: Phase[] = ["in_progress", "in_review", "done"];

/** 某条任务在某一时刻的样子，只含统计要用的字段。 */
interface Snapshot {
  id: string;
  project: string;
  cycle: string | null;
  parent: string | null;
  phase: Phase;
  estimate: number | null;
  archived: boolean;
  deleted: boolean;
  createdAt: string;
}
interface Scope {
  startsOn: string;
  endsOn: string | null;
  /** 统计到此刻之前。 */
  until: string;
  lastDay: string;
  includes: (issue: Snapshot) => boolean;
  /** 只数叶子任务。 */
  leaves: boolean;
}

/**
 * 从现状出发，按时间倒着撤回每次改动，得到过去每天结束时的数目。
 * 不从头累加，因为早期事件没有记下全部字段。
 */
async function countDays(
  db: Db,
  scope: Scope,
  issues: Map<string, Snapshot>,
  timeZone: string,
  weigh: (issue: Snapshot) => number,
): Promise<{ days: ProgressDay[]; last: Snapshot[] }> {
  if (scope.lastDay < scope.startsOn || !issues.size) return { days: [], last: [] };
  const span = (Date.parse(scope.lastDay) - Date.parse(scope.startsOn)) / 86_400_000;
  const step = Math.ceil((span + 1) / MAX_POINTS);
  const events = await db
    .selectFrom("event")
    .select(["issue_id", "payload", "created_at"])
    .where("issue_id", "in", [...issues.keys()])
    .where("created_at", ">=", startOfDay(scope.startsOn, timeZone, 1))
    .where("payload", "like", '%"changes":{"%')
    .orderBy("seq", "desc")
    .execute();
  let next = 0;
  /** 撤回该时刻及以后的改动。 */
  const rewind = (to: string) => {
    for (; next < events.length; next += 1) {
      const event = events[next];
      if (!event || event.created_at < to) return;
      const issue = issues.get(event.issue_id ?? "");
      if (issue) undo(issue, JSON.parse(event.payload).changes);
    }
  };
  const countedAt = (at: string) => {
    const counted = [...issues.values()].filter(
      (issue) =>
        issue.createdAt < at &&
        !issue.deleted &&
        issue.phase !== "canceled" &&
        (!issue.archived || issue.phase === "done"),
    );
    const parents = new Set(scope.leaves ? counted.map((issue) => issue.parent) : []);
    return counted.filter((issue) => scope.includes(issue) && !parents.has(issue.id));
  };
  const days: ProgressDay[] = [];
  let last: Snapshot[] | undefined;
  for (let day = scope.lastDay; day >= scope.startsOn; day = addDays(day, -step)) {
    const end = startOfDay(day, timeZone, 1);
    const [at] = inOrder(end, scope.until);
    rewind(at);
    const counted = countedAt(at);
    last ??= counted.map((issue) => ({ ...issue }));
    const sum = (list: Snapshot[]) => list.reduce((total, issue) => total + weigh(issue), 0);
    days.unshift({
      day,
      total: sum(counted),
      started: sum(counted.filter(({ phase }) => STARTED.includes(phase))),
      done: sum(counted.filter(({ phase }) => phase === "done")),
    });
  }
  return { days, last: last ?? [] };
}

function undo(issue: Snapshot, changes: Changes) {
  for (const [field, [before]] of Object.entries(changes)) {
    if (field === "deleted") {
      issue.deleted = before as boolean;
      // 删除时一并归档，不另记，撤回删除时也撤回归档。
      issue.archived = false;
    } else if (["project", "cycle", "parent", "phase", "estimate", "archived"].includes(field))
      Object.assign(issue, { [field]: before });
  }
}

/** 现在或曾经在范围内的任务。 */
async function candidates(
  db: Db,
  scope: { project: string } | { cycle: string },
): Promise<Map<string, Snapshot>> {
  const past = db
    .selectFrom("event")
    .select("issue_id")
    .where("issue_id", "is not", null)
    .$if("project" in scope, (q) =>
      q.where("project_id", "=", "project" in scope ? scope.project : ""),
    )
    .$if("cycle" in scope, (q) =>
      q.where("payload", "like", `%"cycle":[%"${"cycle" in scope ? scope.cycle : ""}"%`),
    );
  const rows = await db
    .selectFrom("issue")
    .innerJoin("status", "status.id", "issue.status_id")
    .select([
      "issue.id",
      "issue.project_id as project",
      "issue.cycle_id as cycle",
      "issue.parent_id as parent",
      "status.phase",
      "issue.estimate",
      "issue.archived_at",
      "issue.deleted_at",
      "issue.created_at as createdAt",
    ])
    .where((eb) =>
      eb.or([
        "project" in scope
          ? eb("issue.project_id", "=", scope.project)
          : eb("issue.cycle_id", "=", scope.cycle),
        eb("issue.id", "in", past),
      ]),
    )
    .execute();
  return new Map(
    rows.map(({ archived_at, deleted_at, ...row }) => [
      row.id,
      { ...row, archived: archived_at !== null, deleted: deleted_at !== null },
    ]),
  );
}

/** 按现在的经办人和标签归组。经办人按数量，多的在前。 */
async function breakdown(db: Db, issues: Snapshot[], weigh: (issue: Snapshot) => number) {
  const ids = issues.map((issue) => issue.id);
  const byId = new Map(issues.map((issue) => [issue.id, issue]));
  const tally = (rows: { issue: string; key: string | null }[]) => {
    const counts = new Map<string | null, Completion>();
    for (const { issue: id, key } of rows) {
      const issue = required(byId, id);
      const count = counts.get(key) ?? { done: 0, total: 0 };
      const weight = weigh(issue);
      count.total += weight;
      if (issue.phase === "done") count.done += weight;
      counts.set(key, count);
    }
    return [...counts].filter(([, c]) => c.total > 0).sort(([, a], [, b]) => b.total - a.total);
  };
  const assigned = tally(
    ids.length
      ? await db
          .selectFrom("issue")
          .select(["id as issue", "assignee_id as key"])
          .where("id", "in", ids)
          .execute()
      : [],
  );
  const labelled = new Map(
    tally(
      ids.length
        ? await db
            .selectFrom("issue_label")
            .select(["issue_id as issue", "label_id as key"])
            .where("issue_id", "in", ids)
            .execute()
        : [],
    ),
  );
  const members: Map<string, MemberRef> = await membersById(
    db,
    assigned.map(([id]) => id),
  );
  const labels: LabelRef[] = await loadLabels(db);
  return {
    assignees: assigned.map(([id, completion]) => ({
      member: id ? required(members, id) : null,
      completion,
    })),
    labels: labels.flatMap((label) => {
      const completion = labelled.get(label.id);
      return completion ? { label, completion } : [];
    }),
  };
}

export const progressReaders: Readers<"progress.chart"> = {
  "progress.chart": async ({ db, now }, args): Promise<ProgressChart> => {
    const { timeZone } = await readWorkspace(db);
    const today = dayOf(now, timeZone);
    const tomorrow = startOfDay(today, timeZone, 1);
    let scope: Scope;
    let issues: Map<string, Snapshot>;
    let teamId: string | null;
    if (args.cycle !== undefined) {
      const cycle = await findCycle(db, null, args.cycle);
      const { id, closed_at: closed } = cycle;
      teamId = cycle.team_id;
      issues = await candidates(db, { cycle: id });
      scope = {
        startsOn: cycle.starts_on,
        endsOn: cycle.ends_on,
        // 结束时未完成的会移走，停在移走之前。
        until: closed ?? tomorrow,
        lastDay: closed ? dayOf(new Date(closed), timeZone) : today,
        includes: (issue) => issue.cycle === id,
        leaves: false,
      };
    } else {
      const project = await findProject(db, args.project ?? "");
      teamId = project.team_id;
      issues = await candidates(db, { project: project.id });
      const created = dayOf(new Date(project.created_at), timeZone);
      const lastDay = project.ended_at ? dayOf(new Date(project.ended_at), timeZone) : today;
      scope = {
        startsOn: project.start_date ?? created,
        endsOn: project.target_date,
        until: tomorrow,
        lastDay,
        includes: (issue) => issue.project === project.id,
        leaves: true,
      };
    }
    const team = teamId
      ? await db.selectFrom("team").select("estimates").where("id", "=", teamId).executeTakeFirst()
      : undefined;
    const unit = args.unit ?? (team?.estimates ? "points" : "issues");
    const weigh = (issue: Snapshot) => (unit === "points" ? (issue.estimate ?? 0) : 1);
    const { days, last } = await countDays(db, scope, issues, timeZone, weigh);
    return {
      unit,
      startsOn: scope.startsOn,
      endsOn: scope.endsOn,
      days,
      ...(await breakdown(db, last, weigh)),
    };
  },
};
