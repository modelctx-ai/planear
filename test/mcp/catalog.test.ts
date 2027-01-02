import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { type Caller, operations, queries } from "../../src/contract/index.ts";
import { entries } from "../../src/mcp/entries.ts";
import { INSTRUCTIONS } from "../../src/mcp/server.ts";
import { entryFor, find, listTools } from "../../src/mcp/tools.ts";

/** 工具清单不随功能增长，新增的操作自动可查可用。规则见 docs/mcp-tools.md。 */

const human: Caller = { memberId: "m1", kind: "human", session: { key: "a" } };
const agent: Caller = { ...human, kind: "agent" };
const all = [...Object.keys(operations), ...Object.keys(queries)];
const gate = (name: string) => {
  if (name in queries) return "signal_read" as const;
  return name.endsWith(".delete") ? ("signal_delete" as const) : ("signal_write" as const);
};
const top = (query: string, caller = agent) => find(caller, { query }).split(/[：:]/, 1)[0];

test("清单固定为查找加读、写、删除", () => {
  assert.deepEqual(
    listTools(agent).map((tool) => tool.name),
    ["signal_find", "signal_read", "signal_write", "signal_delete"],
  );
  // 标了就会让没用到 Signal 的会话也载入全部说明。
  assert.doesNotMatch(JSON.stringify(listTools(agent)), /alwaysLoad/);
});

test("清单和服务说明占用的上下文有上限，中英文相同", async () => {
  // 只计算模型看得到的部分：名称、说明和入参。
  const script = `
    import { INSTRUCTIONS } from "./src/mcp/server.ts";
    import { listTools } from "./src/mcp/tools.ts";
    const tools = listTools({ memberId: "m1", kind: "agent", session: null });
    console.log(JSON.stringify([
      JSON.stringify(tools.map((t) => [t.name, t.description, t.inputSchema])).length,
      ...[INSTRUCTIONS, ...tools.map((t) => t.description)].map((text) => text.length),
    ]));
  `;
  for (const locale of ["zh", "en"]) {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ["--input-type=module", "-e", script],
      {
        cwd: fileURLToPath(new URL("../../", import.meta.url)),
        env: { ...process.env, SIGNAL_LANG: locale },
      },
    );
    const [total, ...texts] = JSON.parse(stdout) as [number, ...number[]];
    assert.ok(total <= 9_000, `${locale} 共 ${total} 字符`);
    // Claude Code 截掉 2048 字符以后的内容。超出时先减少 COMMON 中的入参。
    for (const length of texts) assert.ok(length <= 2048, `${locale} 有一段说明 ${length} 字符`);
  }
});

test("操作名都写在对应入口的说明里", () => {
  const listed = (caller: Caller) =>
    listTools(caller).flatMap(({ name, description = "" }) => {
      const [line = ""] = /(?<=操作：).+/.exec(description) ?? [];
      return line.split(" ").flatMap((one) => {
        const [, object, actions] = /^(\w+)\.\{(.+)\}$/.exec(one) ?? [];
        const names = actions ? actions.split(",").map((action) => `${object}.${action}`) : [one];
        return names.filter(Boolean).map((operation) => `${operation} ${name}`);
      });
    });
  assert.deepEqual(listed(human).sort(), all.map((name) => `${name} ${gate(name)}`).sort());
  assert.ok(!listed(agent).some((one) => one.startsWith("question.answer ")));
});

test("每个操作都能按名称查到写法，并经对应入口调用", () => {
  for (const name of all) {
    const text = find(human, { query: name });
    assert.ok(text.startsWith(name), name);
    // 写法里的筛选条件共用一份，单个操作不应再有几千字符的说明。
    const own = text.split("\n\n")[0] ?? "";
    assert.ok(own.length <= 4000, `${name} 的写法有 ${own.length} 字符，应精简入参说明`);
    assert.ok(own.includes(`\n[${gate(name)}] `), name);
    assert.equal(entryFor(human, gate(name), name).name, name);
    assert.equal(entryFor(human, gate(name), name.replaceAll(".", "_")).name, name);
    // 已在用的旧工具名继续有效。
    assert.equal(entries.get(name.replaceAll(".", "_"))?.name, name);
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

test("说明和 Skills 提到的工具和操作都存在", async () => {
  const tools = new Set(listTools(agent).map((tool) => tool.name));
  const objects = new Set(all.map((name) => name.split(".", 1)[0]));
  const texts = [INSTRUCTIONS];
  const skills = new URL("../../src/mcp/skills/", import.meta.url);
  for (const file of await readdir(skills, { recursive: true })) {
    if (file.endsWith("SKILL.md")) texts.push(await readFile(new URL(file, skills), "utf8"));
  }
  assert.equal(texts.length, 9);
  const notTools = new Set(["claim_lost", "review_mode"]);
  for (const text of texts) {
    for (const [name] of text.matchAll(/(?<![\w.])[a-z]+_[a-z_]+(?![\w.])/g)) {
      const known = !objects.has(name.split("_", 1)[0]) || notTools.has(name) || tools.has(name);
      assert.ok(known, `${name} 不是工具，操作名要写成带点的`);
    }
    for (const [name] of text.matchAll(/(?<![\w./])[a-z_]+\.[a-z_]+(?![\w./])/g)) {
      if (!objects.has(name.split(".", 1)[0])) continue;
      assert.ok(all.includes(name), `没有操作 ${name}`);
    }
  }
});
