import { randomUUID } from "node:crypto";
import type { Selectable } from "kysely";
import type { Actor, EventPayloads, EventType } from "../contract/index.ts";
import { SignalError } from "../contract/index.ts";
import { tr } from "../contract/locale.ts";
import type { Db } from "../db/open.ts";
import type { Database } from "../db/schema.ts";

export type Row<T extends keyof Database> = Selectable<Database[T]>;

export const newId = (prefix: string) => `${prefix}_${randomUUID().replaceAll("-", "")}`;

export async function requireMember(db: Db, id: string): Promise<Row<"member">> {
  const member = await db.selectFrom("member").selectAll().where("id", "=", id).executeTakeFirst();
  if (!member)
    throw new SignalError("not_found", tr("成员不存在", "Member not found"), { ref: id });
  return member;
}

/** 人的会话固定为 web，不接受客户端自报。 */
export function sessionKey(member: Row<"member">, actor: Actor): string {
  if (member.kind === "human") return "web";
  // web 专指人在网页上的操作。
  if (actor.session.key === "web") {
    throw new SignalError(
      "invalid_input",
      tr("Agent 的会话标识不能为 web", "An agent cannot use web as its session"),
    );
  }
  return actor.session.key;
}

/** 一次写操作。所有改动和事件在同一数据库事务内，抛错即全部回滚。 */
export class Tx {
  readonly db: Db;
  readonly now: Date;
  readonly at: string;
  readonly #member: Row<"member"> | null;
  /** 为空表示由服务端定时执行，事件因此没有操作者。 */
  readonly #session: Row<"session"> | null;
  readonly commitId = newId("cmt");
  /** 操作开始前的最新位置。 */
  readonly startSeq: number;
  seq: number;
  /** 最近一次写入的事件，供派生事件引用为起因。 */
  lastEventId: string | null = null;
  /** 客户端访问本服务所用的网址，不知道时为空串。 */
  readonly origin: string;
  readonly credentialId: string | null;
  readonly #deferred: (() => Promise<void>)[] = [];

  private constructor(
    db: Db,
    now: Date,
    member: Row<"member"> | null,
    session: Row<"session"> | null,
    seq: number,
    {
      origin = "",
      credentialId = null,
    }: { origin?: string | undefined; credentialId?: string | null | undefined } = {},
  ) {
    this.origin = origin;
    this.credentialId = credentialId;
    this.db = db;
    this.now = now;
    this.at = now.toISOString();
    this.#member = member;
    this.#session = session;
    this.startSeq = seq;
    this.seq = seq;
  }

  static async begin(db: Db, actor: Actor, now: Date): Promise<Tx> {
    const member = await requireMember(db, actor.memberId);
    const key = sessionKey(member, actor);
    if (!key) throw new SignalError("invalid_input", tr("缺少会话标识", "The session is missing"));
    const at = now.toISOString();
    const session = await db
      .insertInto("session")
      .values({
        id: newId("ses"),
        member_id: member.id,
        key,
        name: actor.session.name ?? null,
        created_at: at,
        last_write_at: at,
      })
      .onConflict((c) =>
        c.columns(["member_id", "key"]).doUpdateSet((eb) => ({
          name: eb.fn.coalesce("excluded.name", "session.name"),
        })),
      )
      .returningAll()
      .executeTakeFirstOrThrow();
    return new Tx(db, now, member, session, await latestSeq(db), actor);
  }

  /** 服务端定时执行的操作。需要创建人时给出 member，例如定时任务的设定者。 */
  static async automatic(db: Db, now: Date, member: Row<"member"> | null = null): Promise<Tx> {
    return new Tx(db, now, member, null, await latestSeq(db));
  }

  get member(): Row<"member"> {
    if (!this.#member) throw new Error("这次自动操作没有成员");
    return this.#member;
  }

  get session(): Row<"session"> {
    if (!this.#session) throw new Error("自动操作没有会话");
    return this.#session;
  }

  /** 亲自操作的成员，不必通知本人。自动操作为空，因此人人都通知。 */
  get actorId(): string | null {
    return this.#session?.member_id ?? null;
  }

  get isHuman() {
    return this.member.kind === "human";
  }

  requireHuman(message: string) {
    if (!this.isHuman) throw new SignalError("human_required", message);
  }

  requireAdmin(message: string) {
    this.requireHuman(message);
    if (!this.member.admin) throw new SignalError("not_allowed", message);
  }

  /** 追加事件并返回序号。issue 事件带字段变更时附上变更后的版本，用于说明版本冲突。 */
  async emit<T extends EventType>(
    type: T,
    target: { projectId: string | null; issue?: { id: string; version: number } },
    payload: EventPayloads[T],
    causeId: string | null = null,
  ): Promise<number> {
    const id = newId("evt");
    this.seq += 1;
    const versioned =
      target.issue && "changes" in payload
        ? { ...payload, version: target.issue.version }
        : payload;
    await this.db
      .insertInto("event")
      .values({
        seq: this.seq,
        id,
        commit_id: this.commitId,
        type,
        project_id: target.projectId,
        issue_id: target.issue?.id ?? null,
        session_id: causeId ? null : (this.#session?.id ?? null),
        cause_id: causeId,
        payload: JSON.stringify(versioned),
        created_at: this.at,
      })
      .execute();
    this.lastEventId = id;
    return this.seq;
  }

  /** 推迟到操作自身的事件之后执行，例如依赖变化。 */
  defer(task: () => Promise<void>) {
    this.#deferred.push(task);
  }

  async finish() {
    for (const task of this.#deferred) await task();
    if (this.seq > this.startSeq && this.#session) {
      await this.db
        .updateTable("session")
        .set({ last_write_at: this.at })
        .where("id", "=", this.#session.id)
        .execute();
    }
  }
}

export async function latestSeq(db: Db): Promise<number> {
  const row = await db
    .selectFrom("event")
    .select((eb) => eb.fn.max("seq").as("seq"))
    .executeTakeFirst();
  return Number(row?.seq ?? 0);
}
