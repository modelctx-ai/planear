import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { type Caller, operations, queries } from "../../src/contract/index.ts";
import { INSTRUCTIONS } from "../../src/mcp/server.ts";
import { DIRECT, find, listTools, resolveCall } from "../../src/mcp/tools.ts";

/** 工具清单不随功能增长，新增的操作自动可查可用。规则见 docs/mcp-tools.md。 */

const human: Caller = { memberId: "m1", kind: "human", session: { key: "a" } };
const agent: Caller = { ...human, kind: "agent" };
const GATEWAY = ["signal_find", "signal_read", "signal_write", "signal_delete"];
const all = [...Object.keys(operations), ...Object.keys(queries)];
const gate = (name: string) => {
  if (name in queries) return "signal_read";
  return name.endsWith(".delete") ? "signal_delete" : "signal_write";
};
const top = (query: string, caller = agent) => find(caller, { query }).split(/[：:]/, 1)[0];

test("清单固定为常用操作和四个通用入口", () => {
  assert.deepEqual(
    listTools(agent).map((tool) => tool.name),
    [...DIRECT.map((name) => name.replaceAll(".", "_")), ...GATEWAY],
  );
  assert.equal(
    DIRECT.length,
    20,
    "新功能经 signal_find 即可使用，不要加进清单，见 docs/mcp-tools.md",
  );
});

test("清单占用的上下文有上限，中英文相同", async () => {
  // 只计算模型看得到的部分：名称、说明和入参。
  const script = `
    import { listTools } from "./src/mcp/tools.ts";
    const tools = listTools({ memberId: "m1", kind: "agent", session: null });
    console.log(JSON.stringify(tools.map((t) => [t.name, t.description, t.inputSchema])).length);
  `;
  const size = async (locale: string) => {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ["--input-type=module", "-e", script],
      {
        cwd: fileURLToPath(new URL("../../", import.meta.url)),
        env: { ...process.env, SIGNAL_LANG: locale },
      },
    );
    return Number(stdout);
  };
  const [zh, en] = await Promise.all([size("zh"), size("en")]);
  assert.ok(zh <= 24_000, `中文 ${zh} 字符`);
  assert.ok(en <= 34_000, `英文 ${en} 字符`);
});

test("每个操作都能按名称查到写法，并经对应入口调用", () => {
  for (const name of all) {
    const text = find(human, { query: name });
    assert.ok(text.startsWith(name), name);
    // 写法里的筛选条件共用一份，单个操作不应再有几千字符的说明。
    const own = text.split("\n\n")[0] ?? "";
    assert.ok(own.length <= 4000, `${name} 的写法有 ${own.length} 字符，应精简入参说明`);
    const call = resolveCall(human, gate(name), { operation: name, input: { a: 1 } });
    assert.equal(call?.entry.name, name);
    assert.deepEqual(call?.args, { a: 1 });
    // 已在用的旧工具名继续有效。
    assert.equal(resolveCall(human, name.replaceAll(".", "_"), {})?.entry.name, name);
  }
});

test("按用途能找到操作", () => {
  const expected = {
    定时重复: "recurrence.create",
    归档项目: "project.archive",
    上传截图: "file.create",
    收藏: "favorite.list",
    snooze: "inbox.snooze",
    删除评论: "comment.delete",
    "delete an issue": "issue.delete",
    批量修改任务: "issue.update_many",
  };
  for (const [query, name] of Object.entries(expected)) assert.equal(top(query), name, query);
  // 同时查操作和对象：操作给写法，对象列出它的全部操作。
  const mixed = find(agent, { query: "view.create label" });
  assert.match(mixed, /^view\.create：.*\n.*input:[\s\S]*type Filter =/);
  assert.match(mixed, /\nlabel\.create：/);
  // 本机路径只在 stdio 接入时可用，其他时候不介绍。
  assert.match(find(agent, { query: "file.create" }, true), /path\?:/);
  assert.doesNotMatch(find(agent, { query: "file.create" }), /path\?:/);
  assert.match(find(agent, { query: "量子纠缠" }), /^没有匹配的操作/);
});

test("留空时列出全部操作，只有人能用的不列给 Agent", () => {
  const listed = (caller: Caller) => all.filter((n) => find(caller, {}).includes(`\n${n}：`));
  assert.deepEqual(listed(human), all);
  const hidden = all.filter((name) => !listed(agent).includes(name));
  assert.ok(hidden.includes("question.answer") && hidden.includes("claim.revoke"));
  assert.ok(hidden.length < 20);
});

test("说明和 Skills 中，带下划线的是清单里的工具，带点的是真实的操作", async () => {
  const tools = new Set(listTools(agent).map((tool) => tool.name));
  const objects = new Set(all.map((name) => name.split(".", 1)[0]));
  const texts = [INSTRUCTIONS];
  const skills = new URL("../../src/mcp/skills/", import.meta.url);
  for (const file of await readdir(skills, { recursive: true })) {
    if (file.endsWith("SKILL.md")) texts.push(await readFile(new URL(file, skills), "utf8"));
  }
  assert.equal(texts.length, 7);
  const notTools = new Set(["claim_lost", "review_mode"]);
  for (const text of texts) {
    for (const [name] of text.matchAll(/(?<![\w.])[a-z]+_[a-z_]+(?![\w.])/g)) {
      const known = !objects.has(name.split("_", 1)[0]) || notTools.has(name) || tools.has(name);
      assert.ok(known, `${name} 不在清单里，应写成带点的操作名`);
    }
    for (const [name] of text.matchAll(/(?<![\w./])[a-z_]+\.[a-z_]+(?![\w./])/g)) {
      if (!objects.has(name.split(".", 1)[0])) continue;
      assert.ok(all.includes(name), `没有操作 ${name}`);
    }
  }
});
