import { ColorName, invalidInput, type OperationArgs, SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import { findGraph, loadGraph, named, relationsOf, typesOf } from "../read/graph.ts";
import { newId, type Row, type Tx } from "../tx.ts";
import { openGraph, touch } from "./shared/graph.ts";
import type { Handlers } from "./shared/handlers.ts";
import { duplicate } from "./shared/settings.ts";

const outcome = (tx: Tx, id: string) => ({
  data: async () => ({ graph: await loadGraph(tx.db, await findGraph(tx.db, id)) }),
});

async function requireFreeName(tx: Tx, name: string) {
  const taken = await tx.db
    .selectFrom("graph")
    .select("id")
    .where("name", "=", name)
    .executeTakeFirst();
  if (taken) throw duplicate(tr("图谱", "Graph"), name, { refs: [taken.id] });
}

type Definitions = Pick<OperationArgs<"graph.define">, "types" | "relations">;

/** 同一次调用里不能重名，改名后也不能与已有的重名。 */
function requireDistinct(path: string, names: string[]) {
  const twice = names.find((name, i) => names.indexOf(name) !== i);
  if (twice !== undefined)
    throw invalidInput([
      { path, message: tr(`「${twice}」重复`, `“${twice}” appears more than once`) },
    ]);
}

/** 灰色留给看不出类别的，新类型依次用其余颜色。 */
const TINTS = ColorName.options.filter((color) => color !== "gray");

/** 按名称新增或修改类型与关系。 */
async function define(tx: Tx, graphId: string, { types, relations }: Definitions) {
  await requireNames(tx, graphId, { types, relations });
  const known = await typesOf(tx.db, graphId);
  let position = Math.max(-1, ...known.map((t) => t.position));
  for (const { name, rename, description, color, fields, staleDays } of types) {
    requireDistinct("fields", fields?.map((field) => field.name) ?? []);
    const old = known.find((t) => t.name === name);
    const changed = {
      name: rename ?? name,
      ...(description !== undefined && { description }),
      ...(color !== undefined && { color }),
      ...(fields !== undefined && { fields: JSON.stringify(fields) }),
      ...(staleDays !== undefined && { stale_days: staleDays }),
    };
    if (old) {
      await tx.db.updateTable("graph_type").set(changed).where("id", "=", old.id).execute();
      Object.assign(old, changed);
      continue;
    }
    position += 1;
    const created: Row<"graph_type"> = {
      id: newId("gty"),
      graph_id: graphId,
      color: TINTS[position % TINTS.length] ?? "gray",
      description: "",
      fields: "[]",
      stale_days: null,
      position,
      ...changed,
    };
    await tx.db.insertInto("graph_type").values(created).execute();
    known.push(created);
  }

  const ids = (path: string, names: string[]) =>
    JSON.stringify(named(path, known, names).map(({ id }) => id));
  const existing = await relationsOf(tx.db, graphId);
  let last = Math.max(-1, ...existing.map((r) => r.position));
  for (const { name, rename, description, from, to } of relations) {
    const old = existing.find((r) => r.name === name);
    const changed = {
      name: rename ?? name,
      ...(description !== undefined && { description }),
      ...(from !== undefined && { from_types: ids("relations.from", from) }),
      ...(to !== undefined && { to_types: ids("relations.to", to) }),
    };
    if (old) {
      await tx.db.updateTable("graph_relation").set(changed).where("id", "=", old.id).execute();
      Object.assign(old, changed);
      continue;
    }
    last += 1;
    const created: Row<"graph_relation"> = {
      id: newId("grl"),
      graph_id: graphId,
      description: "",
      from_types: "[]",
      to_types: "[]",
      position: last,
      ...changed,
    };
    await tx.db.insertInto("graph_relation").values(created).execute();
    existing.push(created);
  }
}

/** 改名或新建后名称仍须唯一，在写库之前说明。 */
async function requireNames(tx: Tx, graphId: string, { types, relations }: Definitions) {
  for (const [path, defined, given] of [
    ["types", await typesOf(tx.db, graphId), types],
    ["relations", await relationsOf(tx.db, graphId), relations],
  ] as const) {
    requireDistinct(
      path,
      given.map(({ name }) => name),
    );
    const old = defined.map(({ name }) => name);
    const added = given.flatMap(({ name, rename = name }) =>
      old.includes(name) && rename === name ? [] : rename,
    );
    requireDistinct(path, [...old, ...added]);
  }
}

const inUse = (what: string, name: string, count: number) =>
  new SignalError(
    "invalid_input",
    tr(
      `${what}「${name}」还有 ${count} 处在用，不能移除`,
      `${what} “${name}” is still used in ${count} places`,
    ),
  );

/** 已删除的节点也算在用，否则无法恢复。 */
async function removeTypes(tx: Tx, graphId: string, names: string[]) {
  const known = await typesOf(tx.db, graphId);
  const removed = named("removeTypes", known, names);
  for (const { id, name } of removed) {
    const { count } = await tx.db
      .selectFrom("graph_node")
      .select((eb) => eb.fn.countAll<number>().as("count"))
      .where("type_id", "=", id)
      .executeTakeFirstOrThrow();
    const ends = (await relationsOf(tx.db, graphId)).filter((r) =>
      [r.from_types, r.to_types].some((ids) => (JSON.parse(ids) as string[]).includes(id)),
    ).length;
    if (Number(count) + ends) throw inUse(tr("类型", "Type"), name, Number(count) + ends);
    await tx.db.deleteFrom("graph_type").where("id", "=", id).execute();
  }
}

async function removeRelations(tx: Tx, graphId: string, names: string[]) {
  for (const { id, name } of named("removeRelations", await relationsOf(tx.db, graphId), names)) {
    const { count } = await tx.db
      .selectFrom("graph_link")
      .select((eb) => eb.fn.countAll<number>().as("count"))
      .where("relation_id", "=", id)
      .executeTakeFirstOrThrow();
    if (Number(count)) throw inUse(tr("关系", "Relation"), name, Number(count));
    await tx.db.deleteFrom("graph_relation").where("id", "=", id).execute();
  }
}

async function setArchived(tx: Tx, ref: string, archived: boolean) {
  const graph = await findGraph(tx.db, ref);
  if ((graph.archived_at !== null) !== archived) {
    await tx.db
      .updateTable("graph")
      .set({ archived_at: archived ? tx.at : null, version: graph.version + 1 })
      .where("id", "=", graph.id)
      .execute();
    await touch(tx, graph, archived ? "archived" : "restored");
  }
  return outcome(tx, graph.id);
}

export const graphOps: Handlers<
  "graph.create" | "graph.update" | "graph.archive" | "graph.restore" | "graph.define"
> = {
  async "graph.create"(tx, { name, description, types, relations }) {
    await requireFreeName(tx, name);
    const id = newId("gph");
    await tx.db
      .insertInto("graph")
      .values({
        id,
        name,
        description,
        version: 1,
        revision: 1,
        session_id: tx.session.id,
        created_at: tx.at,
        updated_at: tx.at,
        archived_at: null,
      })
      .execute();
    await define(tx, id, { types, relations });
    await touch(tx, { id, name }, "created");
    return outcome(tx, id);
  },

  async "graph.update"(tx, args) {
    const graph = await openGraph(tx, args.graph);
    if (graph.version !== args.version) {
      throw new SignalError("version_conflict", tr("图谱已被修改", "The graph has been changed"), {
        version: graph.version,
        current: { name: graph.name, description: graph.description },
      });
    }
    const name = args.name ?? graph.name;
    const description = args.description ?? graph.description;
    if (name === graph.name && description === graph.description) return outcome(tx, graph.id);
    if (name !== graph.name) await requireFreeName(tx, name);
    await tx.db
      .updateTable("graph")
      .set({ name, description, version: graph.version + 1 })
      .where("id", "=", graph.id)
      .execute();
    await touch(tx, { id: graph.id, name }, "edited");
    return outcome(tx, graph.id);
  },

  "graph.archive": (tx, args) => setArchived(tx, args.graph, true),

  "graph.restore": (tx, args) => setArchived(tx, args.graph, false),

  async "graph.define"(tx, args) {
    const graph = await openGraph(tx, args.graph);
    await define(tx, graph.id, args);
    // 先移除关系，只被它们用到的类型才能一起移除。
    await removeRelations(tx, graph.id, args.removeRelations);
    await removeTypes(tx, graph.id, args.removeTypes);
    await touch(tx, graph, "defined");
    return outcome(tx, graph.id);
  },
};
