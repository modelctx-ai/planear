import { randomUUID } from "node:crypto";
import type { OperationOutput } from "../../contract/index.ts";
import { SignalError } from "../../contract/index.ts";
import { issueCredential } from "../credentials.ts";
import { toCredential } from "../people.ts";
import { toMemberProfile } from "../read.ts";
import { findActiveMember, findMember } from "../refs.ts";
import type { Tx } from "../tx.ts";
import type { Handlers } from "./shared.ts";

const requireHuman = (tx: Tx) => tx.requireHuman("只有人能管理成员和凭据");

const memberOf = async (tx: Tx, id: string) =>
  toMemberProfile(
    await tx.db.selectFrom("member").selectAll().where("id", "=", id).executeTakeFirstOrThrow(),
  );

/** 幂等记录不保存令牌。 */
const withoutToken = <T extends { token: string | null }>(data: T): T => ({ ...data, token: null });

export const peopleOps: Handlers<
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
      throw new SignalError("invalid_input", `@${args.handle} 已存在`, { refs: [existing.id] });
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
      throw new SignalError("not_allowed", "不能停用自己");
    }
    const disabled = args.disabled ?? member.disabled_at !== null;
    await tx.db
      .updateTable("member")
      .set({
        name: args.name ?? member.name,
        scope: args.scope ?? member.scope,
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
    return { data: async () => ({ member: await memberOf(tx, member.id) }) };
  },

  async "credential.create"(tx, args) {
    requireHuman(tx);
    const member = await findActiveMember(tx.db, args.member, tx.member);
    const { credential, token } = await issueCredential(tx.db, member.id, args.name, tx.at);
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
      .updateTable("credential")
      .set((eb) => ({ revoked_at: eb.fn.coalesce("revoked_at", eb.val(tx.at)) }))
      .where("id", "=", args.credential)
      .returningAll()
      .executeTakeFirst();
    if (!row) throw new SignalError("not_found", "凭据不存在", { ref: args.credential });
    return { data: async () => ({ credential: toCredential(row) }) };
  },
};
