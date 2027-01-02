import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { ExpressionBuilder } from "kysely";
import { type Caller, type MemberKind, SignalError } from "../contract/index.ts";
import { tr } from "../contract/locale.ts";
import type { Db } from "../db/open.ts";
import type { Database } from "../db/schema.ts";
import { diff, emitSettings } from "./ops/shared/settings.ts";
import { type Row, Tx } from "./tx.ts";

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
export const newToken = (prefix: string) => `${prefix}_${randomBytes(32).toString("base64url")}`;

/** 库中只存哈希，令牌只在此时可见。给出到期时间的是密码登录，没有签发人。 */
export async function issueCredential(
  db: Db,
  memberId: string,
  name: string,
  at: string,
  {
    expiresAt = null,
    createdBy = null,
  }: { expiresAt?: string | null; createdBy?: string | null } = {},
): Promise<{ credential: Row<"credential">; token: string }> {
  const token = newToken("sgn");
  const credential = await db
    .insertInto("credential")
    .values({
      id: randomUUID(),
      member_id: memberId,
      name,
      token_hash: hashToken(token),
      created_at: at,
      revoked_at: null,
      login: Number(expiresAt !== null),
      expires_at: expiresAt,
      created_by: createdBy,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  return { credential, token };
}

type Identity = Required<Omit<Caller, "session" | "origin">> & { login: number };

const notExpired = (eb: ExpressionBuilder<Database, "credential">) =>
  eb.or([
    eb("credential.expires_at", "is", null),
    eb("credential.expires_at", ">", new Date().toISOString()),
  ]);

const USE_STEP_MS = 5 * 60 * 1000;

/** 记下最近使用的时间，供人看出哪份还在用。几分钟内只写一次，不让每个请求都占写锁。 */
async function recordUse(db: Db, id: string, lastUsedAt: string | null) {
  const now = Date.now();
  if (lastUsedAt && now - Date.parse(lastUsedAt) < USE_STEP_MS) return;
  await db
    .updateTable("credential")
    .set({ last_used_at: new Date(now).toISOString() })
    .where("id", "=", id)
    .execute();
}

/** 令牌错误、过期或已撤销时返回空。 */
export async function verifyToken(db: Db, token: string): Promise<Identity | null> {
  const member = await db
    .selectFrom("credential")
    .innerJoin("member", "member.id", "credential.member_id")
    .select(["member.id as memberId", "member.kind"])
    .select(["credential.id as credentialId", "credential.login", "credential.last_used_at"])
    .where("credential.token_hash", "=", hashToken(token))
    .where("credential.revoked_at", "is", null)
    .where(notExpired)
    .executeTakeFirst();
  if (!member) return null;
  const { last_used_at, ...identity } = member;
  await recordUse(db, identity.credentialId, last_used_at);
  return identity;
}

export async function requireCredential(db: Db, id: string) {
  const valid = await db
    .selectFrom("credential")
    .select("last_used_at")
    .where("id", "=", id)
    .where("revoked_at", "is", null)
    .where(notExpired)
    .executeTakeFirst();
  if (!valid)
    throw new SignalError("not_allowed", tr("凭据已撤销", "The credential has been revoked"));
  await recordUse(db, id, valid.last_used_at);
}

/** 客户端退出登录时作废自己的令牌。持有令牌即可作废它，密码登录的除外。 */
export const revokeToken = (db: Db, token: string) =>
  db
    .updateTable("credential")
    .set({ revoked_at: new Date().toISOString() })
    .where("token_hash", "=", hashToken(token))
    .where("login", "=", 0)
    .where("revoked_at", "is", null)
    .execute();

/**
 * 以下供命令行使用：还没有成员时没有操作者，因此不经 execute，事件也没有操作者。
 * 能用服务器命令行的人都可信，建立的人即管理员。
 */

export interface IssuedCredential {
  id: string;
  /** 只在此时可见，库中只存哈希。 */
  token: string;
}

export async function createMember(
  db: Db,
  input: { handle: string; kind: MemberKind; name?: string; scope?: string },
): Promise<IssuedCredential> {
  const { handle, kind, name = handle, scope = "" } = input;
  if (!/^[a-z][a-z0-9_-]*$/.test(handle) || handle === "me") {
    throw new Error(
      tr(
        "handle 须以小写字母开头，只含小写字母、数字、- 和 _，且不能是 me",
        "A handle must start with a lowercase letter, contain only lowercase letters, digits, - and _, and not be me",
      ),
    );
  }
  return automatic(db, async (tx) => {
    const trx = tx.db;
    if (await findMember(trx, handle))
      throw new Error(tr(`@${handle} 已存在`, `@${handle} already exists`));
    const id = randomUUID();
    await trx
      .insertInto("member")
      .values({
        id,
        handle,
        name,
        kind,
        scope,
        created_at: tx.at,
        admin: Number(kind === "human"),
      })
      .execute();
    await emitSettings(tx, "member", { id, name }, "created");
    return issue(tx, id, "default");
  });
}

/** 修改显示名或工作范围。handle 和身份类型不能改。 */
export async function updateMember(
  db: Db,
  handle: string,
  { name, scope }: { name?: string; scope?: string },
): Promise<void> {
  await automatic(db, async (tx) => {
    const member = await requireHandle(tx.db, handle);
    const before = { name: member.name, scope: member.scope };
    const next = { name: name ?? before.name, scope: scope ?? before.scope };
    await tx.db.updateTable("member").set(next).where("id", "=", member.id).execute();
    await emitSettings(
      tx,
      "member",
      { id: member.id, name: next.name },
      "edited",
      diff(before, next),
    );
  });
}

export async function createCredential(
  db: Db,
  handle: string,
  name: string,
): Promise<IssuedCredential> {
  return automatic(db, async (tx) => {
    const member = await requireHandle(tx.db, handle);
    if (member.disabled_at) throw new Error(tr(`@${handle} 已停用`, `@${handle} is disabled`));
    const issued = await issue(tx, member.id, name);
    await emitSettings(tx, "credential", { id: issued.id, name: handle }, "created");
    return issued;
  });
}

export async function revokeCredential(db: Db, id: string): Promise<void> {
  await automatic(db, async (tx) => {
    const credential = await tx.db
      .selectFrom("credential")
      .innerJoin("member", "member.id", "credential.member_id")
      .select("member.handle")
      .where("credential.id", "=", id)
      .where("credential.revoked_at", "is", null)
      .executeTakeFirst();
    if (!credential)
      throw new Error(tr(`没有可撤销的凭据 ${id}`, `No credential to revoke: ${id}`));
    await tx.db.updateTable("credential").set({ revoked_at: tx.at }).where("id", "=", id).execute();
    await emitSettings(tx, "credential", { id, name: credential.handle }, "revoked");
  });
}

export function listMembers(db: Db) {
  return db
    .selectFrom("member")
    .leftJoin("credential", "credential.member_id", "member.id")
    .select([
      "member.handle",
      "member.kind",
      "member.name",
      "member.scope",
      "credential.id as credential",
      "credential.name as credentialName",
      "credential.revoked_at as revokedAt",
      "credential.last_used_at as lastUsedAt",
    ])
    .orderBy("member.created_at")
    .orderBy("credential.created_at")
    .execute();
}

const findMember = (db: Db, handle: string) =>
  db.selectFrom("member").selectAll().where("handle", "=", handle).executeTakeFirst();

async function requireHandle(db: Db, handle: string) {
  const member = await findMember(db, handle);
  if (!member) throw new Error(tr(`没有成员 @${handle}`, `No member @${handle}`));
  return member;
}

async function issue(tx: Tx, memberId: string, name: string): Promise<IssuedCredential> {
  const { credential, token } = await issueCredential(tx.db, memberId, name, tx.at);
  return { id: credential.id, token };
}

const automatic = <T>(db: Db, run: (tx: Tx) => Promise<T>) =>
  db.transaction().execute(async (trx) => run(await Tx.automatic(trx, new Date())));
