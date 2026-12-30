import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Db } from "../db/open.ts";
import type { Row } from "./tx.ts";

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** 库中只存哈希，令牌只在此时可见。 */
export async function issueCredential(
  db: Db,
  memberId: string,
  name: string,
  at: string,
): Promise<{ credential: Row<"credential">; token: string }> {
  const token = `sgn_${randomBytes(32).toString("base64url")}`;
  const credential = await db
    .insertInto("credential")
    .values({
      id: randomUUID(),
      member_id: memberId,
      name,
      token_hash: hashToken(token),
      created_at: at,
      revoked_at: null,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  return { credential, token };
}
