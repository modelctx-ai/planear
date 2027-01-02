import { createHash } from "node:crypto";
import {
  type Actor,
  type OperationInput,
  type OperationName,
  type OperationOutput,
  operations,
  type QueryArgs,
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
import { parse } from "./input.ts";
import { handlers } from "./ops/index.ts";
import type { Outcome } from "./ops/shared/handlers.ts";
import { readIssueInbox } from "./ops/shared/inbox.ts";
import { activeClaim } from "./read/claim.ts";
import type { QueryContext } from "./read/context.ts";
import { queryGraph } from "./read/graph-query.ts";
import { countUnread } from "./read/inbox.ts";
import { readers } from "./read/index.ts";
import { loadNotices, readerState } from "./read/notice.ts";
import { latestSeq, type Row, requireMember, sessionKey, Tx } from "./tx.ts";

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

/** 键顺序无关的序列化，用来判断两次请求内容是否相同。 */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).toSorted(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );

/** 写完推迟的事件并通知 onCommit。返回是否写过事件。 */
export async function commit(trx: Db, tx: Tx, onCommit: CoreOptions["onCommit"]) {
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
  return changed;
}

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
    const changed = await commit(trx, tx, onCommit);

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
    const { position, unread } = await readerState(
      trx,
      { memberId: tx.member.id, sessionKey: tx.session.key, at: tx.at },
      await latestSeq(trx),
      { issueId: claim?.issue_id },
    );
    const result: WriteResult<unknown> = {
      data,
      commitId: changed ? tx.commitId : null,
      position,
      notices: claim ? await loadNotices(trx, claim) : null,
      unread,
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
      const isApart = name === "graph.query";
      if (!isApart && !Object.hasOwn(readers, name))
        throw new Error(`${name} 须经 withEvents 或 withLinks 调用`);
      const args = parse(queries[name].input, input);
      // 图谱查询要算几秒，期间不占着唯一的连接。
      const apart = isApart && (await queryGraph(db, args as QueryArgs<"graph.query">, now()));
      return readOnly(db, async (connection) => {
        const me = await requireMember(connection, actor.memberId);
        const reader = readers[name as keyof typeof readers] as (
          c: QueryContext,
          a: unknown,
        ) => Promise<unknown>;
        const context = { db: connection, me, sessionKey: sessionKey(me, actor), now: now() };
        const data = apart || (await reader(context, args));
        const { id } = (data ?? {}) as { id?: string };
        const result = {
          data,
          ...(await readerState(
            connection,
            { memberId: me.id, sessionKey: context.sessionKey, at: context.now.toISOString() },
            await latestSeq(connection),
            {
              issueId: name === "issue.get" ? id : undefined,
              questionId: name === "question.get" ? id : undefined,
            },
          )),
        };
        return result as ReadResult<QueryOutput<typeof name>>;
      });
    },
  };
  return service;
}
