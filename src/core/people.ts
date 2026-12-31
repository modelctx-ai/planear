import type { Credential, peopleQueries } from "../contract/index.ts";
import { SignalError } from "../contract/index.ts";
import { tr } from "../contract/locale.ts";
import type { Readers } from "./readers.ts";
import { findMember } from "./refs.ts";
import type { Row } from "./tx.ts";

export const toCredential = (row: Row<"credential">): Credential => ({
  id: row.id,
  memberId: row.member_id,
  name: row.name,
  createdAt: row.created_at,
  revokedAt: row.revoked_at,
});

export const peopleReaders: Readers<keyof typeof peopleQueries> = {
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
