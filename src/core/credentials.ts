import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { ExpressionBuilder } from "kysely";
import { type Caller, type MemberKind, SignalError } from "../contract/index.ts";
import { tr } from "../contract/locale.ts";
import type { Db } from "../db/open.ts";
import type { Database } from "../db/schema.ts";
import type { Row } from "./tx.ts";

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
export const newToken = (prefix: string) => `${prefix}_${randomBytes(32).toString("base64url")}`;

/** 库中只存哈希，令牌只在此时可见。给出到期时间的是密码登录。 */
export async function issueCredential(
  db: Db,
  memberId: string,
  name: string,
  at: string,
  expiresAt: string | null = null,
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

/** 令牌错误、过期或已撤销时返回空。 */
export async function verifyToken(db: Db, token: string): Promise<Identity | null> {
  const member = await db
    .selectFrom("credential")
    .innerJoin("member", "member.id", "credential.member_id")
    .select(["member.id as memberId", "member.kind"])
    .select(["credential.id as credentialId", "credential.login"])
    .where("credential.token_hash", "=", hashToken(token))
    .where("credential.revoked_at", "is", null)
    .where(notExpired)
    .executeTakeFirst();
  return member ?? null;
}

export async function requireCredential(db: Db, id: string) {
  const valid = await db
    .selectFrom("credential")
    .select("id")
    .where("id", "=", id)
    .where("revoked_at", "is", null)
    .where(notExpired)
    .executeTakeFirst();
  if (!valid)
    throw new SignalError("not_allowed", tr("凭据已撤销", "The credential has been revoked"));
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

/** 以下供命令行使用：还没有成员时没有操作者，因此不经 execute，也不写事件。能用服务器命令行的人都可信，建立的人即管理员。 */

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
  return db.transaction().execute(async (trx) => {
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
        created_at: new Date().toISOString(),
        admin: Number(kind === "human"),
      })
      .execute();
    return issue(trx, id, "default");
  });
}

/** 修改显示名或工作范围。handle 和身份类型不能改。 */
export async function updateMember(
  db: Db,
  handle: string,
  changes: { name?: string; scope?: string },
): Promise<void> {
  const member = await findMember(db, handle);
  if (!member) throw new Error(tr(`没有成员 @${handle}`, `No member @${handle}`));
  await db.updateTable("member").set(changes).where("id", "=", member.id).execute();
}

export async function createCredential(
  db: Db,
  handle: string,
  name: string,
): Promise<IssuedCredential> {
  const member = await findMember(db, handle);
  if (!member) throw new Error(tr(`没有成员 @${handle}`, `No member @${handle}`));
  if (member.disabled_at) throw new Error(tr(`@${handle} 已停用`, `@${handle} is disabled`));
  return issue(db, member.id, name);
}

export async function revokeCredential(db: Db, id: string): Promise<void> {
  const result = await db
    .updateTable("credential")
    .set({ revoked_at: new Date().toISOString() })
    .where("id", "=", id)
    .where("revoked_at", "is", null)
    .executeTakeFirst();
  if (result.numUpdatedRows === 0n)
    throw new Error(tr(`没有可撤销的凭据 ${id}`, `No credential to revoke: ${id}`));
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
    ])
    .orderBy("member.created_at")
    .orderBy("credential.created_at")
    .execute();
}

const findMember = (db: Db, handle: string) =>
  db
    .selectFrom("member")
    .select(["id", "disabled_at"])
    .where("handle", "=", handle)
    .executeTakeFirst();

async function issue(db: Db, memberId: string, name: string): Promise<IssuedCredential> {
  const { credential, token } = await issueCredential(db, memberId, name, new Date().toISOString());
  return { id: credential.id, token };
}
