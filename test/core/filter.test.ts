import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { Filter, SignalError, type Sort } from "../../src/contract/index.ts";
import { startOfDay } from "../../src/core/filter/day.ts";
import {
  compileFilter,
  orderIssues,
  pageIssues,
  resolveFilter,
} from "../../src/core/filter/index.ts";
import type { Db } from "../../src/db/open.ts";
import { openSample } from "./sample.ts";

let db: Db;
before(async () => {
  db = await openSample();
});
after(() => db.destroy());

const viewer = (memberId = "lead", now = "2026-01-10T01:00:00.000Z") => ({
  memberId,
  now: new Date(now),
});

async function ids(filter: Filter | undefined, as = viewer()) {
  const input = filter && Filter.parse(filter);
  const { ids, total } = await pageIssues(db, { filter: input, limit: 100 }, as);
  assert.equal(total, ids.length);
  return ids.sort();
}

/** 在事务里临时改动，结束后回滚。 */
async function rolledBack(run: (trx: Db) => Promise<void>) {
  const outer = db;
  const done = new Error("rollback");
  await outer
    .transaction()
    .execute(async (trx) => {
      db = trx;
      await run(trx);
      throw done;
    })
    .catch((error) => {
      if (error !== done) throw error;
    })
    .finally(() => {
      db = outer;
    });
}

const unfinished: Filter = { field: "phase", op: "not_in", values: ["done", "canceled"] };
const todo: Filter = { field: "phase", op: "in", values: ["todo"] };
const is = (field: "blocked" | "claimable" | "unattended" | "stalled" | "leaf", value = true) =>
  ({ field, op: "is", value }) as Filter;
const label = (op: "any" | "all" | "none", ...values: string[]): Filter => ({
  field: "label",
  op,
  values,
});

test("标准样例的验收查询", async (t) => {
  const cases: [string, Filter, string[], string?][] = [
    [
      "跨项目 · 搜索",
      { all: [unfinished, label("any", "领域/搜索")] },
      ["API-7", "WEB-40", "WEB-42", "WEB-43"],
    ],
    [
      "前端 · 待办且依赖已满足",
      {
        all: [
          todo,
          label("any", "领域/前端"),
          { field: "dependencies_satisfied", op: "is", value: true },
        ],
      },
      ["WEB-45"],
    ],
    ...(["lead", "review"] as const).map((who): [string, Filter, string[], string] => [
      `我的待审核 @${who}`,
      {
        all: [
          { field: "assignee", op: "in", values: ["me"] },
          { field: "phase", op: "in", values: ["in_review"] },
        ],
      },
      [who === "lead" ? "WEB-43" : "API-7"],
      who,
    ]),
    ["等你答复", { field: "question_addressee", op: "in", values: ["me"] }, ["WEB-43"]],
    ["等你答复，其他人", { field: "question_addressee", op: "in", values: ["me"] }, [], "review"],
    ["可领取", is("claimable"), ["API-8", "WEB-45"]],
    ["未接手", is("unattended"), []],
    [
      "高优阻塞",
      { all: [{ field: "priority", op: "in", values: ["urgent", "high"] }, is("blocked")] },
      ["WEB-42"],
    ],
    [
      "组合条件",
      {
        all: [
          unfinished,
          {
            any: [
              label("any", "类型/缺陷"),
              {
                all: [
                  label("all", "领域/前端", "领域/搜索"),
                  { field: "priority", op: "in", values: ["high"] },
                ],
              },
            ],
          },
        ],
      },
      ["WEB-42", "WEB-45"],
    ],
    [
      "排除与空值",
      { all: [{ field: "assignee", op: "empty" }, label("none", "领域/前端", "领域/搜索")] },
      ["API-8", "WEB-44"],
    ],
    ["分类遗漏", { field: "label_group", op: "empty", value: "类型" }, ["WEB-44"]],
    [
      "父子范围",
      { all: [{ field: "parent", op: "in", values: ["WEB-40"] }, unfinished] },
      ["WEB-42"],
    ],
  ];
  for (const [name, filter, expected, who] of cases) {
    await t.test(name, async () => assert.deepEqual(await ids(filter, viewer(who)), expected));
  }
});

test("每个条件都能执行，正反两面互补", async () => {
  const all = await ids(undefined);
  const flags = [
    "top_level",
    "sub_issue",
    "leaf",
    "has_upstream",
    "dependencies_satisfied",
    "blocked",
    "claimable",
    "unattended",
    "open_question",
    "pending_review",
    "stalled",
  ];
  const pairs: [unknown, unknown][] = [
    ...flags.map((field): [unknown, unknown] => [
      { field, op: "is", value: true },
      { field, op: "is", value: false },
    ]),
    ...(
      [
        ["project", "WEB"],
        ["phase", "todo"],
        ["status", "WEB/todo"],
        ["priority", "high"],
        ["creator", "@lead"],
        ["assignee", "@lead"],
        ["claimant", "me"],
      ] as const
    ).map(([field, value]): [unknown, unknown] => [
      { field, op: "in", values: [value] },
      { field, op: "not_in", values: [value] },
    ]),
    [label("any", "领域/搜索"), label("none", "领域/搜索")],
    [
      { field: "assignee", op: "empty" },
      { field: "assignee", op: "not_empty" },
    ],
  ];
  for (const [yes, no] of pairs) {
    const [a, b] = [await ids(yes as Filter), await ids(no as Filter)];
    assert.deepEqual([...a, ...b].sort(), all, JSON.stringify(yes));
  }
  assert.deepEqual(await ids({ field: "assignee_kind", op: "is", value: "human" }), [
    "WEB-40",
    "WEB-43",
  ]);
  assert.deepEqual(await ids({ field: "creator_kind", op: "is", value: "agent" }), []);
  assert.deepEqual(await ids({ field: "claimant_session", op: "in", values: ["@lead/web"] }), [
    "WEB-40",
  ]);
  assert.deepEqual(await ids({ field: "label", op: "empty" }), ["WEB-44"]);
  assert.deepEqual(await ids(is("leaf", false)), ["WEB-40"]);
});

test("停滞严格超过项目时长，等待阻塞答复时不算", () =>
  rolledBack(async (trx) => {
    assert.deepEqual(await ids(is("stalled"), viewer("lead", "2026-01-10T02:00:00.000Z")), []);
    const late = viewer("lead", "2026-01-10T02:00:00.001Z");
    assert.deepEqual(await ids(is("stalled"), late), ["WEB-40"]);
    await trx.updateTable("question").set({ issue_id: "WEB-40" }).execute();
    assert.deepEqual(await ids(is("stalled"), late), []);
  }));

test("归档默认排除，条件中出现 archived 时按条件", () =>
  rolledBack(async (trx) => {
    const now = "2026-01-10T00:30:00.000Z";
    await trx.updateTable("issue").set({ archived_at: now }).where("id", "=", "WEB-45").execute();
    assert.equal((await ids(undefined)).length, 7);
    assert.deepEqual(await ids(label("any", "bug")), []);
    assert.deepEqual(await ids({ field: "archived", op: "is", value: "only" }), ["WEB-45"]);
    assert.equal((await ids({ field: "archived", op: "is", value: "all" })).length, 8);
  }));

test("搜索：编号精确，其余按词匹配标题和描述", () =>
  rolledBack(async (trx) => {
    const search = (value: string) => ids({ field: "text", op: "matches", value });
    await trx
      .updateTable("issue")
      .set({ description: "处理 UTF-8 与 100% 宽度，另见 WEB-4" })
      .where("id", "=", "API-8")
      .execute();
    assert.deepEqual(await search("web-42"), ["WEB-42"]);
    assert.deepEqual(await search("WEB-4"), []);
    assert.deepEqual(await search("utf-8"), ["API-8"]);
    assert.deepEqual(await search("100%"), ["API-8"]);
    assert.deepEqual(await search("_"), []);
    assert.deepEqual(await search("高亮 搜索"), ["WEB-42"]);
  }));

test("日期按工作空间时区，含首尾两日", () =>
  rolledBack(async (trx) => {
    const created = (from?: string, to?: string) =>
      ids({ field: "created", op: "between", ...(from && { from }), ...(to && { to }) });
    await trx
      .updateTable("issue")
      .set({ created_at: "2026-01-10T16:30:00.000Z", due_date: "2026-02-01" })
      .where("id", "=", "API-8")
      .execute();
    assert.deepEqual(await created("2026-01-11"), []);
    await trx.updateTable("workspace").set({ time_zone: "Asia/Shanghai" }).execute();
    assert.deepEqual(await created("2026-01-11", "2026-01-11"), ["API-8"]);
    assert.equal((await created(undefined, "2026-01-10")).length, 7);
    const due = (from: string, to: string) => ids({ field: "due", op: "between", from, to });
    assert.deepEqual(await due("2026-02-01", "2026-02-01"), ["API-8"]);
    assert.equal((await ids({ field: "due", op: "empty" })).length, 7);
  }));

test("相对日期按工作空间时区的今天代入", () =>
  rolledBack(async (trx) => {
    const due = (range: { from?: string; to?: string }, now?: string) =>
      ids({ field: "due", op: "between", ...range }, viewer("lead", now));
    await trx
      .updateTable("issue")
      .set({ created_at: "2026-01-08T12:00:00.000Z", due_date: "2026-01-11" })
      .where("id", "=", "API-8")
      .execute();
    assert.deepEqual(await due({ to: "today" }), []);
    assert.deepEqual(await due({ to: "today" }, "2026-01-11T00:00:00.000Z"), ["API-8"]);
    assert.deepEqual(await due({ from: "today", to: "today+1" }), ["API-8"]);
    const created = (day: string) => ids({ field: "created", op: "between", from: day, to: day });
    assert.deepEqual(await created("today-2"), ["API-8"]);
    await trx.updateTable("workspace").set({ time_zone: "Asia/Shanghai" }).execute();
    assert.deepEqual(await due({ to: "today" }, "2026-01-10T16:00:00.000Z"), ["API-8"]);
    for (const to of ["tomorrow", "today-", "today+1.5", "2026-02-30"]) {
      assert.equal(Filter.safeParse({ field: "due", op: "between", to }).success, false, to);
    }
  }));

test("夏令时切换日的边界", () => {
  assert.equal(startOfDay("2026-03-08", "America/New_York"), "2026-03-08T05:00:00.000Z");
  assert.equal(startOfDay("2026-03-08", "America/New_York", 1), "2026-03-09T04:00:00.000Z");
});

test("失效引用和空条件指出位置，不扩大结果", async () => {
  const rejects = (filter: Filter, code: string, path: string) =>
    assert.rejects(ids(filter), (error) => {
      assert.ok(error instanceof SignalError);
      assert.deepEqual([error.code, error.facts.path], [code, path]);
      return true;
    });
  await rejects({ any: [todo, label("any", "领域/搜索", "没有")] }, "not_found", "any[1].");
  await assert.rejects(ids(label("any", "搜索")), /是否指 领域\/搜索/);
  await rejects({ field: "created", op: "between" }, "invalid_input", "");
  await rejects({ field: "text", op: "matches", value: " " }, "invalid_input", "");
});

test("保存用的条件改为稳定 ID，保留 me", async () => {
  assert.deepEqual(
    await resolveFilter(db, {
      all: [
        { field: "assignee", op: "in", values: ["me", "@codex", "codex"] },
        { field: "status", op: "in", values: ["WEB/todo"] },
      ],
    }),
    {
      all: [
        { field: "assignee", op: "in", values: ["me", "codex"] },
        { field: "status", op: "in", values: ["WEB-todo"] },
      ],
    },
  );
});

test("各种排序下逐条翻页不重不漏，空截止日在最后", () =>
  rolledBack(async (trx) => {
    for (const [id, due_date] of [
      ["WEB-41", "2026-03-01"],
      ["API-8", "2026-02-01"],
    ] as const) {
      await trx.updateTable("issue").set({ due_date }).where("id", "=", id).execute();
    }
    const walk = async (sort?: Sort[]) => {
      const seen: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await pageIssues(db, { sort, limit: 3, cursor }, viewer());
        assert.equal(page.total, 8);
        seen.push(...page.ids);
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      const ordered = await orderIssues(db.selectFrom("issue").select("issue.id"), sort).execute();
      assert.deepEqual(
        seen,
        ordered.map((row) => row.id),
      );
      return seen;
    };
    const first = await walk();
    assert.deepEqual(first.slice(0, 4), ["WEB-45", "API-7", "WEB-40", "WEB-42"]);
    assert.deepEqual((await walk([{ field: "due", direction: "asc" }])).slice(0, 2), [
      "API-8",
      "WEB-41",
    ]);
    assert.deepEqual((await walk([{ field: "due", direction: "desc" }])).slice(0, 2), [
      "WEB-41",
      "API-8",
    ]);
    assert.equal((await walk([{ field: "identifier", direction: "desc" }]))[0], "WEB-45");
    for (const field of ["created", "updated"] as const) await walk([{ field, direction: "asc" }]);

    const { nextCursor } = await pageIssues(db, { limit: 1 }, viewer());
    const mismatched = {
      sort: [{ field: "due", direction: "asc" }] as Sort[],
      limit: 1,
      cursor: nextCursor ?? "",
    };
    await assert.rejects(pageIssues(db, mismatched, viewer()), { code: "invalid_input" });
  }));

test("可在事务内叠加编号范围，供事件判断少量 Issue", () =>
  rolledBack(async (trx) => {
    const where = await compileFilter(trx, is("claimable"), viewer());
    const match = () =>
      trx
        .selectFrom("issue")
        .select("issue.id")
        .where("issue.id", "in", ["WEB-42", "WEB-45"])
        .where(where)
        .execute();
    assert.deepEqual(await match(), [{ id: "WEB-45" }]);
    await trx.deleteFrom("dependency").execute();
    assert.equal((await match()).length, 2);
  }));

test("评论单独搜索，各词须在同一条评论中", () =>
  rolledBack(async (trx) => {
    for (const [id, issue_id, body] of [
      ["c1", "WEB-42", "高亮 字段用 100% 宽"],
      ["c2", "WEB-45", "高亮"],
      ["c3", "WEB-45", "字段"],
    ] as const) {
      const row = { id, issue_id, body, session_id: "lead/s", seq: 1, created_at: "2026-01-10" };
      await trx.insertInto("comment").values(row).execute();
    }
    const comment = (value: string) => ids({ field: "comment", op: "matches", value });
    assert.deepEqual(await comment("高亮"), ["WEB-42", "WEB-45"]);
    assert.deepEqual(await comment("字段 高亮"), ["WEB-42"]);
    assert.deepEqual(await comment("100%"), ["WEB-42"]);
    assert.deepEqual(await ids({ field: "text", op: "matches", value: "100%" }), []);
  }));
