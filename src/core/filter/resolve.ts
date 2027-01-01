import {
  type Filter,
  type FilterCondition,
  relativeDays,
  SignalError,
} from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import type { Db } from "../../db/open.ts";
import { findProject, isRepository } from "../refs.ts";

type Lookup = (values: string[]) => Promise<Map<string, string>>;

/** 引用到 ID 的查找，同时匹配 ID 和可读写法。in 列表补一个不存在的值，PG 不接受空列表。 */
function lookups(db: Db) {
  const index = (rows: { id: string; ref: string | null }[]) => {
    const found = new Map<string, string>();
    for (const row of rows) if (row.ref !== null) found.set(row.ref, row.id);
    // ID 优先于可读写法。
    for (const row of rows) found.set(row.id, row.id);
    return found;
  };

  const project: Lookup = async (values) => {
    const found = index(
      await db
        .selectFrom("project")
        .select(["id", "key as ref"])
        .where((eb) => eb.or([eb("id", "in", values), eb("key", "in", values)]))
        .execute(),
    );
    for (const ref of values.filter(isRepository)) found.set(ref, (await findProject(db, ref)).id);
    return found;
  };

  const member: Lookup = async (values) => {
    const handles = values.filter((v) => v.startsWith("@")).map((v) => v.slice(1));
    const rows = await db
      .selectFrom("member")
      .select(["id", "handle"])
      .where((eb) => eb.or([eb("id", "in", values), eb("handle", "in", [...handles, ""])]))
      .execute();
    return index(rows.map((row) => ({ id: row.id, ref: `@${row.handle}` }))).set("me", "me");
  };

  const session: Lookup = async (values) => {
    const keys = values.filter((v) => v.includes("/")).map((v) => v.slice(v.indexOf("/") + 1));
    const rows = await db
      .selectFrom("session")
      .innerJoin("member", "member.id", "session.member_id")
      .select(["session.id", "session.key", "member.handle"])
      .where((eb) =>
        eb.or([eb("session.id", "in", values), eb("session.key", "in", [...keys, ""])]),
      )
      .execute();
    return index(rows.map((row) => ({ id: row.id, ref: `@${row.handle}/${row.key}` })));
  };

  const issue: Lookup = async (values) => {
    const numbers = values.flatMap((v) => /^[A-Z][A-Z0-9]*-(\d+)$/.exec(v)?.[1] ?? []).map(Number);
    const rows = await db
      .selectFrom("issue")
      .innerJoin("project", "project.id", "issue.project_id")
      .select(["issue.id", "issue.number", "project.key"])
      .where((eb) =>
        eb.or([eb("issue.id", "in", values), eb("issue.number", "in", [...numbers, 0])]),
      )
      .execute();
    const former = await db
      .selectFrom("issue_alias")
      .innerJoin("project", "project.id", "issue_alias.project_id")
      .select(["issue_alias.issue_id as id", "issue_alias.number", "project.key"])
      .where("issue_alias.number", "in", [...numbers, 0])
      .execute();
    return index(
      [...rows, ...former].map((row) => ({ id: row.id, ref: `${row.key}-${row.number}` })),
    );
  };

  const status: Lookup = async () => {
    const rows = await db
      .selectFrom("status")
      .innerJoin("project", "project.id", "status.project_id")
      .select(["status.id", "status.name", "project.key"])
      .execute();
    return index(rows.map((row) => ({ id: row.id, ref: `${row.key}/${row.name}` })));
  };

  const team: Lookup = async (values) =>
    index(
      await db
        .selectFrom("team")
        .select(["id", "key as ref"])
        .where((eb) => eb.or([eb("id", "in", values), eb("key", "in", values)]))
        .execute(),
    );

  const milestone: Lookup = async () => {
    const rows = await db
      .selectFrom("milestone")
      .innerJoin("project", "project.id", "milestone.project_id")
      .select(["milestone.id", "milestone.name", "project.key"])
      .execute();
    return index(rows.map((row) => ({ id: row.id, ref: `${row.key}/${row.name}` })));
  };

  const cycle: Lookup = async () => {
    const rows = await db
      .selectFrom("cycle")
      .innerJoin("team", "team.id", "cycle.team_id")
      .select(["cycle.id", "cycle.number", "team.key"])
      .execute();
    return index(rows.map((row) => ({ id: row.id, ref: `${row.key}/${row.number}` }))).set(
      "current",
      "current",
    );
  };

  const label: Lookup = async () => {
    const rows = await db
      .selectFrom("label")
      .leftJoin("label_group", "label_group.id", "label.group_id")
      .select(["label.id", "label.name", "label_group.name as group"])
      .execute();
    return index(
      rows.map((row) => ({ id: row.id, ref: row.group ? `${row.group}/${row.name}` : row.name })),
    );
  };

  const labelGroup: Lookup = async (values) =>
    index(
      await db
        .selectFrom("label_group")
        .select(["id", "name as ref"])
        .where((eb) => eb.or([eb("id", "in", values), eb("name", "in", values)]))
        .execute(),
    );

  return {
    project,
    status,
    label,
    project_label: label,
    team,
    milestone,
    cycle,
    label_group: labelGroup,
    issue,
    parent: issue,
    creator: member,
    assignee: member,
    claimant: member,
    follower: member,
    question_addressee: member,
    claimant_session: session,
  } satisfies Partial<Record<FilterCondition["field"], Lookup>>;
}

/** 把引用换成稳定 ID，保留 "me" 和 "current"。引用失效或条件没有值时指出具体条件，不忽略。 */
export async function resolveFilter(db: Db, filter: Filter): Promise<Filter> {
  const tables: Partial<Record<string, Lookup>> = lookups(db);

  const visit = async (node: Filter, path: string): Promise<Filter> => {
    if ("all" in node) return { all: await each(node.all, `${path}all`) };
    if ("any" in node) return { any: await each(node.any, `${path}any`) };

    if (node.op === "between" && node.from === undefined && node.to === undefined) {
      throw new SignalError(
        "invalid_input",
        tr("日期条件须至少给出 from 或 to", "A date condition needs from, to, or both"),
        {
          path,
          condition: node,
        },
      );
    }
    if (node.op === "matches" && node.value.trim() === "") {
      throw new SignalError(
        "invalid_input",
        tr("搜索词不能为空白", "The search text cannot be blank"),
        { path, condition: node },
      );
    }

    const lookup = tables[node.field];
    if (!lookup) return node;
    const values =
      "values" in node
        ? node.values.map(String)
        : node.field === "label_group"
          ? [node.value]
          : undefined;
    if (!values) return node;
    const found = await lookup(values);
    const missing = values.filter((value) => !found.has(value));
    if (missing.length > 0) {
      // 状态、标签、里程碑只写了名称时，给出带前缀的完整写法。
      const near = [...found.keys()].filter((ref) => missing.some((m) => ref.endsWith(`/${m}`)));
      const hint = near.length
        ? tr(`。是否指 ${near.join("、")}`, `. Did you mean ${near.join(", ")}?`)
        : "";
      throw new SignalError(
        "not_found",
        tr(
          `筛选条件引用的对象不存在：${missing.join("、")}${hint}`,
          `The filter refers to something that does not exist: ${missing.join(", ")}${hint}`,
        ),
        {
          path,
          condition: node,
          missing,
        },
      );
    }
    const ids = values.map((value) => found.get(value) as string);
    if (node.field === "label_group") return { ...node, value: ids[0] as string };
    return { ...node, values: [...new Set(ids)] } as FilterCondition;
  };

  const each = async (nodes: Filter[], path: string) => {
    const resolved: Filter[] = [];
    for (const [i, node] of nodes.entries()) resolved.push(await visit(node, `${path}[${i}].`));
    return resolved;
  };

  return visit(filter, "");
}

/** 条件树中的全部条件及其位置。 */
export function* conditions(filter: Filter, path = ""): Generator<[string, FilterCondition]> {
  if ("all" in filter) {
    for (const [i, node] of filter.all.entries()) yield* conditions(node, `${path}all[${i}].`);
  } else if ("any" in filter) {
    for (const [i, node] of filter.any.entries()) yield* conditions(node, `${path}any[${i}].`);
  } else {
    yield [path, filter];
  }
}

export const usesField = (filter: Filter, ...fields: FilterCondition["field"][]): boolean =>
  [...conditions(filter)].some(([, condition]) => fields.includes(condition.field));

/** 停滞和相对日期随时间变化，关注不产生事件，用到它们的筛选不能用于订阅。 */
export const changesWithoutEvents = (filter: Filter): boolean =>
  usesField(filter, "stalled", "follower") ||
  [...conditions(filter)].some(
    ([, c]) =>
      c.op === "between" && [c.from, c.to].some((day) => day && relativeDays(day) !== null),
  );
