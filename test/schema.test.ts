import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { Filter, operations, queries } from "../src/contract/index.ts";
import { openDatabase } from "../src/db/open.ts";

test("迁移可执行，事实视图可查询", async () => {
  const db = await openDatabase(":memory:");
  assert.deepEqual(await db.selectFrom("issue_fact").selectAll().execute(), []);
  await db.destroy();
});

test("所有操作和查询都能导出 JSON Schema", () => {
  for (const definition of [...Object.values(operations), ...Object.values(queries)]) {
    assert.ok(z.toJSONSchema(definition.input, { io: "input" }));
    assert.ok(z.toJSONSchema(definition.output));
  }
});

test("筛选条件可嵌套，未知字段被拒绝", () => {
  const filter = {
    all: [
      { field: "phase", op: "not_in", values: ["done", "canceled"] },
      {
        any: [
          { field: "label", op: "all", values: ["a", "b"] },
          { field: "blocked", op: "is", value: true },
        ],
      },
    ],
  };
  assert.deepEqual(Filter.parse(filter), filter);
  assert.equal(Filter.safeParse({ field: "unknown", op: "in", values: ["x"] }).success, false);
});
