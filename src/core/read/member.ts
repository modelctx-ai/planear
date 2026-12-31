import {
  type Credential,
  type Member,
  type MemberRef,
  type SessionRef,
  SignalError,
} from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import type { Db } from "../../db/open.ts";
import { required, unique } from "../lookup.ts";
import { findMember } from "../refs.ts";
import type { Row } from "../tx.ts";
import type { Readers } from "./context.ts";

export const toMember = (m: Row<"member">): MemberRef => ({
  id: m.id,
  handle: m.handle,
  name: m.name,
  kind: m.kind,
});

export const toMemberProfile = (m: Row<"member">): Member => ({
  ...toMember(m),
  scope: m.scope,
  disabled: m.disabled_at !== null,
});

export async function membersById(db: Db, ids: (string | null)[]): Promise<Map<string, MemberRef>> {
  const wanted = unique(ids);
  if (!wanted.length) return new Map();
  const rows = await db.selectFrom("member").selectAll().where("id", "in", wanted).execute();
  return new Map(rows.map((m) => [m.id, toMember(m)]));
}

export async function sessionsById(
  db: Db,
  ids: (string | null)[],
): Promise<Map<string, SessionRef>> {
  const wanted = unique(ids);
  if (!wanted.length) return new Map();
  const rows = await db.selectFrom("session").selectAll().where("id", "in", wanted).execute();
  const members = await membersById(
    db,
    rows.map((s) => s.member_id),
  );
  return new Map(
    rows.map((s) => [
      s.id,
      { id: s.id, key: s.key, name: s.name, member: required(members, s.member_id) },
    ]),
  );
}

export const toCredential = (row: Row<"credential">): Credential => ({
  id: row.id,
  memberId: row.member_id,
  name: row.name,
  createdAt: row.created_at,
  revokedAt: row.revoked_at,
});

export const memberReaders: Readers<"member.me" | "member.list" | "credential.list"> = {
  "member.me": async ({ me }) => toMemberProfile(me),

  "member.list": async ({ db }) =>
    (await db.selectFrom("member").selectAll().orderBy("handle").execute()).map(toMemberProfile),

  "credential.list": async ({ db, me }, args) => {
    if (me.kind !== "human")
      throw new SignalError(
        "human_required",
        tr("只有人能查看凭据", "Only a human can view credentials"),
      );
    const member = args.member ? await findMember(db, args.member, me) : null;
    const rows = await db
      .selectFrom("credential")
      .selectAll()
      .$if(member !== null, (q) => q.where("member_id", "=", member?.id ?? ""))
      .orderBy("created_at")
      .execute();
    return rows.map(toCredential);
  },
};
