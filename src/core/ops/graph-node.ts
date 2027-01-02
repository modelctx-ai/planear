import {
  GRAPH_ADDED,
  GRAPH_LISTED,
  invalidInput,
  type OperationArgs,
  type OperationOutput,
  type ResultFields,
  SignalError,
} from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import { required, unique } from "../lookup.ts";
import {
  findNodes,
  liveLinks,
  loadFields,
  loadNodes,
  lookupNodes,
  missingNodes,
  named,
  relationsOf,
  typesOf,
} from "../read/graph.ts";
import { newId, type Row, type Tx } from "../tx.ts";
import {
  changesBetween,
  flat,
  type GraphEntry,
  GraphLog,
  mergeFields,
  openGraph,
} from "./shared/graph.ts";
import type { Handlers } from "./shared/handlers.ts";

type Apply = OperationArgs<"graph.apply">;
type Counts = Record<"created" | "updated" | "unchanged", number>;
const nothing = (): Counts => ({ created: 0, updated: 0, unchanged: 0 });
const entries = (fields: ResultFields, nodeId: string) =>
  Object.entries(fields).map(([name, value]) => ({
    node_id: nodeId,
    name,
    value: JSON.stringify(value),
  }));

async function saveFields(tx: Tx, nodeId: string, fields: ResultFields) {
  await tx.db.deleteFrom("graph_node_field").where("node_id", "=", nodeId).execute();
  const rows = entries(fields, nodeId);
  if (rows.length) await tx.db.insertInto("graph_node_field").values(rows).execute();
}

/** 写入节点。known 随之补上新建的，供随后的关系使用。 */
async function applyNodes(
  tx: Tx,
  graph: Row<"graph">,
  args: Apply,
  known: Map<string, Row<"graph_node">>,
  log: GraphLog,
): Promise<Counts> {
  const counts = nothing();
  const types = await typesOf(tx.db, graph.id);
  const typeNames = new Map(types.map((t) => [t.id, t.name]));
  named(
    "nodes.type",
    types,
    args.nodes.flatMap(({ type }) => type ?? []),
  );
  const fieldsOf = await loadFields(tx.db, [...new Set([...known.values()].map(({ id }) => id))]);
  const written = new Set<string>();

  for (const [index, given] of args.nodes.entries()) {
    const path = `nodes.${index}`;
    const ref = given.key ?? given.name;
    if (!ref) {
      throw invalidInput([{ path, message: tr("须给出 key 或 name", "Give a key or a name") }]);
    }
    if (written.has(ref)) {
      throw invalidInput([
        { path, message: tr(`「${ref}」在这一批里重复`, `“${ref}” appears twice in this call`) },
      ]);
    }
    written.add(ref);
    const type = types.find(({ name }) => name === given.type);
    const source = given.source ?? args.source;
    const old = known.get(ref);

    if (!old) {
      if (!type) {
        throw invalidInput([
          {
            path: `${path}.type`,
            message: tr(`「${ref}」是新节点，须写明类型`, `“${ref}” is new, so give its type`),
          },
        ]);
      }
      const row: Row<"graph_node"> = {
        id: newId("nod"),
        graph_id: graph.id,
        key: ref,
        type_id: type.id,
        name: given.name ?? ref,
        body: given.body ?? "",
        source: source ?? null,
        confirmed_at: tx.at,
        version: 1,
        created_at: tx.at,
        updated_at: tx.at,
        deleted_at: null,
        merged_into: null,
      };
      const fields = mergeFields({}, given.fields);
      await tx.db.insertInto("graph_node").values(row).execute();
      await saveFields(tx, row.id, fields);
      known.set(row.key, row);
      known.set(row.id, row);
      fieldsOf.set(row.id, fields);
      log.node("created", row.id, changesBetween({}, contentOf(row, type.name, fields)));
      counts.created += 1;
      continue;
    }

    // 只写了名称时，同名的可能是另一类东西，不能当成同一个。
    if (given.key === undefined && type && type.id !== old.type_id) {
      const current = required(typeNames, old.type_id);
      throw invalidInput([
        {
          path,
          message: tr(
            `「${ref}」已是${current}，不是同一个就另给 key`,
            `“${ref}” is already a ${current}. Give a separate key if they are different`,
          ),
        },
      ]);
    }
    if (given.version !== undefined && given.version !== old.version) {
      const [current] = await loadNodes(tx.db, [old]);
      throw new SignalError(
        "version_conflict",
        tr(`「${old.name}」已被修改`, `“${old.name}” has been changed`),
        { version: old.version, current },
      );
    }
    const before = required(fieldsOf, old.id);
    // 用已合并的旧 key 写入时只补空缺的，否则两份数据会来回覆盖。
    const alias = ref !== old.key && ref !== old.id;
    const fields = alias ? mergeFields(given.fields, before) : mergeFields(before, given.fields);
    const next = {
      type_id: (!alias && type?.id) || old.type_id,
      name: (!alias && given.name) || old.name,
      body: alias ? old.body || given.body || "" : (given.body ?? old.body),
      source: alias ? old.source : (source ?? old.source),
    };
    const changes = changesBetween(
      contentOf(old, required(typeNames, old.type_id), before),
      contentOf(next, required(typeNames, next.type_id), fields),
    );
    const changed = Object.keys(changes).length > 0;
    if (changed || old.deleted_at) {
      Object.assign(old, next, { version: old.version + 1, updated_at: tx.at });
      counts.updated += 1;
      log.node(old.deleted_at ? "restored" : "updated", old.id, changes);
    } else counts.unchanged += 1;
    Object.assign(old, { confirmed_at: tx.at, deleted_at: null });
    const { id, graph_id: _graph, key: _key, ...values } = old;
    await tx.db.updateTable("graph_node").set(values).where("id", "=", id).execute();
    if (changed) await saveFields(tx, id, fields);
    fieldsOf.set(id, fields);
  }
  return counts;
}

const contentOf = (
  { name, body, source }: Pick<Row<"graph_node">, "name" | "body" | "source">,
  type: string,
  fields: ResultFields,
) => ({ type, name, body: body || null, source, ...flat(fields) });

async function applyLinks(
  tx: Tx,
  graph: Row<"graph">,
  args: Apply,
  known: Map<string, Row<"graph_node">>,
  log: GraphLog,
): Promise<Counts> {
  const counts = nothing();
  const relations = await relationsOf(tx.db, graph.id);
  named(
    "links.relation",
    relations,
    args.links.map(({ relation }) => relation),
  );
  const missing = args.links
    .flatMap(({ from, to }) => [from, to])
    .filter((ref) => !known.get(ref) || known.get(ref)?.deleted_at);
  if (missing.length) throw missingNodes([...new Set(missing)]);
  const types = new Map((await typesOf(tx.db, graph.id)).map((t) => [t.id, t.name]));

  for (const [index, given] of args.links.entries()) {
    const from = required(known, given.from);
    const to = required(known, given.to);
    const relation = relations.find(({ name }) => name === given.relation) as (typeof relations)[0];
    for (const [end, node, allowed] of [
      ["from", from, relation.from_types],
      ["to", to, relation.to_types],
    ] as const) {
      const ids = JSON.parse(allowed) as string[];
      if (!ids.length || ids.includes(node.type_id)) continue;
      const names = ids.map((id) => required(types, id)).join(tr("、", ", "));
      const type = required(types, node.type_id);
      throw invalidInput([
        {
          path: `links.${index}.${end}`,
          message: tr(
            `「${node.name}」是${type}，「${relation.name}」这一端只能是 ${names}`,
            `“${node.name}” is a ${type}, but this end of “${relation.name}” must be ${names}`,
          ),
        },
      ]);
    }
    const source = given.source ?? args.source;
    const old = await tx.db
      .selectFrom("graph_link")
      .selectAll()
      .where("from_id", "=", from.id)
      .where("relation_id", "=", relation.id)
      .where("to_id", "=", to.id)
      .executeTakeFirst();
    const before: ResultFields = old ? JSON.parse(old.fields) : {};
    // 与节点一样，用已合并的旧 key 写入时只补空缺的。
    const alias =
      old && [from, to].some((node, i) => ![node.key, node.id].includes(i ? given.to : given.from));
    const fields = alias ? mergeFields(given.fields, before) : mergeFields(before, given.fields);
    const next = { source: (!alias && source) || old?.source || source || null, ...flat(fields) };
    const changes = changesBetween(old ? { source: old.source, ...flat(before) } : {}, next);
    const values = {
      fields: JSON.stringify(fields),
      source: next.source,
      confirmed_at: tx.at,
    };
    if (old) {
      await tx.db.updateTable("graph_link").set(values).where("id", "=", old.id).execute();
    } else {
      await tx.db
        .insertInto("graph_link")
        .values({
          id: newId("gln"),
          graph_id: graph.id,
          from_id: from.id,
          relation_id: relation.id,
          to_id: to.id,
          ...values,
        })
        .execute();
    }
    const changed = !old || Object.keys(changes).length > 0;
    counts[old ? (changed ? "updated" : "unchanged") : "created"] += 1;
    if (changed) log.link(old ? "updated" : "created", from.id, relation.name, to.id, changes);
  }
  return counts;
}

/** 来源与这次相同、这次却没有写到的。 */
async function missingFrom(tx: Tx, graph: Row<"graph">, args: Apply) {
  const sources = unique([args, ...args.nodes, ...args.links].map(({ source }) => source ?? null));
  if (!sources.length) {
    throw invalidInput([
      {
        path: "source",
        message: tr(
          "complete 为 true 时须写明来源，才知道拿哪些来比",
          "Give a source with complete, so it is clear what to compare with",
        ),
      },
    ]);
  }
  const stale = tx.db
    .selectFrom("graph_node as n")
    .where("n.graph_id", "=", graph.id)
    .where("n.source", "in", sources)
    .where("n.confirmed_at", "<", tx.at)
    .where("n.deleted_at", "is", null);
  const nodes = await stale
    .innerJoin("graph_type as t", "t.id", "n.type_id")
    .select(["n.key", "n.name", "t.name as type"])
    .orderBy("n.key")
    .execute();
  const links = await liveLinks(tx.db)
    .innerJoin("graph_node as x", "x.id", "l.from_id")
    .innerJoin("graph_node as y", "y.id", "l.to_id")
    .innerJoin("graph_relation as r", "r.id", "l.relation_id")
    .select(["x.key as from", "r.name as relation", "y.key as to"])
    .where("l.graph_id", "=", graph.id)
    .where("l.source", "in", sources)
    .where("l.confirmed_at", "<", tx.at)
    .where("x.id", "not in", stale.select("n.id"))
    .where("y.id", "not in", stale.select("n.id"))
    .orderBy("x.key")
    .orderBy("y.key")
    .execute();
  return {
    nodes: nodes.slice(0, GRAPH_LISTED),
    links: links.slice(0, GRAPH_LISTED),
    nodeCount: nodes.length,
    linkCount: links.length,
  };
}

type Dropped = OperationOutput<"graph_node.merge">["dropped"][number];
/** 两边都有、值却不同的。 */
const conflicts = (kept: ResultFields, dropped: ResultFields) =>
  Object.entries(dropped).flatMap(([field, value]) => {
    const current = kept[field];
    return current === undefined || current === value
      ? []
      : [{ field, kept: current, dropped: value }];
  });

/** 把一个节点的关系移到另一个。移过去后重复的并成一条，连到自己的去掉。返回没有保留的值。 */
async function moveLinks(
  tx: Tx,
  fromId: string,
  intoId: string,
): Promise<{ link: Row<"graph_link">; lost: ReturnType<typeof conflicts> }[]> {
  const all = [];
  const links = await tx.db
    .selectFrom("graph_link")
    .selectAll()
    .where((eb) => eb.or([eb("from_id", "=", fromId), eb("to_id", "=", fromId)]))
    .execute();
  for (const link of links) {
    const ends = {
      from_id: link.from_id === fromId ? intoId : link.from_id,
      to_id: link.to_id === fromId ? intoId : link.to_id,
    };
    const same = await tx.db
      .selectFrom("graph_link")
      .select(["id", "fields"])
      .where("from_id", "=", ends.from_id)
      .where("relation_id", "=", link.relation_id)
      .where("to_id", "=", ends.to_id)
      .executeTakeFirst();
    const looped = ends.from_id === ends.to_id && link.from_id !== link.to_id;
    if (same || looped) {
      if (same) {
        const [mine, kept] = [JSON.parse(link.fields), JSON.parse(same.fields)];
        all.push({ link, lost: conflicts(kept, mine) });
        const fields = { ...mine, ...kept };
        await tx.db
          .updateTable("graph_link")
          .set({ fields: JSON.stringify(fields) })
          .where("id", "=", same.id)
          .execute();
      }
      await tx.db.deleteFrom("graph_link").where("id", "=", link.id).execute();
    } else {
      await tx.db.updateTable("graph_link").set(ends).where("id", "=", link.id).execute();
    }
  }
  return all;
}

async function moveReferences(tx: Tx, fromId: string, intoId: string) {
  const rows = await tx.db
    .selectFrom("node_reference")
    .selectAll()
    .where("node_id", "=", fromId)
    .execute();
  await tx.db.deleteFrom("node_reference").where("node_id", "=", fromId).execute();
  if (!rows.length) return;
  await tx.db
    .insertInto("node_reference")
    .values(rows.map((row) => ({ ...row, node_id: intoId })))
    .onConflict((c) => c.doNothing())
    .execute();
}

export const graphNodeOps: Handlers<
  | "graph.apply"
  | "graph_node.merge"
  | "graph_node.delete"
  | "graph_node.restore"
  | "graph_link.delete"
> = {
  async "graph.apply"(tx, args) {
    const graph = await openGraph(tx, args.graph);
    const log = new GraphLog(tx, graph);
    const known = await lookupNodes(tx.db, graph.id, [
      ...args.nodes.flatMap(({ key, name }) => key ?? name ?? []),
      ...args.links.flatMap(({ from, to }) => [from, to]),
    ]);
    // 同一节点的几种写法指向同一行，改动彼此可见。
    const rows = new Map([...known.values()].map((row) => [row.id, row]));
    for (const [ref, { id }] of known) known.set(ref, required(rows, id));
    const nodes = await applyNodes(tx, graph, args, known, log);
    const links = await applyLinks(tx, graph, args, known, log);
    await log.save("written");
    const missing = args.complete ? await missingFrom(tx, graph, args) : null;
    const keys = new Map([...known.values()].map(({ id, key }) => [id, key]));
    const entry = ({ node_id, relation, other_id }: GraphEntry) => ({
      node: required(keys, node_id),
      relation,
      to: other_id && required(keys, other_id),
    });
    const created = log.of("created");
    const added = created.length > GRAPH_ADDED ? [] : created.map(entry);
    const changed = log
      .of("updated")
      .slice(0, GRAPH_LISTED)
      .map((row) => ({ ...entry(row), changes: JSON.parse(row.changes) }));
    return { data: async () => ({ nodes, links, added, changed, missing }) };
  },

  async "graph_node.merge"(tx, args) {
    const graph = await openGraph(tx, args.graph);
    const log = new GraphLog(tx, graph);
    const [into] = await findNodes(tx.db, graph.id, [args.into]);
    const merged = await findNodes(tx.db, graph.id, args.from);
    if (!into || merged.some(({ id }) => id === into.id)) {
      throw invalidInput([
        { path: "from", message: tr("不能与自己合并", "A node cannot be merged into itself") },
      ]);
    }
    const fieldsOf = await loadFields(tx.db, [into.id, ...merged.map(({ id }) => id)]);
    const before = required(fieldsOf, into.id);
    // 保留的节点优先，缺的依次从其余节点补。
    const body = into.body || merged.find((node) => node.body)?.body || "";
    const source = into.source ?? merged.find((node) => node.source)?.source ?? null;
    const dropped: Dropped[] = [];
    let kept = before;
    for (const { id, key, version } of merged) {
      const own = required(fieldsOf, id);
      for (const lost of conflicts(kept, own))
        dropped.push({ from: key, relation: null, other: null, ...lost });
      kept = mergeFields(own, kept);
      for (const { link, lost } of await moveLinks(tx, id, into.id)) {
        if (!lost.length) continue;
        const end = link.from_id === id ? link.to_id : link.from_id;
        const other = await tx.db
          .selectFrom("graph_node")
          .select("key")
          .where("id", "=", end)
          .executeTakeFirstOrThrow();
        const [relation] = await tx.db
          .selectFrom("graph_relation")
          .select("name")
          .where("id", "=", link.relation_id)
          .execute();
        for (const each of lost)
          dropped.push({ from: key, relation: relation?.name ?? null, other: other.key, ...each });
      }
      await moveReferences(tx, id, into.id);
      await tx.db
        .updateTable("graph_node")
        .set({ deleted_at: tx.at, merged_into: into.id, updated_at: tx.at, version: version + 1 })
        .where("id", "=", id)
        .execute();
      log.node("merged", id, {}, into.id);
    }
    await tx.db
      .updateTable("graph_node")
      .set({ body, source, updated_at: tx.at, version: into.version + 1 })
      .where("id", "=", into.id)
      .execute();
    const fields = kept;
    await saveFields(tx, into.id, fields);
    const changes = changesBetween(
      { body: into.body || null, source: into.source, ...flat(before) },
      { body: body || null, source, ...flat(fields) },
    );
    if (Object.keys(changes).length) log.node("updated", into.id, changes);
    await log.save("written");
    return {
      data: async () => {
        const [node] = await loadNodes(tx.db, await findNodes(tx.db, graph.id, [into.id]));
        if (!node) throw new Error("合并后的节点不见了");
        return { node, dropped };
      },
    };
  },

  async "graph_node.delete"(tx, args) {
    const graph = await openGraph(tx, args.graph);
    const log = new GraphLog(tx, graph);
    const before = await countLinks(tx, graph.id);
    const nodes = await setDeleted(tx, graph.id, args.nodes, true);
    for (const id of nodes) log.node("deleted", id);
    await log.save("deleted");
    const links = before - (await countLinks(tx, graph.id));
    return { data: async () => ({ deleted: nodes.length, links }) };
  },

  async "graph_node.restore"(tx, args) {
    const graph = await openGraph(tx, args.graph);
    const log = new GraphLog(tx, graph);
    const nodes = await setDeleted(tx, graph.id, args.nodes, false);
    for (const id of nodes) log.node("restored", id);
    await log.save("written");
    return { data: async () => ({ restored: nodes.length }) };
  },

  async "graph_link.delete"(tx, args) {
    const graph = await openGraph(tx, args.graph);
    const log = new GraphLog(tx, graph);
    const relations = await relationsOf(tx.db, graph.id);
    named(
      "links.relation",
      relations,
      args.links.map(({ relation }) => relation),
    );
    const known = await lookupNodes(
      tx.db,
      graph.id,
      args.links.flatMap(({ from, to }) => [from, to]),
    );
    const missing = args.links
      .flatMap(({ from, to }) => [from, to])
      .filter((ref) => !known.has(ref));
    if (missing.length) throw missingNodes([...new Set(missing)]);
    let count = 0;
    for (const given of args.links) {
      const relation = relations.find(({ name }) => name === given.relation);
      const [from, to] = [required(known, given.from).id, required(known, given.to).id];
      const link = await tx.db
        .deleteFrom("graph_link")
        .where("from_id", "=", from)
        .where("relation_id", "=", relation?.id ?? "")
        .where("to_id", "=", to)
        .returningAll()
        .executeTakeFirst();
      if (!link) continue;
      count += 1;
      const before = { source: link.source, ...flat(JSON.parse(link.fields)) };
      log.link("deleted", from, given.relation, to, changesBetween(before, {}));
    }
    await log.save("deleted");
    return { data: async () => ({ deleted: count }) };
  },
};

/** 返回确实改变了的节点。已是所要状态的跳过。 */
async function countLinks(tx: Tx, graphId: string) {
  const { count } = await liveLinks(tx.db)
    .select((eb) => eb.fn.countAll<number>().as("count"))
    .where("l.graph_id", "=", graphId)
    .executeTakeFirstOrThrow();
  return Number(count);
}

async function setDeleted(tx: Tx, graphId: string, refs: string[], deleted: boolean) {
  const known = await lookupNodes(tx.db, graphId, refs);
  const missing = refs.filter((ref) => !known.has(ref));
  if (missing.length) throw missingNodes(missing);
  const nodes = new Map([...known.values()].map((node) => [node.id, node]));
  const changed = [...nodes.values()].filter((node) => (node.deleted_at !== null) !== deleted);
  for (const { id, version } of changed) {
    await tx.db
      .updateTable("graph_node")
      .set({ deleted_at: deleted ? tx.at : null, updated_at: tx.at, version: version + 1 })
      .where("id", "=", id)
      .execute();
  }
  return changed.map(({ id }) => id);
}
