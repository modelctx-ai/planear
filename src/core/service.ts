import { createHash } from "node:crypto";
import {
  type Actor,
  type OperationInput,
  type OperationName,
  type OperationOutput,
  operations,
  type ProjectFilter,
  type QueryName,
  type QueryOutput,
  queries,
  type ReadResult,
  SignalError,
  type SignalService,
  type WriteOptions,
  type WriteResult,
} from "../contract/index.ts";
import { tr } from "../contract/locale.ts";
import { type Db, readOnly } from "../db/open.ts";
import { documentReaders } from "./documents/readers.ts";
import { countUnread, readIssueInbox } from "./exchange/inbox.ts";
import { projectUpdateReaders } from "./exchange/project-updates.ts";
import { exchangeReaders } from "./exchange/readers.ts";
import { pageIssues } from "./filter/index.ts";
import { claimOps } from "./ops/claim.ts";
import { commentOps } from "./ops/comment.ts";
import { cycleOps } from "./ops/cycle.ts";
import { deliveryOps } from "./ops/delivery.ts";
import { documentOps } from "./ops/document.ts";
import { exchangeOps } from "./ops/exchange.ts";
import { fileOps, fileReaders } from "./ops/file.ts";
import { inboxOps } from "./ops/inbox.ts";
import { issueOps } from "./ops/issue.ts";
import { issueActionOps } from "./ops/issue-actions.ts";
import { milestoneOps } from "./ops/milestone.ts";
import { peopleOps } from "./ops/people.ts";
import { projectOps } from "./ops/project.ts";
import { projectUpdateOps } from "./ops/project-update.ts";
import { projectViewOps } from "./ops/project-view.ts";
import { questionOps } from "./ops/question.ts";
import type { Handlers, Outcome } from "./ops/shared.ts";
import { teamOps } from "./ops/team.ts";
import { templateOps, templateReaders } from "./ops/template.ts";
import { viewOps } from "./ops/view.ts";
import { vocabularyOps } from "./ops/vocabulary.ts";
import { peopleReaders } from "./people.ts";
import {
  activeClaim,
  loadClaim,
  loadComments,
  loadDeliveries,
  loadHistory,
  loadIssue,
  loadIssueDetail,
  loadIssues,
  loadNotices,
  loadProjects,
  loadQuestions,
  loadVocabulary,
  readablePosition,
  toMemberProfile,
} from "./read.ts";
import type { QueryContext, Readers } from "./readers.ts";
import { findIssue, findProject } from "./refs.ts";
import { searchReaders } from "./search.ts";
import {
  filterOf,
  matchesProject,
  readProjectView,
  resolveProjectFilter,
} from "./teams/project-views.ts";
import { teamReaders } from "./teams/readers.ts";
import { latestSeq, type Row, requireMember, sessionKey, Tx } from "./tx.ts";
import { organizeReaders } from "./views/readers.ts";

export interface CoreOptions {
  db: Db;
  /** 测试可注入时钟。 */
  now?: () => Date;
  /**
   * 操作事件和依赖事件写完后、事务提交前调用，可继续追加 event 行。抛错则整个事务回滚。
   * 没有事件的操作不调用。
   */
  onCommit?: (tx: Db, commit: { commitId: string; events: Row<"event">[] }) => Promise<void>;
}

const handlers: Handlers<OperationName> = {
  ...projectOps,
  ...issueOps,
  ...issueActionOps,
  ...templateOps,
  ...claimOps,
  ...questionOps,
  ...deliveryOps,
  ...vocabularyOps,
  ...viewOps,
  ...exchangeOps,
  ...commentOps,
  ...inboxOps,
  ...projectUpdateOps,
  ...fileOps,
  ...documentOps,
  ...teamOps,
  ...cycleOps,
  ...milestoneOps,
  ...projectViewOps,
  ...peopleOps,
};

/** 由 src/events 的 withEvents 处理。 */
type EventQuery = "event.list" | "view.snapshot" | "view.changes";

const readers: Readers<Exclude<QueryName, EventQuery>> = {
  ...organizeReaders,
  ...exchangeReaders,
  ...projectUpdateReaders,
  ...fileReaders,
  ...searchReaders,
  ...documentReaders,
  ...teamReaders,
  ...peopleReaders,
  ...templateReaders,
  "member.me": async ({ me }) => toMemberProfile(me),
  "member.list": async ({ db }) =>
    (await db.selectFrom("member").selectAll().orderBy("handle").execute()).map(toMemberProfile),
  "project.list": async ({ db, me }, args) => {
    const filters: ProjectFilter[] = [];
    if (args.view) filters.push(filterOf(await readProjectView(db, args.view, me.id)));
    if (args.filter) filters.push(await resolveProjectFilter(db, args.filter, me));
    return (await loadProjects(db)).filter((project) =>
      filters.every((filter) => matchesProject(project, filter, me.id)),
    );
  },
  "project.get": async ({ db }, args) => {
    const [project] = await loadProjects(db, (await findProject(db, args.project)).id);
    if (!project) throw new Error("项目不存在");
    return project;
  },
  "label.list": ({ db }) => loadVocabulary(db),
  "issue.get": async ({ db, now }, args) =>
    loadIssueDetail(db, (await findIssue(db, args.issue)).id, now),
  "issue.list": async ({ db, me, now }, args) => {
    const { ids, total, nextCursor } = await pageIssues(db, args, { memberId: me.id, now });
    return { items: await loadIssues(db, ids, now), total, nextCursor };
  },
  "issue.history": async ({ db }, args) =>
    loadHistory(db, (await findIssue(db, args.issue)).id, args.after, args.limit),
  "question.get": async ({ db }, args) => {
    const [question] = await loadQuestions(db, { questionId: args.question });
    if (!question)
      throw new SignalError("not_found", tr("提问不存在", "Question not found"), {
        ref: args.question,
      });
    return question;
  },
  "delivery.get": async ({ db }, args) => {
    const [delivery] = await loadDeliveries(db, { deliveryId: args.delivery });
    if (!delivery)
      throw new SignalError("not_found", tr("交付不存在", "Delivery not found"), {
        ref: args.delivery,
      });
    return delivery;
  },
  "comment.list": async ({ db }, args) =>
    loadComments(db, { issueId: (await findIssue(db, args.issue)).id, after: args.after }),
  "claim.mine": async ({ db, me, sessionKey: key, now }, args) => {
    const rows = await db
      .selectFrom("claim")
      .innerJoin("session", "session.id", "claim.session_id")
      .select(["claim.id", "claim.issue_id"])
      .where("claim.ended_at", "is", null)
      .where("session.member_id", "=", me.id)
      .$if(args.scope === "session", (q) => q.where("session.key", "=", key))
      .orderBy("claim.started_at")
      .execute();
    const result = [];
    for (const row of rows) {
      result.push({
        claim: await loadClaim(db, row.id),
        issue: await loadIssue(db, row.issue_id, now),
      });
    }
    return result;
  },
};

export function parse<T>(schema: { safeParse: (input: unknown) => unknown }, input: unknown): T {
  const parsed = schema.safeParse(input) as
    | { success: true; data: T }
    | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } };
  if (parsed.success) return parsed.data;
  const issues = parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
  const message = issues
    .map((i) => (i.path ? `${i.path}${tr("：", ": ")}${i.message}` : i.message))
    .join(tr("；", "; "));
  throw new SignalError("invalid_input", message, { issues });
}

/** 键顺序无关的序列化，用来判断两次请求内容是否相同。 */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).toSorted(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );

export function createService({ db, now = () => new Date(), onCommit }: CoreOptions) {
  async function run(
    trx: Db,
    actor: Actor,
    name: OperationName,
    args: unknown,
    options: WriteOptions,
  ): Promise<WriteResult<unknown>> {
    const tx = await Tx.begin(trx, actor, now());
    const { idempotencyKey, readUpTo } = options;
    const requestHash = createHash("sha256")
      .update(canonical([tx.session.key, name, args]))
      .digest("hex");
    if (idempotencyKey) {
      const previous = await trx
        .selectFrom("idempotency")
        .selectAll()
        .where("member_id", "=", tx.member.id)
        .where("key", "=", idempotencyKey)
        .executeTakeFirst();
      if (previous) {
        if (previous.request_hash === requestHash) {
          return {
            ...JSON.parse(previous.response),
            unread: await countUnread(trx, tx.member.id, tx.at),
          };
        }
        throw new SignalError(
          "idempotency_conflict",
          tr(
            "该幂等键已用于不同的请求",
            "This idempotency key was already used for a different request",
          ),
          {
            key: idempotencyKey,
          },
        );
      }
    }
    const acknowledged = (args as { readUpTo?: number }).readUpTo ?? readUpTo;
    if (acknowledged !== undefined && acknowledged > tx.startSeq) {
      throw new SignalError(
        "invalid_input",
        tr("readUpTo 超过了最新位置", "readUpTo is beyond the latest position"),
        { position: tx.startSeq },
      );
    }

    const handler = handlers[name] as (tx: Tx, args: unknown) => Promise<Outcome<unknown>>;
    const outcome = await handler(tx, args);
    await tx.finish();
    const changed = tx.seq > tx.startSeq;
    if (changed && onCommit) {
      const events = await trx
        .selectFrom("event")
        .selectAll()
        .where("commit_id", "=", tx.commitId)
        .orderBy("seq")
        .execute();
      await onCommit(trx, { commitId: tx.commitId, events });
    }

    let claim = outcome.issueId ? await activeClaim(trx, outcome.issueId) : undefined;
    if (claim?.session_id !== tx.session.id) claim = undefined;
    // 交付会结束领取，但它同样确认了已读到的位置。
    if (outcome.issueId && acknowledged !== undefined && (claim || name === "delivery.submit")) {
      await readIssueInbox(tx, outcome.issueId, acknowledged);
    }
    if (claim && acknowledged !== undefined && acknowledged > claim.read_up_to) {
      claim.read_up_to = acknowledged;
      await trx
        .updateTable("claim")
        .set({ read_up_to: acknowledged })
        .where("id", "=", claim.id)
        .execute();
    }
    const data = await outcome.data();
    const result: WriteResult<unknown> = {
      data,
      commitId: changed ? tx.commitId : null,
      position: await readablePosition(
        trx,
        { memberId: tx.member.id, sessionKey: tx.session.key },
        await latestSeq(trx),
        { issueId: claim?.issue_id },
      ),
      notices: claim ? await loadNotices(trx, claim) : null,
      unread: await countUnread(trx, tx.member.id, tx.at),
    };
    if (idempotencyKey) {
      await trx
        .insertInto("idempotency")
        .values({
          member_id: tx.member.id,
          key: idempotencyKey,
          request_hash: requestHash,
          response: JSON.stringify({ ...result, data: outcome.stored?.(data) ?? data }),
          created_at: tx.at,
        })
        .execute();
    }
    return result;
  }

  const service: SignalService = {
    async execute<N extends OperationName>(
      actor: Actor,
      name: N,
      input: OperationInput<N>,
      options: WriteOptions = {},
    ) {
      const args = parse(operations[name].input, input);
      const result = await db.transaction().execute((trx) => run(trx, actor, name, args, options));
      return result as WriteResult<OperationOutput<N>>;
    },

    async query(actor, name, input) {
      if (!Object.hasOwn(readers, name)) throw new Error(`${name} 须经 withEvents 调用`);
      const args = parse(queries[name].input, input);
      return readOnly(db, async (connection) => {
        const me = await requireMember(connection, actor.memberId);
        const reader = readers[name as keyof typeof readers] as (
          c: QueryContext,
          a: unknown,
        ) => Promise<unknown>;
        const context = { db: connection, me, sessionKey: sessionKey(me, actor), now: now() };
        const data = await reader(context, args);
        const { id } = (data ?? {}) as { id?: string };
        const result = {
          data,
          position: await readablePosition(
            connection,
            { memberId: me.id, sessionKey: context.sessionKey },
            await latestSeq(connection),
            {
              issueId: name === "issue.get" ? id : undefined,
              questionId: name === "question.get" ? id : undefined,
            },
          ),
          unread: await countUnread(connection, me.id, context.now.toISOString()),
        };
        return result as ReadResult<QueryOutput<typeof name>>;
      });
    },
  };
  return service;
}
