import type { IssueRef } from "../../contract/index.ts";
import type { Db } from "../../db/open.ts";
import { unique } from "../lookup.ts";

export async function loadIssueRefs(db: Db, ids: (string | null)[]): Promise<IssueRef[]> {
  const wanted = unique(ids);
  if (!wanted.length) return [];
  const rows = await db
    .selectFrom("issue")
    .innerJoin("status", "status.id", "issue.status_id")
    .innerJoin("project", "project.id", "issue.project_id")
    .select(["issue.id", "issue.number", "issue.title", "project.key", "status.phase"])
    .where("issue.id", "in", wanted)
    .orderBy("project.key")
    .orderBy("issue.number")
    .execute();
  return rows.map((i) => ({
    id: i.id,
    identifier: `${i.key}-${i.number}`,
    title: i.title,
    phase: i.phase,
  }));
}

/** 从直接父项向上走到顶层，返回时最上层在前。 */
export async function loadAncestors(db: Db, parentId: string | null): Promise<IssueRef[]> {
  const path: IssueRef[] = [];
  for (let id = parentId; id; ) {
    path.unshift(...(await loadIssueRefs(db, [id])));
    const row = await db
      .selectFrom("issue")
      .select("parent_id")
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
    id = row.parent_id;
  }
  return path;
}
