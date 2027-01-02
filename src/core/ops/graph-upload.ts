import type { Actor } from "../../contract/index.ts";
import type { Db } from "../../db/open.ts";
import { hashToken, newToken } from "../credentials.ts";
import type { Tx } from "../tx.ts";
import { openGraph } from "./shared/graph.ts";
import type { Handlers } from "./shared/handlers.ts";

/** 经网址写入图谱：数据从文件直接传来，不经过 Agent 的上下文。 */

const VALID_MS = 60 * 60 * 1000;
export const UPLOAD_PATH = "/graph-import/";

export const graphUploadOps: Handlers<"graph.import"> = {
  async "graph.import"(tx: Tx, args) {
    const graph = await openGraph(tx, args.graph);
    const token = newToken("gim");
    const expiresAt = new Date(tx.now.getTime() + VALID_MS).toISOString();
    await tx.db.deleteFrom("graph_upload").where("expires_at", "<", tx.at).execute();
    await tx.db
      .insertInto("graph_upload")
      .values({
        token_hash: hashToken(token),
        graph_id: graph.id,
        member_id: tx.member.id,
        credential_id: tx.credentialId,
        session_key: tx.session.key,
        expires_at: expiresAt,
      })
      .execute();
    return {
      data: async () => ({ url: `${tx.origin}${UPLOAD_PATH}${token}`, expiresAt }),
      stored: (data) => ({ ...data, url: "" }),
    };
  },
};

/** 网址对应的图谱和身份，过期或不存在时为空。 */
export async function findUpload(
  db: Db,
  token: string,
  now: Date,
): Promise<{ graph: string; actor: Actor } | null> {
  const row = await db
    .selectFrom("graph_upload")
    .selectAll()
    .where("token_hash", "=", hashToken(token))
    .where("expires_at", ">", now.toISOString())
    .executeTakeFirst();
  if (!row) return null;
  return {
    graph: row.graph_id,
    actor: {
      memberId: row.member_id,
      session: { key: row.session_key },
      credentialId: row.credential_id ?? undefined,
    },
  };
}
