import { type RawBuilder, type SqlBool, sql } from "kysely";
import type { Filter, FilterMatch } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import type { Db } from "../../db/open.ts";
import { build, NOT_ARCHIVED, prepareFilter, type Viewer } from "./compile.ts";

/** 逐个条件判断一条 Issue 是否命中，与 compileFilter 使用同一套条件。 */
export async function explainFilter(
  db: Db,
  filter: Filter,
  viewer: Viewer,
  issueId: string,
): Promise<FilterMatch> {
  const prepared = await prepareFilter(db, filter, viewer);
  const check = async (where: RawBuilder<SqlBool>) => {
    const row = await db
      .selectFrom("issue")
      .select(sql<number>`case when ${where} then 1 else 0 end`.as("matched"))
      .where("issue.id", "=", issueId)
      .executeTakeFirstOrThrow();
    return row.matched === 1;
  };
  const each = async (nodes: Filter[]) => {
    const matches: FilterMatch[] = [];
    for (const node of nodes) matches.push(await visit(node));
    return matches;
  };
  const visit = async (node: Filter): Promise<FilterMatch> => {
    if ("all" in node) {
      const all = await each(node.all);
      return { matched: all.every((match) => match.matched), all };
    }
    if ("any" in node) {
      const any = await each(node.any);
      return { matched: any.some((match) => match.matched), any };
    }
    return { matched: await check(build(node, prepared.facts)), condition: node };
  };

  const match = await visit(prepared.filter);
  if (!prepared.excludesArchived) return match;
  const notArchived = {
    matched: await check(NOT_ARCHIVED),
    condition: tr("默认排除归档", "Archived issues are excluded by default"),
  };
  return { matched: match.matched && notArchived.matched, all: [notArchived, match] };
}
