import assert from "node:assert/strict";
import { test } from "node:test";
import { type OperationInput, SignalError } from "../../src/contract/index.ts";
import { World } from "./world.ts";

const rejects = (run: Promise<unknown>, code: string, message?: RegExp) =>
  assert.rejects(
    run,
    (error) =>
      error instanceof SignalError &&
      error.code === code &&
      (!message || message.test(error.message)),
  );

const graph = "供应链";
/** 两个供应商、三个零件、一个产品。 */
async function supply() {
  const w = await World.sample();
  const agent = w.as("codex/a");
  await agent.do("graph.create", {
    name: graph,
    types: [
      {
        name: "供应商",
        fields: [{ name: "地区", required: true }, { name: "评级" }],
        staleDays: 30,
      },
      { name: "零件" },
      { name: "产品" },
    ],
    relations: [
      { name: "供应", from: ["供应商"], to: ["零件"] },
      { name: "组成", from: ["零件"], to: ["产品"] },
    ],
  });
  const input: OperationInput<"graph.apply"> = {
    graph,
    source: "erp.csv",
    nodes: [
      { key: "S1", type: "供应商", name: "华星", fields: { 地区: "苏州", 评级: 4 } },
      { key: "S2", type: "供应商", name: "远东", fields: { 地区: "东莞" } },
      { key: "P1", type: "零件", name: "屏幕" },
      { key: "P2", type: "零件", name: "电池" },
      { key: "P3", type: "零件", name: "外壳" },
      { key: "M1", type: "产品", name: "平板" },
    ],
    links: [
      { from: "S1", relation: "供应", to: "P1", fields: { 单价: 120.5 } },
      { from: "S2", relation: "供应", to: "P2" },
      { from: "P1", relation: "组成", to: "M1" },
      { from: "P2", relation: "组成", to: "M1" },
    ],
  };
  const first = await agent.do("graph.apply", input);
  return { w, agent, input, first };
}

test("写入可反复执行：只合并给出的，没变的只更新确认时间", async () => {
  const { w, agent, input, first } = await supply();
  assert.deepEqual(first, {
    nodes: { created: 6, updated: 0, unchanged: 0 },
    links: { created: 4, updated: 0, unchanged: 0 },
    added: [
      ...["S1", "S2", "P1", "P2", "P3", "M1"].map((node) => ({ node, relation: null, to: null })),
      { node: "S1", relation: "供应", to: "P1" },
      { node: "S2", relation: "供应", to: "P2" },
      { node: "P1", relation: "组成", to: "M1" },
      { node: "P2", relation: "组成", to: "M1" },
    ],
    changed: [],
    missing: null,
  });
  const before = await agent.read("graph.node", { graph, node: "S1" });
  const from = await w.seq();
  const again = await agent.do("graph.apply", input);
  assert.deepEqual(again.nodes, { created: 0, updated: 0, unchanged: 6 });
  assert.deepEqual(again.links, { created: 0, updated: 0, unchanged: 4 });
  assert.equal(await w.seq(), from);
  const confirmed = await agent.read("graph.node", { graph, node: "S1" });
  assert.ok(confirmed.confirmedAt > before.confirmedAt);
  assert.equal(confirmed.version, before.version);

  await agent.do("graph.apply", {
    graph,
    nodes: [{ key: "S1", fields: { 评级: null, 付款: "月结" } }],
  });
  const node = await agent.read("graph.node", { node: before.id });
  assert.deepEqual(node.fields, { 付款: "月结", 地区: "苏州" });
  assert.deepEqual([node.name, node.source], ["华星", "erp.csv"]);
  assert.deepEqual(
    node.links.map((l) => [l.direction, l.relation, l.node.name, l.fields]),
    [["out", "供应", "屏幕", { 单价: 120.5 }]],
  );
  const { items } = await agent.read("graph.history", { graph, node: "S1" });
  assert.deepEqual(
    items.map((c) => [c.action, c.relation]),
    [
      ["updated", null],
      ["created", "供应"],
      ["created", null],
    ],
  );
  assert.deepEqual(items[0]?.changes, {
    "fields.付款": [null, "月结"],
    "fields.评级": [4, null],
  });
});

test("名称写错、两端不符或版本过时，整批不写", async () => {
  const { agent } = await supply();
  const apply = (input: object) => agent.do("graph.apply", { graph, ...input });
  const good = { key: "S9", type: "供应商" };
  await rejects(
    apply({ nodes: [good, { key: "X", type: "客户" }] }),
    "invalid_input",
    /没有定义 客户.*供应商/,
  );
  await rejects(
    apply({ nodes: [good], links: [{ from: "S9", relation: "供货", to: "P1" }] }),
    "invalid_input",
    /没有定义 供货.*供应、组成/,
  );
  await rejects(
    apply({ nodes: [good], links: [{ from: "S9", relation: "供应", to: "M1" }] }),
    "invalid_input",
    /平板.*是产品.*只能是 零件/,
  );
  await rejects(
    apply({ nodes: [good], links: [{ from: "S9", relation: "供应", to: "P7" }] }),
    "not_found",
  );
  await rejects(apply({ nodes: [good, { key: "P1", version: 9 }] }), "version_conflict");
  await rejects(apply({ nodes: [good, good] }), "invalid_input", /重复/);
  await rejects(apply({ nodes: [good, { key: "N1" }] }), "invalid_input", /须写明类型/);
  const { total } = await agent.read("graph.nodes", { graph });
  assert.equal(total, 6);

  // 只写名称时按名称识别，同名的另一类东西要另给 key。
  await apply({ nodes: [{ name: "苹果", type: "供应商", fields: { 地区: "美国" } }] });
  await rejects(apply({ nodes: [{ name: "苹果", type: "零件" }] }), "invalid_input", /另给 key/);
  await apply({ nodes: [{ key: "fruit", name: "苹果", type: "零件" }] });
});

test("Cypher 查询：展开周围、统计、只读，写入后查到新的", async () => {
  const { agent } = await supply();
  const query = async (query: string, parameters = {}) => {
    const { nodes, links, rows, warnings } = await agent.read("graph.query", {
      graph,
      query,
      parameters,
    });
    return { keys: nodes.map((n) => n.key).sort(), links: links.length, rows, warnings };
  };
  const around = (depth: string) => `MATCH p = (s {key: $key})-[*${depth}]-() RETURN p`;
  assert.deepEqual(await query(around("1"), { key: "S1" }), {
    ...{ keys: ["P1", "S1"], links: 1, rows: [], warnings: [] },
  });
  assert.deepEqual((await query(around("1..3"), { key: "S1" })).keys, ["M1", "P1", "P2", "S1"]);
  // 只返回关系时带上两端。
  assert.deepEqual((await query("MATCH ()-[r:供应]->() RETURN r")).keys, ["P1", "P2", "S1", "S2"]);
  assert.deepEqual(
    (await query("MATCH (s:供应商) WHERE s.评级 >= 4 RETURN s, s.地区 AS 地区")).rows,
    [[{ key: "S1", name: "华星", type: "供应商" }, "苏州"]],
  );
  assert.deepEqual(
    (await query("MATCH (s:供应商)-[r:供应]->() RETURN s.name, r.单价, s.source ORDER BY s.key"))
      .rows,
    [
      ["华星", 120.5, "erp.csv"],
      ["远东", null, "erp.csv"],
    ],
  );
  assert.deepEqual((await query("MATCH (n) RETURN count(n) AS n")).rows, [[6]]);

  // 写入、删除之后都查到最新的。
  await agent.do("graph.apply", { graph, nodes: [{ key: "M2", type: "产品", name: "手机" }] });
  assert.deepEqual((await query("MATCH (n:产品) RETURN n")).keys, ["M1", "M2"]);
  await agent.do("graph_node.delete", { graph, nodes: ["M2"] });
  assert.deepEqual((await query("MATCH (n:产品) RETURN n")).keys, ["M1"]);

  // 写错名称给出提示，定义了但没有数据的不算。
  await agent.do("graph.define", { graph, types: [{ name: "仓库" }] });
  assert.deepEqual((await query("MATCH (n:仓库) RETURN n")).warnings, []);
  assert.match((await query("MATCH (n:工厂) RETURN n")).warnings.join(), /工厂/);
  assert.match((await query("MATCH (n) RETURN n.fields")).warnings.join(), /fields/);
  const noted = "MATCH (n) WHERE n.body IS NOT NULL RETURN n.key, n.body";
  assert.deepEqual(await query(noted), { keys: [], links: 0, rows: [], warnings: [] });
  await agent.do("graph.apply", { graph, nodes: [{ key: "S1", body: "账期 60 天" }] });
  assert.deepEqual((await query(noted)).rows, [["S1", "账期 60 天"]]);

  for (const bad of [
    "MATCH (n) DETACH DELETE n",
    "CREATE (n:产品 {key: 'X'})",
    "MATCH (n RETURN n",
    "MATCH (n {key: $missing}) RETURN n",
    "LOAD CSV FROM 'file:///etc/passwd' AS line RETURN line",
    "LOAD CSV FROM 'http://127.0.0.1/' AS line RETURN line",
  ])
    await assert.rejects(query(bad), { code: "invalid_input" }, bad);
  assert.deepEqual((await query("MATCH (n) RETURN count(n) AS n")).rows, [[6]]);
});

test("Cypher 查询：放不下时注明，耗时太久会停下", async () => {
  const { agent } = await supply();
  const nodes = Array.from({ length: 499 }, (_, i) => ({ key: `N${i}`, type: "零件" }));
  await agent.do("graph.apply", { graph, nodes });
  const all = await agent.read("graph.query", { graph, query: "MATCH (n) RETURN n" });
  assert.deepEqual([all.nodes.length, all.truncated], [500, true]);
  const query = "MATCH (a), (b), (c), (d) RETURN count(*) AS n";
  await assert.rejects(agent.read("graph.query", { graph, query }), { code: "invalid_input" });
});

test("同一份图谱只载入一次，写入后只更新改动的；载入时不挡住其他读取", async (t) => {
  const { w, agent } = await supply();
  const { Database } = await import("@relate/relate");
  const open = t.mock.method(Database, "open");
  const count = async () =>
    (await agent.read("graph.query", { graph, query: "MATCH (n) RETURN count(n) AS n" })).rows;
  const done: string[] = [];
  const queries = [count(), count()].map((query) => query.then(() => done.push("查询")));
  await agent.read("graph.get", { graph }).then(() => done.push("别的读取"));
  await Promise.all(queries);
  assert.deepEqual(done, ["别的读取", "查询", "查询"]);
  await count();
  assert.equal(open.mock.callCount(), 1);

  /** 引擎里的全部内容。更新过的须与重新载入的一样。 */
  const everything = async () => {
    const read = async (query: string) => (await agent.read("graph.query", { graph, query })).rows;
    return [
      await read("MATCH (n) RETURN labels(n) AS t, properties(n) AS p ORDER BY n.key"),
      await read(
        "MATCH (a)-[r]->(b) RETURN a.key AS f, type(r) AS t, b.key AS k, properties(r) AS p ORDER BY f, t, k",
      ),
    ];
  };
  const steps: (() => Promise<unknown>)[] = [
    () => agent.do("graph.apply", { graph, nodes: [{ key: "S9", type: "供应商" }] }),
    () =>
      agent.do("graph.apply", {
        graph,
        nodes: [{ key: "P1", type: "产品", fields: { 尺寸: 11 } }],
        links: [{ from: "S9", relation: "供应", to: "P2", fields: { 单价: 3 } }],
      }),
    // 内容没变，只有确认时间变了。
    () => agent.do("graph.apply", { graph, nodes: [{ key: "P3" }] }),
    () =>
      agent.do("graph_link.delete", { graph, links: [{ from: "S2", relation: "供应", to: "P2" }] }),
    () => agent.do("graph_node.merge", { graph, from: ["S9"], into: "S2" }),
    () => agent.do("graph_node.delete", { graph, nodes: ["M1"] }),
    () => agent.do("graph_node.restore", { graph, nodes: ["M1"] }),
  ];
  const patched = [];
  for (const step of steps) {
    w.clock += 1000;
    await step();
    patched.push(await everything());
  }
  assert.equal(open.mock.callCount(), 1);
  // 改名后重新载入整份，内容应与一路更新过来的相同。
  await agent.do("graph.define", { graph, types: [{ name: "供应商", rename: "厂商" }] });
  const renamed = JSON.stringify(await everything());
  assert.equal(open.mock.callCount(), 2);
  assert.equal(renamed.replaceAll("厂商", "供应商"), JSON.stringify(patched.at(-1)));
});

test("结果很多时只取到上限；自己写了 LIMIT 或有注释的照常执行", async () => {
  const { agent } = await supply();
  const rows = async (query: string) => {
    const result = await agent.read("graph.query", { graph, query });
    return [result.rows.length, result.truncated];
  };
  assert.deepEqual(await rows("UNWIND range(1, 5000) AS n RETURN n"), [1000, true]);
  assert.deepEqual(await rows("UNWIND range(1, 5000) AS n RETURN n LIMIT 3"), [3, false]);
  assert.deepEqual(await rows("UNWIND range(1, 5) AS n RETURN n // 说明"), [5, false]);
});

test("图谱页生成的语句直接从数据库取，结果与引擎执行的相同", async (t) => {
  const { agent } = await supply();
  await agent.do("graph.apply", {
    graph,
    nodes: [
      { key: "P4", type: "零件", fields: { "单位`重": 2, 在售: true } },
      { key: "P5", type: "零件" },
    ],
    links: [{ from: "S2", relation: "供应", to: "P5" }],
  });
  await agent.do("graph_node.delete", { graph, nodes: ["P5"] });
  const { Database } = await import("@relate/relate");
  const open = t.mock.method(Database, "open");
  const query = async (text: string) => {
    const { ms: _, ...result } = await agent.read("graph.query", { graph, query: text });
    const sorted = (all: unknown[]) => all.map((one) => JSON.stringify(one)).sort();
    return {
      ...result,
      nodes: sorted(result.nodes),
      links: sorted(result.links),
      rows: sorted(result.rows),
    };
  };
  const statements = [
    "MATCH (n) RETURN n LIMIT 25",
    "MATCH (n:`零件`) RETURN n LIMIT 25",
    "MATCH (n:供应商) RETURN n LIMIT 25",
    "MATCH p=()-->() RETURN p LIMIT 25",
    "MATCH p=()-[:`供应`]->() RETURN p LIMIT 25",
    "MATCH (n) WHERE n.`评级` IS NOT NULL RETURN n, n.`评级` LIMIT 25",
    "MATCH (n) WHERE n.`单位``重` IS NOT NULL RETURN n, n.`单位``重` LIMIT 25",
    "MATCH (n) WHERE n.在售 IS NOT NULL RETURN n, n.在售 LIMIT 25",
    'MATCH (n) WHERE n.key IN ["S1", "P5", "没有"] RETURN n',
  ];
  const direct = [];
  for (const statement of statements) direct.push(await query(statement));
  assert.equal(open.mock.callCount(), 0);
  // 带注释的认不出，由引擎执行。
  for (const [at, statement] of statements.entries())
    assert.deepEqual(direct[at], await query(`${statement} // 引擎`), statement);
  assert.equal(open.mock.callCount(), 1);
  assert.equal((await query("MATCH (n:零件) RETURN n LIMIT 2")).records, 2);
  // 没有定义的名称也交给引擎，由它提示。
  assert.match((await query("MATCH (n:`没有`) RETURN n LIMIT 25")).warnings.join(), /没有/);
});

test("每次查询记下耗时和结果行数，出错的也在内", async () => {
  const { agent } = await supply();
  const query = (text: string) => agent.read("graph.query", { graph, query: text });
  await query("MATCH (n) RETURN count(n) AS n");
  await query("MATCH (n:零件) RETURN n LIMIT 25");
  await rejects(query("MATCH (n RETURN n"), "invalid_input");
  const log = await agent.read("graph.queries", { graph });
  assert.deepEqual(
    log.map(({ query, records, error }) => [query, records, error === null]),
    [
      ["MATCH (n RETURN n", 0, false],
      ["MATCH (n:零件) RETURN n LIMIT 25", 3, true],
      ["MATCH (n) RETURN count(n) AS n", 1, true],
    ],
  );
  assert.ok(log[2] && log[2].loadMs > 0 && log[2].loadMs <= log[2].ms);
  assert.equal(log[1]?.loadMs, 0);
  const slowest = await agent.read("graph.queries", { graph, order: "slowest", limit: 2 });
  assert.ok(slowest.length === 2 && Number(slowest[0]?.ms) >= Number(slowest[1]?.ms));
});

test("取一片图谱：各类型轮流取关系最多的，指定节点及其周围，略过已删除的", async () => {
  const { agent } = await supply();
  const view = async (input: object) => {
    const { nodes, links, truncated } = await agent.read("graph.view", { graph, ...input });
    return [nodes.map((n) => n.key).join(" "), links.length, truncated];
  };
  assert.deepEqual(await view({}), ["P1 M1 S1 P2 S2 P3", 4, false]);
  const few = await view({ limit: 2 });
  assert.match(String(few[0]), /^P1 (M1|S1)$/);
  assert.deepEqual(few.slice(1), [1, true]);
  assert.deepEqual(await view({ nodes: ["S1", "没有"] }), ["S1", 0, false]);
  assert.deepEqual(await view({ nodes: ["P1"], around: true }), ["P1 M1 S1", 2, false]);
  assert.deepEqual(await view({ nodes: ["P1"], around: true, limit: 2 }), ["P1 M1", 1, true]);
  await agent.do("graph_node.delete", { graph, nodes: ["M1"] });
  assert.deepEqual(await view({ nodes: ["P1", "M1"], around: true }), ["P1 S1", 1, false]);
});

test("查找：名称命中的在前，按属性、来源和确认时间筛选，逐页读取", async () => {
  const { w, agent } = await supply();
  const keys = async (input: object) =>
    (await agent.read("graph.nodes", { graph, ...input })).items.map((n) => n.key);
  await agent.do("graph.apply", { graph, nodes: [{ key: "P3", body: "与屏幕一起装配" }] });
  assert.deepEqual(await keys({ search: "屏幕" }), ["P1", "P3"]);
  assert.deepEqual(await keys({ search: "苏州" }), ["S1"]);
  assert.deepEqual(await keys({ fields: { 评级: 4 } }), ["S1"]);
  assert.deepEqual(await keys({ fields: { 评级: "4" } }), []);
  assert.deepEqual(await keys({ type: "供应商", source: "erp.csv" }), ["S1", "S2"]);
  const all = await keys({});
  const pages = [];
  for (let cursor: string | undefined; ; ) {
    const page = await agent.read("graph.nodes", { graph, limit: 4, ...(cursor && { cursor }) });
    pages.push(...page.items.map((n) => n.key));
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  assert.deepEqual(pages, all);

  // 同步时少了的一个，按确认时间找出来再删。
  const since = new Date(w.clock + 1).toISOString();
  await agent.do("graph.apply", {
    graph,
    source: "erp.csv",
    nodes: ["S1", "P1", "P2", "P3", "M1"].map((key) => ({ key })),
  });
  const gone = await keys({ source: "erp.csv", confirmedBefore: since });
  assert.deepEqual(gone, ["S2"]);
  assert.deepEqual(await agent.do("graph_node.delete", { graph, nodes: gone }), {
    deleted: 1,
    links: 1,
  });
  assert.deepEqual(await agent.do("graph_node.delete", { graph, nodes: gone }), {
    deleted: 0,
    links: 0,
  });
  assert.deepEqual(await keys({ deleted: true }), ["S2"]);
  assert.equal((await agent.read("graph.node", { graph, node: "P2" })).links.length, 1);
  await rejects(
    agent.do("graph.apply", { graph, links: [{ from: "S2", relation: "供应", to: "P3" }] }),
    "not_found",
  );
  // 恢复后关系还在。
  await agent.do("graph_node.restore", { graph, nodes: ["S2"] });
  assert.equal((await agent.read("graph.node", { graph, node: "P2" })).links.length, 2);
});

test("检查：过期、缺属性、多余属性、疑似重复、没有关系、两端不符", async () => {
  const { w, agent } = await supply();
  const kinds = async () =>
    Object.fromEntries(
      (await agent.read("graph.problems", { graph })).counts.map((c) => [c.kind, c.count]),
    );
  assert.deepEqual(await kinds(), { isolated: 1 });
  await agent.do("graph.apply", {
    graph,
    nodes: [{ key: "S3", type: "供应商", name: "华 星", fields: { 电话: "1" } }],
  });
  assert.deepEqual(await kinds(), {
    missing_field: 1,
    unknown_field: 1,
    duplicate: 1,
    isolated: 2,
  });
  await agent.do("graph.define", { graph, relations: [{ name: "组成", to: ["供应商"] }] });
  assert.equal((await kinds()).wrong_ends, 2);
  w.clock += 31 * 24 * 60 * 60 * 1000;
  assert.equal((await kinds()).stale, 3);
  const { items } = await agent.read("graph.problems", { graph, kind: "duplicate" });
  assert.deepEqual(
    items.map((p) => p.nodes.map((n) => n.key).sort()),
    [["S1", "S3"]],
  );
});

test("合并重复：关系、引用移过去，旧 key 再次同步只补空缺", async () => {
  const { w, agent } = await supply();
  await agent.do("graph.apply", {
    graph,
    nodes: [{ key: "S3", type: "供应商", name: "华星电子", fields: { 地区: "昆山", 电话: "1" } }],
    links: [
      { from: "S3", relation: "供应", to: "P1", fields: { 单价: 99 } },
      { from: "S3", relation: "供应", to: "P3" },
    ],
  });
  const old = await agent.read("graph.node", { graph, node: "S3" });
  const link = `[华星电子](/node/${old.id})`;
  await agent.do("comment.create", { issue: "WEB-42", body: `先问 ${link}` });
  const { node, dropped } = await agent.do("graph_node.merge", {
    graph,
    from: ["S3"],
    into: "S1",
  });
  assert.deepEqual(dropped, [
    { from: "S3", relation: null, other: null, field: "地区", kept: "苏州", dropped: "昆山" },
    { from: "S3", relation: "供应", other: "P1", field: "单价", kept: 120.5, dropped: 99 },
  ]);
  assert.deepEqual(node.fields, { 地区: "苏州", 电话: "1", 评级: 4 });
  assert.equal(node.degree, 2);
  const same = await agent.read("graph.node", { node: old.id });
  assert.equal(same.key, "S1");
  assert.equal(same.mentions[0]?.issue?.identifier, "WEB-42");
  assert.deepEqual(
    (await w.issue("WEB-42")).nodes.map((n) => n.key),
    ["S1"],
  );

  const synced = await agent.do("graph.apply", {
    graph,
    nodes: [{ key: "S3", type: "供应商", name: "华星电子", fields: { 地区: "昆山", 传真: "2" } }],
    links: [{ from: "S3", relation: "供应", to: "P1", fields: { 单价: 99, 起订: 10 } }],
  });
  const supplied = await agent.read("graph.query", {
    graph,
    query: "MATCH ({key: 'S1'})-[r]->({key: 'P1'}) RETURN r.`单价`, r.`起订`",
  });
  assert.deepEqual(supplied.rows, [[120.5, 10]]);
  assert.deepEqual(synced.nodes, { created: 0, updated: 1, unchanged: 0 });
  const after = await agent.read("graph.node", { graph, node: "S1" });
  assert.deepEqual([after.name, after.fields.地区, after.fields.传真], ["华星", "苏州", "2"]);
  await rejects(agent.do("graph_node.merge", { graph, from: ["S3"], into: "S1" }), "invalid_input");
  await rejects(agent.do("graph_node.merge", { graph, from: ["S1"], into: "S1" }), "invalid_input");
});

test("同步：列出改动，以及来源里已没有的节点和关系，自己不删", async () => {
  const { agent, input } = await supply();
  await agent.do("graph.apply", {
    graph,
    nodes: [{ key: "X1", type: "零件", name: "手工加的" }],
    links: [{ from: "S1", relation: "供应", to: "P3", source: "手工" }],
  });
  const [s1, , ...rest] = input.nodes ?? [];
  const sync = {
    graph,
    source: "erp.csv",
    nodes: [{ ...s1, fields: { 地区: "昆山", 评级: 4 } }, ...rest],
    links: (input.links ?? []).filter(({ from }) => from !== "S2" && from !== "P2"),
    complete: true,
  };
  const { nodes, changed, missing } = await agent.do("graph.apply", sync);
  assert.deepEqual(nodes, { created: 0, updated: 1, unchanged: 4 });
  assert.deepEqual(changed, [
    { node: "S1", relation: null, to: null, changes: { "fields.地区": ["苏州", "昆山"] } },
  ]);
  // S2 供应 P2 随 S2 删除，不另列；别的来源不受影响。
  assert.deepEqual(missing, {
    nodes: [{ key: "S2", name: "远东", type: "供应商" }],
    links: [{ from: "P2", relation: "组成", to: "M1" }],
    nodeCount: 1,
    linkCount: 1,
  });
  const removed = await agent.do("graph_node.delete", { graph, nodes: ["S2"] });
  assert.deepEqual(removed, { deleted: 1, links: 1 });
  await agent.do("graph_link.delete", { graph, links: missing?.links ?? [] });
  const again = await agent.do("graph.apply", sync);
  assert.deepEqual([again.missing?.nodeCount, again.missing?.linkCount], [0, 0]);
  await rejects(
    agent.do("graph.apply", { graph, complete: true, nodes: [{ key: "P1" }] }),
    "invalid_input",
    /来源/,
  );
});

test("正文引用节点：任务详情和领取响应带上它，节点列出来源，搜索能找到", async () => {
  const { w, agent } = await supply();
  const lead = w.as("lead");
  const { id, mentions } = await lead.read("graph.node", { graph, node: "S1" });
  assert.deepEqual(mentions, []);
  const issue = await w.issue("WEB-42");
  await lead.do("issue.update", {
    issue: "WEB-42",
    version: issue.version,
    description: `核对 [华星](https://signal.example/node/${id}) 的报价，不是 \`/node/${id}\``,
  });
  const [node] = (await w.issue("WEB-42")).nodes;
  assert.deepEqual([node?.name, node?.type, node?.fields.地区], ["华星", "供应商", "苏州"]);
  const { document } = await lead.do("document.create", {
    title: "采购",
    body: `[x](/node/${id})`,
  });
  const sources = (await lead.read("graph.node", { node: id })).mentions;
  assert.deepEqual(
    sources.map((m) => m.issue?.identifier ?? m.document?.title),
    ["采购", "WEB-42"],
  );
  await lead.do("document.update", { document: document.id, version: 1, body: "不再提" });
  assert.equal((await lead.read("graph.node", { node: id })).mentions.length, 1);

  const hits = await lead.read("search", { query: "苏州", kinds: ["graph_node"] });
  assert.deepEqual(
    hits.map((h) => [h.id, h.title]),
    [[id, "华星"]],
  );
  await lead.do("graph.archive", { graph });
  assert.deepEqual(await lead.read("search", { query: "苏州", kinds: ["graph_node"] }), []);
  await rejects(agent.do("graph.apply", { graph, nodes: [{ key: "S1" }] }), "not_allowed");
  assert.equal((await w.issue("WEB-42")).nodes.length, 1);
});

test("定义：改名保留节点，在用的不能移除，名称唯一", async () => {
  const { agent } = await supply();
  const define = (input: object) => agent.do("graph.define", { graph, ...input });
  const { graph: changed } = await define({
    types: [{ name: "供应商", rename: "厂商" }, { name: "仓库" }],
    relations: [{ name: "存放", from: ["零件"], to: ["仓库"] }],
  });
  assert.deepEqual(
    changed.types.map((t) => [t.name, t.nodes]),
    [
      ["厂商", 2],
      ["零件", 3],
      ["产品", 1],
      ["仓库", 0],
    ],
  );
  assert.deepEqual(changed.relations[0]?.from, ["厂商"]);
  assert.equal(new Set(changed.types.map((t) => t.color)).size, 4);
  await rejects(define({ removeTypes: ["零件"] }), "invalid_input", /还有/);
  await rejects(define({ removeRelations: ["供应"] }), "invalid_input", /还有/);
  await rejects(define({ types: [{ name: "仓库", rename: "零件" }] }), "invalid_input", /重复/);
  await rejects(define({ types: [{ name: "甲", rename: "零件" }] }), "invalid_input", /重复/);
  const { graph: trimmed } = await define({ removeTypes: ["仓库"], removeRelations: ["存放"] });
  assert.equal(trimmed.types.length, 3);

  await rejects(agent.do("graph.create", { name: graph }), "invalid_input", /已存在/);
  const { graph: renamed } = await agent.do("graph.update", {
    graph,
    version: trimmed.version,
    name: "采购",
  });
  assert.equal(renamed.name, "采购");
  await rejects(
    agent.do("graph.update", { graph: "采购", version: trimmed.version, name: "b" }),
    "version_conflict",
  );
});

test("删除关系记入历史，再次删除无变化", async () => {
  const { w, agent } = await supply();
  const links = [{ from: "S1", relation: "供应", to: "P1" }];
  await w.step(() => agent.do("graph_link.delete", { graph, links }), ["graph.updated"]);
  await w.step(() => agent.do("graph_link.delete", { graph, links }), []);
  const [last] = (await agent.read("graph.history", { graph, node: "P1" })).items;
  assert.deepEqual([last?.action, last?.relation, last?.node.key], ["deleted", "供应", "S1"]);
  assert.equal((await agent.read("graph.get", { graph })).links, 3);
});
