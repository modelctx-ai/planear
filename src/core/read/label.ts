import type { Label, LabelRef } from "../../contract/index.ts";
import type { Db } from "../../db/open.ts";
import { required } from "../lookup.ts";
import type { Readers } from "./context.ts";

export async function loadLabels(db: Db, ids?: string[]): Promise<LabelRef[]> {
  if (ids && !ids.length) return [];
  const rows = await db
    .selectFrom("label")
    .leftJoin("label_group", "label_group.id", "label.group_id")
    .select(["label.id", "label.name", "label.color", "label.disabled", "label.group_id"])
    .select(["label_group.name as group_name", "label_group.exclusive"])
    .$if(ids !== undefined, (q) => q.where("label.id", "in", ids ?? []))
    .orderBy("label_group.name")
    .orderBy("label.name")
    .execute();
  return rows.map((l) => ({
    id: l.id,
    name: l.name,
    color: l.color,
    disabled: l.disabled === 1,
    group: l.group_id
      ? { id: l.group_id, name: l.group_name ?? "", exclusive: l.exclusive === 1 }
      : null,
  }));
}

/** 标签词表，含说明。 */
export async function loadVocabulary(db: Db, id?: string): Promise<Label[]> {
  const rows = await db
    .selectFrom("label")
    .select(["id", "description"])
    .$if(id !== undefined, (q) => q.where("id", "=", id ?? ""))
    .execute();
  const descriptions = new Map(rows.map((l) => [l.id, l.description]));
  const labels = await loadLabels(db, [...descriptions.keys()]);
  return labels.map((l) => ({ ...l, description: required(descriptions, l.id) }));
}

export const labelReaders: Readers<"label.list" | "label_group.list"> = {
  "label.list": ({ db }) => loadVocabulary(db),

  "label_group.list": async ({ db }) => {
    const rows = await db.selectFrom("label_group").selectAll().orderBy("name").execute();
    return rows.map((g) => ({ ...g, exclusive: g.exclusive === 1 }));
  },
};
