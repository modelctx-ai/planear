import { type Invite, SignalError, type TeamRef } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import type { Db } from "../../db/open.ts";
import { required } from "../lookup.ts";
import type { Readers } from "./context.ts";
import { membersById } from "./member.ts";

export const inviteTeams = (db: Db, id: string): Promise<TeamRef[]> =>
  db
    .selectFrom("invite_team")
    .innerJoin("team", "team.id", "invite_team.team_id")
    .select(["team.id", "team.key", "team.name", "team.icon", "team.color"])
    .where("invite_team.invite_id", "=", id)
    .orderBy("team.key")
    .execute();

/** 仍有效的邀请，新的在前。 */
export async function loadInvites(db: Db, at: string): Promise<Invite[]> {
  const rows = await db
    .selectFrom("invite")
    .selectAll()
    .where("revoked_at", "is", null)
    .where("expires_at", ">", at)
    .orderBy("created_at", "desc")
    .execute();
  const members = await membersById(
    db,
    rows.map((row) => row.created_by),
  );
  return Promise.all(
    rows.map(async (row) => ({
      id: row.id,
      teams: await inviteTeams(db, row.id),
      createdBy: required(members, row.created_by),
      createdAt: row.created_at,
      expiresAt: row.expires_at,
    })),
  );
}

export const inviteReaders: Readers<"invite.list"> = {
  "invite.list": async ({ db, me, now }) => {
    const message = tr("只有管理员能查看邀请", "Only an admin can view invites");
    if (me.kind !== "human") throw new SignalError("human_required", message);
    if (!me.admin) throw new SignalError("not_allowed", message);
    return loadInvites(db, now.toISOString());
  },
};
