import type { FavoriteKind } from "../../../contract/index.ts";
import type { Tx } from "../../tx.ts";

/** 对象彻底删除时，一并移出所有人的收藏。 */
export const dropFavorites = (tx: Tx, kind: FavoriteKind, id: string) =>
  tx.db.deleteFrom("favorite").where("kind", "=", kind).where("target_id", "=", id).execute();
