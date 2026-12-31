import { SignalError, type TeamRef } from "../../../contract/index.ts";
import { tr } from "../../../contract/locale.ts";
import type { Db } from "../../../db/open.ts";
import { hashToken } from "../../credentials.ts";
import type { Row, Tx } from "../../tx.ts";
import { emitSettings } from "./settings.ts";

/** 幂等记录不保存链接。 */
export const withoutPath = <T extends { path: string | null }>(data: T): T => ({
  ...data,
  path: null,
});

export const inviteName = (teams: TeamRef[]) =>
  teams.map((team) => team.name).join(tr("、", ", ")) || tr("工作空间", "Workspace");

/** 链接错误、过期和已撤销不作区分。 */
export async function requireInvite(db: Db, token: string, at: string): Promise<Row<"invite">> {
  const invite = await db
    .selectFrom("invite")
    .selectAll()
    .where("token_hash", "=", hashToken(token))
    .where("revoked_at", "is", null)
    .where("expires_at", ">", at)
    .executeTakeFirst();
  if (!invite)
    throw new SignalError(
      "not_found",
      tr("邀请链接无效或已过期", "This invite link is invalid or has expired"),
    );
  return invite;
}

/** 让当前成员加入邀请所带的团队，已在其中的跳过。 */
export async function joinTeams(tx: Tx, teams: TeamRef[]) {
  for (const team of teams) {
    const rows = await tx.db
      .selectFrom("team_member")
      .select("member_id")
      .where("team_id", "=", team.id)
      .execute();
    const before = rows.map((row) => row.member_id);
    if (before.includes(tx.member.id)) continue;
    await tx.db
      .insertInto("team_member")
      .values({ team_id: team.id, member_id: tx.member.id })
      .execute();
    const members: [string[], string[]] = [before, [...before, tx.member.id]];
    await emitSettings(tx, "team", team, "edited", { members });
  }
}

/** 作废某人生成的邀请和重设密码链接。 */
export async function withdrawLinks(tx: Tx, memberId: string) {
  await tx.db
    .updateTable("invite")
    .set({ revoked_at: tx.at })
    .where("created_by", "=", memberId)
    .where("revoked_at", "is", null)
    .execute();
  await tx.db.deleteFrom("password_reset").where("created_by", "=", memberId).execute();
}
