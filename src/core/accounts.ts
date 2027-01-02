import { randomUUID } from "node:crypto";
import {
  type InvitePreview,
  LinkToken,
  type MemberRef,
  PasswordChange,
  type PasswordLogin,
  PasswordReset,
  Registration,
  SignalError,
} from "../contract/index.ts";
import { tr } from "../contract/locale.ts";
import type { Db } from "../db/open.ts";
import { hashToken, issueCredential } from "./credentials.ts";
import { parse } from "./input.ts";
import { joinTeams, requireInvite } from "./ops/shared/invite.ts";
import { emitSettings } from "./ops/shared/settings.ts";
import { hashPassword, verifyPassword } from "./password.ts";
import { inviteTeams } from "./read/invite.ts";
import { toMember } from "./read/member.ts";
import { readWorkspace } from "./read/workspace.ts";
import { Tx } from "./tx.ts";

/**
 * 注册、登录与密码，说明见 docs/design/accounts.md。调用者还没有身份，或参数含密码，因此不经 execute。
 * 计算密码哈希要几百毫秒，都放在写事务之外，事务内再核对一次前提。
 */

const LOGIN_MS = 90 * 24 * 60 * 60 * 1000;

export interface Login {
  /** 只在此时可见，放进网页的 Cookie。 */
  token: string;
  expiresAt: Date;
}

/** device 是登录所用的浏览器，供本人辨认。 */
async function openLogin(db: Db, memberId: string, device: string, now: Date): Promise<Login> {
  const at = now.toISOString();
  await db
    .deleteFrom("credential")
    .where("member_id", "=", memberId)
    .where("login", "=", 1)
    .where((eb) => eb.or([eb("expires_at", "<=", at), eb("revoked_at", "is not", null)]))
    .execute();
  const expiresAt = new Date(now.getTime() + LOGIN_MS);
  const { token } = await issueCredential(db, memberId, device, at, {
    expiresAt: expiresAt.toISOString(),
  });
  return { token, expiresAt };
}

async function savePassword(db: Db, memberId: string, hash: string, at: string) {
  await db
    .insertInto("password")
    .values({ member_id: memberId, hash, updated_at: at })
    .onConflict((c) => c.column("member_id").doUpdateSet({ hash, updated_at: at }))
    .execute();
}

const closeLogins = (db: Db, memberId: string, except = "") =>
  db
    .deleteFrom("credential")
    .where("member_id", "=", memberId)
    .where("login", "=", 1)
    .where("id", "!=", except)
    .execute();

export async function previewInvite(db: Db, input: unknown): Promise<InvitePreview> {
  const { token } = parse<{ token: string }>(LinkToken, input);
  const invite = await requireInvite(db, token, new Date().toISOString());
  const teams = await inviteTeams(db, invite.id);
  return {
    workspace: (await readWorkspace(db)).name,
    teams: teams.map(({ key, name }) => ({ key, name })),
  };
}

export async function register(db: Db, input: unknown, device: string): Promise<Login> {
  const { token, handle, name, password } = parse<Registration>(Registration, input);
  const now = new Date();
  const at = now.toISOString();
  await requireInvite(db, token, at);
  const hash = await hashPassword(password);
  return db.transaction().execute(async (trx) => {
    const invite = await requireInvite(trx, token, at);
    const taken = await trx
      .selectFrom("member")
      .select("id")
      .where("handle", "=", handle)
      .executeTakeFirst();
    if (taken)
      throw new SignalError(
        "invalid_input",
        tr(`登录名 ${handle} 已被使用`, `The username ${handle} is taken`),
      );
    const id = randomUUID();
    await trx
      .insertInto("member")
      .values({ id, handle, name, kind: "human", created_at: at })
      .execute();
    await savePassword(trx, id, hash, at);
    const tx = await Tx.begin(trx, { memberId: id, session: { key: "web" } }, now);
    await emitSettings(tx, "member", { id, name }, "created");
    await joinTeams(tx, await inviteTeams(trx, invite.id));
    await tx.finish();
    return openLogin(trx, id, device, now);
  });
}

const passwordOf = (db: Db, memberId: string) =>
  db.selectFrom("password").select("hash").where("member_id", "=", memberId).executeTakeFirst();

/** 登录名或密码不对、已停用时返回空，不说明是哪一种。 */
export async function logIn(
  db: Db,
  { handle, password }: PasswordLogin,
  device: string,
): Promise<Login | null> {
  const member = await db
    .selectFrom("member")
    .innerJoin("password", "password.member_id", "member.id")
    .select(["member.id", "password.hash"])
    .where("member.handle", "=", handle)
    .where("member.disabled_at", "is", null)
    .executeTakeFirst();
  if (!(await verifyPassword(password, member?.hash)) || !member) return null;
  return db.transaction().execute(async (trx) => {
    // 校验期间可能已停用或改了密码。
    const valid = await trx
      .selectFrom("member")
      .innerJoin("password", "password.member_id", "member.id")
      .select("member.id")
      .where("member.id", "=", member.id)
      .where("member.disabled_at", "is", null)
      .where("password.hash", "=", member.hash)
      .executeTakeFirst();
    return valid ? openLogin(trx, member.id, device, new Date()) : null;
  });
}

/** 退出时一并作废这次登录。令牌不受影响。 */
export const logOut = (db: Db, token: string) =>
  db
    .deleteFrom("credential")
    .where("token_hash", "=", hashToken(token))
    .where("login", "=", 1)
    .execute();

/** 重设密码的链接属于谁。 */
export async function findReset(db: Db, input: unknown): Promise<MemberRef> {
  const { token } = parse<{ token: string }>(LinkToken, input);
  const member = await db
    .selectFrom("password_reset")
    .innerJoin("member", "member.id", "password_reset.member_id")
    .selectAll("member")
    .where("password_reset.token_hash", "=", hashToken(token))
    .where("password_reset.expires_at", ">", new Date().toISOString())
    .executeTakeFirst();
  if (!member)
    throw new SignalError(
      "not_found",
      tr("重设密码的链接无效或已过期", "This password reset link is invalid or has expired"),
    );
  return toMember(member);
}

export async function resetPassword(db: Db, input: unknown, device: string): Promise<Login> {
  const { token, password } = parse<PasswordReset>(PasswordReset, input);
  await findReset(db, { token });
  const hash = await hashPassword(password);
  return db.transaction().execute(async (trx) => {
    const { id } = await findReset(trx, { token });
    const now = new Date();
    await savePassword(trx, id, hash, now.toISOString());
    await trx.deleteFrom("password_reset").where("member_id", "=", id).execute();
    await closeLogins(trx, id);
    return openLogin(trx, id, device, now);
  });
}

/** 改自己的密码，保留当前登录。当前密码不对时返回假。 */
export async function changePassword(
  db: Db,
  { memberId, credentialId }: { memberId: string; credentialId?: string | undefined },
  input: unknown,
): Promise<boolean> {
  const { current, password } = parse<PasswordChange>(PasswordChange, input);
  const previous = await passwordOf(db, memberId);
  if (previous && !(await verifyPassword(current, previous.hash))) return false;
  const hash = await hashPassword(password);
  return db.transaction().execute(async (trx) => {
    if ((await passwordOf(trx, memberId))?.hash !== previous?.hash) return false;
    await savePassword(trx, memberId, hash, new Date().toISOString());
    await closeLogins(trx, memberId, credentialId);
    return true;
  });
}
