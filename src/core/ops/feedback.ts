import { type Feedback, operations, SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import { loadIssue } from "../read/issue.ts";
import { loadIssueRefs } from "../read/issue-ref.ts";
import { readWorkspace } from "../read/workspace.ts";
import { findIssue, findProject, firstStatus, type IssueRow } from "../refs.ts";
import { newId, type Row, type Tx } from "../tx.ts";
import { issueOps } from "./issue.ts";
import { projectOps } from "./project.ts";
import type { Handlers } from "./shared/handlers.ts";
import { target, touch } from "./shared/issue.ts";
import { emitSettings } from "./shared/settings.ts";
import { closeness, matchKey } from "./shared/similar.ts";

const SIMILAR = 3;
/** 经过取最近几步，另加稍早的几次出错。 */
const LAST_STEPS = 5;
const LAST_FAILURES = 5;
const LOOK_BACK = 50;
const INPUT_CHARS = 200;

const cut = (text: string) =>
  text.length > INPUT_CHARS ? `${text.slice(0, INPUT_CHARS).toWellFormed()}…` : text;

/** 本会话刚做的事。轨迹里的内容已隐去密钥。人和没有轨迹的会话为空。 */
async function happened(tx: Tx): Promise<Pick<Feedback, "client" | "trace" | "calls">> {
  const trace = await tx.db
    .selectFrom("trace")
    .select(["id", "client"])
    .where("member_id", "=", tx.member.id)
    .where("session_key", "=", tx.session.key)
    .executeTakeFirst();
  if (!trace) return { client: null, trace: null, calls: [] };
  const steps = await tx.db
    .selectFrom("trace_step")
    .innerJoin("trace_call", "trace_call.seq", "trace_step.call_seq")
    .select(["operation", "input", "error_code", "error_message", "issue_id", "trace_call.at"])
    .where("trace_call.trace_id", "=", trace.id)
    .where("trace_step.skipped", "=", 0)
    .where("trace_step.operation", "<>", "feedback.submit")
    .orderBy("trace_call.seq", "desc")
    .orderBy("trace_step.position", "desc")
    .limit(LOOK_BACK)
    .execute();
  const failures = steps.filter((step) => step.error_code).slice(0, LAST_FAILURES);
  const kept = steps.filter((step, i) => i < LAST_STEPS || failures.includes(step)).reverse();
  const issues = await loadIssueRefs(
    tx.db,
    kept.map((step) => step.issue_id),
  );
  return {
    client: trace.client,
    trace: trace.id,
    calls: kept.map((step) => ({
      operation: step.operation,
      input: cut(step.input),
      issue: issues.find((issue) => issue.id === step.issue_id)?.identifier ?? null,
      error: step.error_code && cut(`${step.error_code}: ${step.error_message}`),
      at: step.at,
    })),
  };
}

/** 反馈的去处，还没有时新建。 */
async function destination(tx: Tx): Promise<Row<"project">> {
  const { name, feedbackProject } = await readWorkspace(tx.db);
  if (feedbackProject) {
    const project = await findProject(tx.db, feedbackProject);
    if (project.archived_at)
      throw new SignalError(
        "not_allowed",
        tr(
          "现在不收反馈：存放反馈的项目已归档。继续手上的事，不必恢复它",
          "Feedback is not being collected: its project is archived. Continue your work and do not restore it",
        ),
      );
    return project;
  }
  const keys = new Set(
    (await tx.db.selectFrom("project").select("key").execute()).map((project) => project.key),
  );
  let key = "FB";
  for (let n = 2; keys.has(key); n++) key = `FB${n}`;
  await projectOps["project.create"](
    tx,
    operations["project.create"].input.parse({
      key,
      name: tr("产品反馈", "Product feedback"),
      goal: tr("收集对 Signal 本身的反馈", "Collect feedback on Signal itself"),
    }),
  );
  const project = await findProject(tx.db, key);
  await tx.db.updateTable("workspace").set({ feedback_project_id: project.id }).execute();
  const changes = { feedbackProject: [null, key] as [null, string] };
  await emitSettings(tx, "workspace", { id: "workspace", name }, "edited", changes);
  return project;
}

/** 收到过反馈的任务，已标为重复的换成保留的那条。已删除的不算。 */
async function reported(tx: Tx) {
  return tx.db
    .selectFrom("feedback")
    .innerJoin("issue as own", "own.id", "feedback.issue_id")
    .innerJoin("issue", (join) =>
      join.onRef("issue.id", "=", (eb) => eb.fn.coalesce("own.duplicate_of_id", "own.id")),
    )
    .innerJoin("status", "status.id", "issue.status_id")
    .select(["issue.id", "issue.title", "status.phase"])
    .select(["feedback.problem", "feedback.match_key", "feedback.session_id"])
    .where("issue.deleted_at", "is", null)
    .orderBy("feedback.created_at", "desc")
    .execute();
}

async function similarTo(tx: Tx, problem: string, known: Awaited<ReturnType<typeof reported>>) {
  const scores = new Map<string, number>();
  for (const one of known) {
    if (one.phase === "done") continue;
    const score = closeness(problem, one.problem);
    if (score > (scores.get(one.id) ?? 0)) scores.set(one.id, score);
  }
  const ids = [...scores].toSorted(([, a], [, b]) => b - a).map(([id]) => id);
  return loadIssueRefs(tx.db, ids.slice(0, SIMILAR));
}

export const feedbackOps: Handlers<"feedback.submit"> = {
  async "feedback.submit"(tx, { problem: given, suggestion }) {
    const problem = given.replaceAll(/\s+/g, " ");
    const key = matchKey(problem);
    const known = await reported(tx);
    const same = known.filter((one) => one.match_key === key);
    const open = same.find((one) => one.phase !== "done" && one.phase !== "canceled");
    const merged = open ?? same.find((one) => one.phase === "canceled");

    let issue: IssueRow;
    let similar: Awaited<ReturnType<typeof similarTo>> = [];
    if (merged) {
      issue = await findIssue(tx.db, merged.id);
      const again = same.some((one) => one.id === merged.id && one.session_id === tx.session.id);
      if (!again) await record(tx, issue, { problem, suggestion, key });
    } else {
      similar = await similarTo(tx, problem, known);
      const project = await destination(tx);
      const fixed = same[0];
      const { issueId = "" } = await issueOps["issue.create"](
        tx,
        operations["issue.create"].input.parse({
          project: project.id,
          title: problem,
          description: suggestion,
          status: (await firstStatus(tx.db, project.id, "backlog")).id,
          related: fixed ? [fixed.id] : [],
        }),
      );
      issue = await findIssue(tx.db, issueId);
      await insert(tx, issue, { problem, suggestion, key });
    }
    return {
      issueId: issue.id,
      data: async () => ({
        issue: await loadIssue(tx.db, issue.id, tx.now),
        similar: similar.map(({ identifier, title, phase }) => ({
          issue: identifier,
          title,
          phase,
        })),
      }),
    };
  },
};

interface Report {
  problem: string;
  suggestion: string;
  key: string;
}

/** 合并到已有的任务。只刷新最近活动，不改版本，免得与正在编辑它的人冲突。 */
async function record(tx: Tx, issue: IssueRow, report: Report) {
  const before = (await loadIssue(tx.db, issue.id, tx.now)).reports ?? 0;
  await insert(tx, issue, report);
  await touch(tx, issue);
  await tx.emit("issue.updated", target(issue), { changes: { reports: [before, before + 1] } });
}

async function insert(tx: Tx, issue: IssueRow, { problem, suggestion, key }: Report) {
  const { client, trace, calls } = await happened(tx);
  await tx.db
    .insertInto("feedback")
    .values({
      id: newId("fbk"),
      issue_id: issue.id,
      session_id: tx.session.id,
      problem,
      suggestion,
      match_key: key,
      client,
      trace_id: trace,
      calls: JSON.stringify(calls),
      created_at: tx.at,
    })
    .execute();
}
