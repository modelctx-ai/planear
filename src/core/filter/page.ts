import {
  type Expression,
  type RawBuilder,
  type SelectQueryBuilder,
  type SqlBool,
  sql,
} from "kysely";
import type { Filter, Sort } from "../../contract/index.ts";
import { SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import type { Db } from "../../db/open.ts";
import type { Database } from "../../db/schema.ts";
import { compileFilter, type Viewer } from "./compile.ts";

/** 反馈次数，含被标为与它重复的。一条任务与它的重复不会有第二层。 */
export const reportsOf = sql<number>`((select count(*) from feedback where feedback.issue_id = issue.id)
  + (select count(*) from feedback join issue copy on copy.id = feedback.issue_id
    where copy.duplicate_of_id = issue.id))`;

/** 反馈次数多的排在同级前面，普通任务都为 0。 */
const defaultKeys = (): Key[] => [
  ...fieldKeys({ field: "priority", direction: "desc" }),
  { expression: reportsOf, direction: "desc" },
  ...fieldKeys({ field: "updated", direction: "desc" }),
];

interface Key {
  expression: RawBuilder<string | number>;
  direction: Sort["direction"];
}

/** 排序键都不为空，末尾以内部 ID 固定次序。 */
function sortKeys(sort: Sort[] | undefined): Key[] {
  const keys = sort?.length ? sort.flatMap(fieldKeys) : defaultKeys();
  return [...keys, { expression: sql`issue.id`, direction: "asc" }];
}

function fieldKeys({ field, direction }: Sort): Key[] {
  switch (field) {
    case "priority":
      return [
        {
          expression: sql`case issue.priority when 'urgent' then 4 when 'high' then 3
              when 'normal' then 2 when 'low' then 1 else 0 end`,
          direction,
        },
      ];
    case "manual":
      return [{ expression: sql`issue.position`, direction }];
    case "updated":
      return [{ expression: sql`issue.updated_at`, direction }];
    case "created":
      return [{ expression: sql`issue.created_at`, direction }];
    case "due":
      return [
        { expression: sql`case when issue.due_date is null then 1 else 0 end`, direction: "asc" },
        { expression: sql`coalesce(issue.due_date, '')`, direction },
      ];
    case "estimate":
      return [
        { expression: sql`case when issue.estimate is null then 1 else 0 end`, direction: "asc" },
        { expression: sql`coalesce(issue.estimate, 0)`, direction },
      ];
    case "identifier":
      return [
        {
          expression: sql`(select p.key from project p where p.id = issue.project_id)`,
          direction,
        },
        { expression: sql`issue.number`, direction },
      ];
  }
}

/** 加上稳定排序。默认优先级高的在前，同级按反馈次数，再按最近活动倒序。 */
export function orderIssues<O>(
  query: SelectQueryBuilder<Database, "issue", O>,
  sort?: Sort[],
): SelectQueryBuilder<Database, "issue", O> {
  return sortKeys(sort).reduce((q, key) => q.orderBy(key.expression, key.direction), query);
}

const encode = (order: string, values: unknown[]) =>
  Buffer.from(JSON.stringify([order, ...values])).toString("base64url");

function decode(cursor: string, order: string, length: number): (string | number)[] {
  try {
    const [cursorOrder, ...values] = JSON.parse(Buffer.from(cursor, "base64url").toString());
    if (cursorOrder === order && values.length === length) return values;
  } catch {
    // 落到下方的统一错误。
  }
  throw new SignalError(
    "invalid_input",
    tr("游标无效，或与当前排序不符", "The cursor is invalid or does not match the current sort"),
  );
}

/** 按字典序排在 values 之后。 */
function after(keys: Key[], values: (string | number)[]): RawBuilder<SqlBool> {
  const branches = keys.map((key, i) => {
    const equal = keys.slice(0, i).map((k, j) => sql`${k.expression} = ${values[j]}`);
    const beyond = sql`${key.expression} ${sql.raw(key.direction === "asc" ? ">" : "<")} ${values[i]}`;
    return sql`(${sql.join([...equal, beyond], sql` and `)})`;
  });
  return sql`(${sql.join(branches, sql` or `)})`;
}

export interface PageRequest {
  filter?: Filter | undefined;
  /** 临时追加的条件。单独编译后取交集，因此不会放宽 filter 的归档范围。 */
  narrow?: Filter | undefined;
  sort?: Sort[] | undefined;
  limit: number;
  cursor?: string | undefined;
}

export interface IssuePage {
  ids: string[];
  /** 命中总数，与分页无关。 */
  total: number;
  nextCursor: string | null;
}

export async function pageWhere(
  db: Db,
  { filter, narrow }: Pick<PageRequest, "filter" | "narrow">,
  viewer: Viewer,
): Promise<Expression<SqlBool>> {
  const where = await compileFilter(db, filter, viewer);
  if (!narrow) return where;
  return sql<SqlBool>`(${where} and ${await compileFilter(db, narrow, viewer)})`;
}

export async function pageIssues(db: Db, request: PageRequest, viewer: Viewer): Promise<IssuePage> {
  const where = await pageWhere(db, request, viewer);
  const keys = sortKeys(request.sort);
  const order = keys
    .map((key) => key.direction[0])
    .concat((request.sort ?? []).map((sort) => sort.field))
    .join();

  let query = db
    .selectFrom("issue")
    .select("issue.id")
    .select(keys.map((key, i) => key.expression.as(`k${i}`)))
    .where(where)
    .limit(request.limit + 1);
  if (request.cursor) query = query.where(after(keys, decode(request.cursor, order, keys.length)));
  for (const key of keys) query = query.orderBy(key.expression, key.direction);

  const rows = (await query.execute()) as (Record<string, unknown> & { id: string })[];
  const { total } = await db
    .selectFrom("issue")
    .select((eb) => eb.fn.countAll<number>().as("total"))
    .where(where)
    .executeTakeFirstOrThrow();

  const page = rows.slice(0, request.limit);
  const last = rows.length > request.limit ? page.at(-1) : undefined;
  return {
    ids: page.map((row) => row.id),
    total: Number(total),
    nextCursor: last
      ? encode(
          order,
          keys.map((_, i) => last[`k${i}`]),
        )
      : null,
  };
}
