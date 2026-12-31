import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { test } from "node:test";
import { promisify } from "node:util";
import { parseAst } from "vite";

const root = new URL("../", import.meta.url);
const HAN = /[\p{Script=Han}、，：；。（）「」]/u;

interface Node {
  type: string;
  start: number;
  [key: string]: unknown;
}
const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && "type" in value;

/** 没有写成 tr(中文, 英文) 的中文。只进日志的 new Error 除外。 */
function untranslated(node: Node): Node[] {
  const callee = node.callee as { name?: string } | undefined;
  if (node.type === "CallExpression" && callee?.name === "tr") return [];
  if (node.type === "NewExpression" && callee?.name === "Error") return [];
  const own =
    node.type === "TemplateElement"
      ? (node.value as { raw: string }).raw
      : ["Literal", "JSXText"].includes(node.type)
        ? node.value
        : null;
  if (typeof own === "string" && HAN.test(own)) return [node];
  return Object.values(node).flat().filter(isNode).flatMap(untranslated);
}

test("界面、报错和说明都有英文", async () => {
  // 语言名称本来就用各自的文字；内置视图的原名在迁移里，显示时另有英文；
  // parse-date 里的中文用来识别输入，不显示，中英文写法都认（见 parse-date.test.ts）。
  const except = /i18n\.ts$|db\/migrations|lib\/parse-date\.ts$/;
  for (const directory of ["src", "web/src"]) {
    const names = await readdir(new URL(directory, root), { recursive: true });
    for (const name of names) {
      const file = `${directory}/${name}`;
      if (!/\.tsx?$/.test(name) || except.test(file)) continue;
      const code = await readFile(new URL(file, root), "utf8");
      const program = parseAst(code, { lang: name.endsWith("x") ? "tsx" : "ts" });
      const places = untranslated(program as unknown as Node).map(
        ({ start }) => `${file}:${code.slice(0, start).split("\n").length}`,
      );
      assert.deepEqual(places, []);
    }
  }
});

test("SIGNAL_LANG=en 时，工具、参数和服务说明以及 Skills 都是英文", async () => {
  const script = `
    import { z } from "zod";
    import { operations, queries } from "./src/contract/index.ts";
    import { INSTRUCTIONS } from "./src/mcp/server.ts";
    import { loadSignalSkills } from "./src/mcp/index.ts";
    import { find, listTools } from "./src/mcp/tools.ts";
    await loadSignalSkills();
    for (const d of [...Object.values(operations), ...Object.values(queries)])
      console.log(d.summary, JSON.stringify([
        z.toJSONSchema(d.input, { io: "input" }), z.toJSONSchema(d.output),
      ]));
    console.log(INSTRUCTIONS);
    const caller = { memberId: "m1", kind: "human", session: null };
    console.log(JSON.stringify(listTools(caller)));
    for (const query of ["", "view.create file.create", "zzz"]) console.log(find(caller, { query }));
  `;
  const { stdout } = await promisify(execFile)(
    process.execPath,
    ["--input-type=module", "-e", script],
    { cwd: root, env: { ...process.env, SIGNAL_LANG: "en" }, maxBuffer: 2 ** 26 },
  );
  assert.match(stdout, /Signal manages projects/);
  assert.equal(HAN.exec(stdout)?.[0], undefined);
});

test("每个 Skill 都有中英文", async () => {
  const skills = (locale: string) => readdir(new URL(`src/mcp/skills/${locale}`, root));
  assert.deepEqual(await skills("en"), await skills("zh"));
  for (const name of await skills("en")) {
    const text = await readFile(new URL(`src/mcp/skills/en/${name}/SKILL.md`, root), "utf8");
    assert.doesNotMatch(text, HAN);
  }
});
