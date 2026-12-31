import type { OperationOutput } from "../../contract/index.ts";
import { SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import { hashToken, newToken } from "../credentials.ts";
import { required } from "../lookup.ts";
import { inviteTeams, loadInvites } from "../read/invite.ts";
import { findTeam } from "../refs.ts";
import { newId, type Tx } from "../tx.ts";
import type { Handlers } from "./shared/handlers.ts";
import { inviteName, joinTeams, requireInvite, withoutPath } from "./shared/invite.ts";
import { emitSettings } from "./shared/settings.ts";

const INVITE_MS = 7 * 24 * 60 * 60 * 1000;

const requireAdmin = (tx: Tx) =>
  tx.requireAdmin(tr("只有管理员能邀请成员", "Only an admin can invite people"));

export const inviteOps: Handlers<"invite.create" | "invite.revoke" | "invite.accept"> = {
  async "invite.create"(tx, args) {
    requireAdmin(tx);
    const id = newId("inv");
    const token = newToken("inv");
    const teams = new Map<string, string>();
    for (const ref of args.teams) {
      const team = await findTeam(tx.db, ref);
      teams.set(team.id, team.name);
    }
    await tx.db
      .insertInto("invite")
      .values({
        id,
        token_hash: hashToken(token),
        created_by: tx.member.id,
        created_at: tx.at,
        expires_at: new Date(tx.now.getTime() + INVITE_MS).toISOString(),
      })
      .execute();
    for (const team_id of teams.keys())
      await tx.db.insertInto("invite_team").values({ invite_id: id, team_id }).execute();
    const name = inviteName(await inviteTeams(tx.db, id));
    await emitSettings(tx, "invite", { id, name }, "created");
    return {
      data: async (): Promise<OperationOutput<"invite.create">> => ({
        invite: required(new Map((await loadInvites(tx.db, tx.at)).map((i) => [i.id, i])), id),
        path: `/join#${token}`,
      }),
      stored: withoutPath,
    };
  },

  async "invite.revoke"(tx, args) {
    requireAdmin(tx);
    const invite = await tx.db
      .selectFrom("invite")
      .select(["id", "revoked_at"])
      .where("id", "=", args.invite)
      .executeTakeFirst();
    if (!invite)
      throw new SignalError("not_found", tr("邀请不存在", "Invite not found"), {
        ref: args.invite,
      });
    if (!invite.revoked_at) {
      await tx.db
        .updateTable("invite")
        .set({ revoked_at: tx.at })
        .where("id", "=", invite.id)
        .execute();
      const name = inviteName(await inviteTeams(tx.db, invite.id));
      await emitSettings(tx, "invite", { id: invite.id, name }, "revoked");
    }
    return { data: async () => ({ id: invite.id }) };
  },

  async "invite.accept"(tx, args) {
    tx.requireHuman(tr("邀请只供人使用", "Invites are for humans only"));
    const invite = await requireInvite(tx.db, args.token, tx.at);
    const teams = await inviteTeams(tx.db, invite.id);
    await joinTeams(tx, teams);
    return { data: async () => ({ teams }) };
  },
};
