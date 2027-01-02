import { randomUUID } from "node:crypto";
import type { OperationOutput } from "../../contract/index.ts";
import { invalidInput, SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import { hashToken, issueCredential, newToken } from "../credentials.ts";
import { adminRequired, manages, toCredential, toMemberProfile } from "../read/member.ts";
import { findActiveMember, findIssue, findMember } from "../refs.ts";
import type { Row, Tx } from "../tx.ts";
import { revokeClaim } from "./shared/claim.ts";
import type { Handlers } from "./shared/handlers.ts";
import { withdrawLinks, withoutPath } from "./shared/invite.ts";
import { diff, emitSettings } from "./shared/settings.ts";

const requireHuman = (tx: Tx) =>
  tx.requireHuman(tr("只有人能管理成员和凭据", "Only a human can manage members and credentials"));
function requireManager(tx: Tx, target: Row<"member">) {
  requireHuman(tx);
  if (!manages(tx.member, target)) throw adminRequired();
}

const memberOf = async (tx: Tx, id: string) =>
  toMemberProfile(
    await tx.db.selectFrom("member").selectAll().where("id", "=", id).executeTakeFirstOrThrow(),
  );

/** 幂等记录不保存令牌。 */
const withoutToken = <T extends { token: string | null }>(data: T): T => ({ ...data, token: null });

const RESET_MS = 24 * 60 * 60 * 1000;

async function requireOtherAdmin(tx: Tx) {
  const other = await tx.db
    .selectFrom("member")
    .select("id")
    .where("admin", "=", 1)
    .where("disabled_at", "is", null)
    .where("id", "!=", tx.member.id)
    .executeTakeFirst();
  if (!other)
    throw new SignalError(
      "not_allowed",
      tr("至少要有一名管理员", "There must be at least one admin"),
    );
}

/** 停用后不会再来的成员手里的事交还出去：收回领取，等其答复的提问改为未指定对象。 */
async function handOver(tx: Tx, member: Row<"member">) {
  const claims = await tx.db
    .selectFrom("claim")
    .innerJoin("session", "session.id", "claim.session_id")
    .selectAll("claim")
    .where("session.member_id", "=", member.id)
    .where("claim.ended_at", "is", null)
    .execute();
  const reason = tr(`@${member.handle} 已停用`, `@${member.handle} was disabled`);
  for (const claim of claims)
    await revokeClaim(tx, await findIssue(tx.db, claim.issue_id), claim, reason);
  await tx.db
    .updateTable("question")
    .set({ addressee_id: null })
    .where("addressee_id", "=", member.id)
    .where("state", "=", "open")
    .execute();
}

/** 撤销由某人签发的 Agent 令牌，否则停用后他接入的客户端仍能读写。 */
async function revokeIssued(tx: Tx, memberId: string) {
  const issued = await tx.db
    .selectFrom("credential")
    .innerJoin("member", "member.id", "credential.member_id")
    .select(["credential.id", "member.handle"])
    .where("credential.created_by", "=", memberId)
    .where("credential.revoked_at", "is", null)
    .where("member.kind", "=", "agent")
    .execute();
  for (const { id, handle } of issued) {
    await tx.db.updateTable("credential").set({ revoked_at: tx.at }).where("id", "=", id).execute();
    await emitSettings(tx, "credential", { id, name: handle }, "revoked");
  }
}

export const memberOps: Handlers<
  | "member.create"
  | "member.update"
  | "member.reset_password"
  | "credential.create"
  | "credential.revoke"
> = {
  async "member.create"(tx, args) {
    requireHuman(tx);
    if (args.kind === "human" && !tx.member.admin) throw adminRequired();
    const existing = await tx.db
      .selectFrom("member")
      .select("id")
      .where("handle", "=", args.handle)
      .executeTakeFirst();
    if (existing) {
      throw new SignalError(
        "invalid_input",
        tr(`@${args.handle} 已存在`, `@${args.handle} already exists`),
        { refs: [existing.id] },
      );
    }
    const id = randomUUID();
    await tx.db
      .insertInto("member")
      .values({
        id,
        handle: args.handle,
        name: args.name ?? args.handle,
        kind: args.kind,
        scope: args.scope,
        created_at: tx.at,
      })
      .execute();
    const { credential, token } = await issueCredential(tx.db, id, args.credentialName, tx.at, {
      createdBy: tx.member.id,
    });
    await emitSettings(tx, "member", { id, name: args.name ?? args.handle }, "created");
    return {
      data: async (): Promise<OperationOutput<"member.create">> => ({
        member: await memberOf(tx, id),
        credential: toCredential(credential),
        token,
      }),
      stored: withoutToken,
    };
  },

  async "member.update"(tx, args) {
    requireHuman(tx);
    const member = await findMember(tx.db, args.member, tx.member);
    requireManager(tx, member);
    if (args.admin !== undefined) {
      if (!tx.member.admin) throw adminRequired();
      if (member.kind !== "human")
        throw new SignalError(
          "invalid_input",
          tr("Agent 不能是管理员", "An agent cannot be an admin"),
        );
    }
    if (args.disabled && member.id === tx.member.id) {
      throw new SignalError("not_allowed", tr("不能停用自己", "You cannot disable yourself"));
    }
    if (args.revokeIssued && !args.disabled)
      throw invalidInput([
        {
          path: "revokeIssued",
          message: tr("只在停用时可用", "Only available when disabling"),
        },
      ]);
    const disabled = args.disabled ?? member.disabled_at !== null;
    const before = {
      name: member.name,
      scope: member.scope,
      disabled: member.disabled_at !== null,
      admin: Boolean(member.admin),
    };
    const next = { name: args.name ?? member.name, scope: args.scope ?? member.scope };
    const admin = args.admin ?? before.admin;
    // 停用不了自己，因此只有取消自己的管理员身份会让管理员一个不剩。
    if (before.admin && !admin && member.id === tx.member.id) await requireOtherAdmin(tx);
    await tx.db
      .updateTable("member")
      .set({
        ...next,
        admin: Number(admin),
        disabled_at: disabled ? (member.disabled_at ?? tx.at) : null,
      })
      .where("id", "=", member.id)
      .execute();
    if (disabled) {
      await tx.db
        .updateTable("credential")
        .set({ revoked_at: tx.at })
        .where("member_id", "=", member.id)
        .where("revoked_at", "is", null)
        .execute();
      await tx.db.deleteFrom("password_reset").where("member_id", "=", member.id).execute();
    }
    if (disabled || !admin) await withdrawLinks(tx, member.id);
    const changes = diff(before, { ...next, disabled, admin });
    await emitSettings(tx, "member", { id: member.id, name: next.name }, "edited", changes);
    if (disabled && !before.disabled) await handOver(tx, member);
    if (args.revokeIssued) await revokeIssued(tx, member.id);
    return { data: async () => ({ member: await memberOf(tx, member.id) }) };
  },

  async "member.reset_password"(tx, args) {
    tx.requireAdmin(
      tr("只有管理员能生成重设密码的链接", "Only an admin can create a password reset link"),
    );
    const member = await findActiveMember(tx.db, args.member, tx.member);
    if (member.kind !== "human")
      throw new SignalError("invalid_input", tr("Agent 没有密码", "Agents have no password"));
    const token = newToken("rst");
    const link = {
      token_hash: hashToken(token),
      created_by: tx.member.id,
      expires_at: new Date(tx.now.getTime() + RESET_MS).toISOString(),
    };
    await tx.db
      .insertInto("password_reset")
      .values({ member_id: member.id, ...link })
      .onConflict((c) => c.column("member_id").doUpdateSet(link))
      .execute();
    await emitSettings(tx, "password_link", { id: member.id, name: member.handle }, "created");
    return {
      data: async (): Promise<OperationOutput<"member.reset_password">> => ({
        path: `/reset#${token}`,
        expiresAt: link.expires_at,
      }),
      stored: withoutPath,
    };
  },

  async "credential.create"(tx, args) {
    const member = await findActiveMember(tx.db, args.member, tx.member);
    requireManager(tx, member);
    const { credential, token } = await issueCredential(tx.db, member.id, args.name, tx.at, {
      createdBy: tx.member.id,
    });
    const named = { id: credential.id, name: member.handle };
    await emitSettings(tx, "credential", named, "created");
    return {
      data: async (): Promise<OperationOutput<"credential.create">> => ({
        credential: toCredential(credential),
        token,
      }),
      stored: withoutToken,
    };
  },

  async "credential.revoke"(tx, args) {
    requireHuman(tx);
    const row = await tx.db
      .selectFrom("credential")
      .innerJoin("member", "member.id", "credential.member_id")
      .selectAll("credential")
      .select(["member.handle", "member.kind"])
      .where("credential.id", "=", args.credential)
      .executeTakeFirst();
    if (!row)
      throw new SignalError("not_found", tr("凭据不存在", "Credential not found"), {
        ref: args.credential,
      });
    if (!tx.member.admin && row.kind === "human" && row.member_id !== tx.member.id)
      throw adminRequired();
    if (!row.revoked_at) {
      row.revoked_at = tx.at;
      await tx.db
        .updateTable("credential")
        .set({ revoked_at: tx.at })
        .where("id", "=", row.id)
        .execute();
      await emitSettings(tx, "credential", { id: row.id, name: row.handle }, "revoked");
    }
    return { data: async () => ({ credential: toCredential(row) }) };
  },
};
