import type { Favorite } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import type { Db } from "../../db/open.ts";
import type { Readers } from "./context.ts";
import { loadIssueRefs } from "./issue-ref.ts";
import { loadProjectViews } from "./project-view.ts";
import { allViews } from "./view.ts";

type Found = Omit<Favorite, "kind" | "id">;

const plain = { key: null, icon: null, color: null, phase: null };

/** 各类对象的取法，返回仍能打开的。 */
const loaders: Record<
  Favorite["kind"],
  (db: Db, ids: string[], memberId: string) => Promise<[string, Found][]>
> = {
  async issue(db, ids) {
    const active = await db
      .selectFrom("issue")
      .select("id")
      .where("id", "in", ids)
      .where("archived_at", "is", null)
      .execute();
    const refs = await loadIssueRefs(
      db,
      active.map((row) => row.id),
    );
    return refs.map((i) => [i.id, { ...plain, key: i.identifier, name: i.title, phase: i.phase }]);
  },
  async project(db, ids) {
    const rows = await db
      .selectFrom("project")
      .select(["id", "key", "name", "icon", "color"])
      .where("id", "in", ids)
      .where("archived_at", "is", null)
      .execute();
    return rows.map(({ id, ...row }) => [id, { ...plain, ...row }]);
  },
  async view(db, ids, memberId) {
    return (await allViews(db))
      .filter((v) => ids.includes(v.id) && (v.visibility === "shared" || v.ownerId === memberId))
      .map(({ id, name, icon, color }) => [id, { ...plain, name, icon, color }]);
  },
  async project_view(db, ids, memberId) {
    return (await loadProjectViews(db, memberId))
      .filter((v) => ids.includes(v.id))
      .map(({ id, name, icon, color }) => [id, { ...plain, name, icon, color }]);
  },
  async document(db, ids) {
    const rows = await db
      .selectFrom("document")
      .select(["id", "title"])
      .where("id", "in", ids)
      .where("archived_at", "is", null)
      .execute();
    return rows.map((row) => [row.id, { ...plain, name: row.title }]);
  },
  async cycle(db, ids) {
    const rows = await db
      .selectFrom("cycle")
      .innerJoin("team", "team.id", "cycle.team_id")
      .select(["cycle.id", "cycle.number", "cycle.name", "team.key"])
      .where("cycle.id", "in", ids)
      .execute();
    return rows.map((row) => [
      row.id,
      {
        ...plain,
        key: `${row.key}/${row.number}`,
        name: row.name ?? tr(`周期 ${row.number}`, `Cycle ${row.number}`),
      },
    ]);
  },
  async team(db, ids) {
    const rows = await db
      .selectFrom("team")
      .select(["id", "key", "name", "icon", "color"])
      .where("id", "in", ids)
      .execute();
    return rows.map(({ id, ...row }) => [id, { ...plain, ...row }]);
  },
};

export async function loadFavorites(db: Db, memberId: string): Promise<Favorite[]> {
  const rows = await db
    .selectFrom("favorite")
    .select(["kind", "target_id"])
    .where("member_id", "=", memberId)
    .orderBy("position")
    .execute();
  const found = new Map<string, Found>();
  for (const [kind, group] of Map.groupBy(rows, (row) => row.kind)) {
    const ids = group.map((row) => row.target_id);
    for (const [id, item] of await loaders[kind](db, ids, memberId)) found.set(id, item);
  }
  return rows.flatMap(({ kind, target_id: id }) => {
    const item = found.get(id);
    return item ? { kind, id, ...item } : [];
  });
}

export const favoriteReaders: Readers<"favorite.list"> = {
  "favorite.list": ({ db, me }) => loadFavorites(db, me.id),
};
