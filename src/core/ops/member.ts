import { randomUUID } from "node:crypto";
import type { OperationOutput } from "../../contract/index.ts";
import { SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import { issueCredential } from "../credentials.ts";
import { toCredential, toMemberProfile } from "../read/member.ts";
import { findActiveMember, findMember } from "../refs.ts";
import type { Tx } from "../tx.ts";
import type { Handlers } from "./shared/handlers.ts";
import { diff, emitSettings } from "./shared/settings.ts";

const requireHuman = (tx: Tx) =>
  tx.requireHuman(tr("只有人能管理成员和凭据", "Only a human can manage members and credentials"));

const memberOf = async (tx: Tx, id: string) =>
  toMemberProfile(
    await tx.db.selectFrom("member").selectAll().where("id", "=", id).executeTakeFirstOrThrow(),
  );

/** 幂等记录不保存令牌。 */
const withoutToken = <T extends { token: string | null }>(data: T): T => ({ ...data, token: null });

export const memberOps: Handlers<
  "member.create" | "member.update" | "credential.create" | "credential.revoke"
> = {
  async "member.create"(tx, args) {
    requireHuman(tx);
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
    const { credential, token } = await issueCredential(tx.db, id, "default", tx.at);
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
    if (args.disabled && member.id === tx.member.id) {
      throw new SignalError("not_allowed", tr("不能停用自己", "You cannot disable yourself"));
    }
    const disabled = args.disabled ?? member.disabled_at !== null;
    const before = {
      name: member.name,
      scope: member.scope,
      disabled: member.disabled_at !== null,
    };
    const next = { name: args.name ?? member.name, scope: args.scope ?? member.scope };
    await tx.db
      .updateTable("member")
      .set({
        ...next,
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
    }
    const changes = diff(before, { ...next, disabled });
    await emitSettings(tx, "member", { id: member.id, name: next.name }, "edited", changes);
    return { data: async () => ({ member: await memberOf(tx, member.id) }) };
  },

  async "credential.create"(tx, args) {
    requireHuman(tx);
    const member = await findActiveMember(tx.db, args.member, tx.member);
    const { credential, token } = await issueCredential(tx.db, member.id, args.name, tx.at);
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
      .select("member.handle")
      .where("credential.id", "=", args.credential)
      .executeTakeFirst();
    if (!row)
      throw new SignalError("not_found", tr("凭据不存在", "Credential not found"), {
        ref: args.credential,
      });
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
