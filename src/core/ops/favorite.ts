import type { FavoriteKind } from "../../contract/index.ts";
import { SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import { findDocument } from "../read/document.ts";
import { loadFavorites } from "../read/favorite.ts";
import { readProjectView } from "../read/project-view.ts";
import { readView } from "../read/view.ts";
import { findCycle, findIssue, findProject, findTeam } from "../refs.ts";
import type { Tx } from "../tx.ts";
import type { Handlers } from "./shared/handlers.ts";

const finders: Record<FavoriteKind, (tx: Tx, ref: string) => Promise<{ id: string }>> = {
  issue: (tx, ref) => findIssue(tx.db, ref),
  project: (tx, ref) => findProject(tx.db, ref),
  view: (tx, ref) => readView(tx.db, ref, tx.member.id),
  project_view: (tx, ref) => readProjectView(tx.db, ref, tx.member.id),
  document: (tx, ref) => findDocument(tx.db, ref),
  cycle: (tx, ref) => findCycle(tx.db, null, ref),
  team: (tx, ref) => findTeam(tx.db, ref),
};

async function resolve(tx: Tx, { kind, id }: { kind: FavoriteKind; id: string }) {
  return { kind, target_id: (await finders[kind](tx, id)).id };
}
type Target = Awaited<ReturnType<typeof resolve>>;

const mine = (tx: Tx) =>
  tx.db
    .selectFrom("favorite")
    .select(["kind", "target_id", "position"])
    .where("member_id", "=", tx.member.id)
    .orderBy("position")
    .execute();

export const favoriteOps: Handlers<"favorite.set" | "favorite.move"> = {
  async "favorite.set"(tx, args) {
    const target = await resolve(tx, args);
    if (args.favorite) {
      const last = (await mine(tx)).at(-1)?.position ?? 0;
      await tx.db
        .insertInto("favorite")
        .values({ ...target, member_id: tx.member.id, position: last + 1 })
        .onConflict((c) => c.doNothing())
        .execute();
    } else {
      await tx.db
        .deleteFrom("favorite")
        .where("member_id", "=", tx.member.id)
        .where("kind", "=", target.kind)
        .where("target_id", "=", target.target_id)
        .execute();
    }
    return { data: async () => ({ favorite: args.favorite }) };
  },

  async "favorite.move"(tx, args) {
    const target = await resolve(tx, args);
    const before = args.before && (await resolve(tx, args.before));
    const rows = await mine(tx);
    const indexOf = (list: Target[], { kind, target_id }: Target) => {
      const index = list.findIndex((row) => row.kind === kind && row.target_id === target_id);
      if (index < 0)
        throw new SignalError("not_found", tr("没有收藏它", "It is not a favorite"), {
          ref: target_id,
        });
      return index;
    };
    const [moved] = rows.splice(indexOf(rows, target), 1);
    // 排到自己之前等于不动。
    const still = before?.kind === target.kind && before.target_id === target.target_id;
    if (moved && !still) {
      rows.splice(before ? indexOf(rows, before) : rows.length, 0, moved);
      for (const [index, row] of rows.entries())
        await tx.db
          .updateTable("favorite")
          .set({ position: index + 1 })
          .where("member_id", "=", tx.member.id)
          .where("kind", "=", row.kind)
          .where("target_id", "=", row.target_id)
          .execute();
    }
    return { data: async () => ({ favorites: await loadFavorites(tx.db, tx.member.id) }) };
  },
};
