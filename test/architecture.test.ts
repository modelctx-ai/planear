import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join, posix } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");

/** 文件路径 → 它引用的本仓库文件，含仅引用类型的。 */
async function importsOf(directory: string): Promise<Map<string, string[]>> {
  const names = await readdir(join(root, directory), { recursive: true });
  const graph = new Map<string, string[]>();
  for (const name of names.filter((n) => /\.tsx?$/.test(n))) {
    const file = posix.join(directory, name.replaceAll("\\", "/"));
    const source = await readFile(join(root, file), "utf8");
    const found = source.matchAll(/(?:from|import)\s*\(?\s*"(\.[^"]+)"/g);
    graph.set(
      file,
      [...found].map(([, to = ""]) => posix.join(posix.dirname(file), to)),
    );
  }
  return graph;
}

const layer = (file: string) => file.split("/").slice(0, 2).join("/");

/** 每一层可以引用的下层。 */
const LOWER: Record<string, string[]> = {
  "src/contract": [],
  "src/db": ["src/contract"],
  "src/core": ["src/db", "src/contract"],
  "src/events": ["src/core", "src/db", "src/contract"],
  "src/links": ["src/core", "src/db", "src/contract"],
  "src/files": ["src/core", "src/db", "src/contract"],
  "src/graphql": ["src/core", "src/contract"],
  "src/mcp": ["src/events", "src/core", "src/contract"],
};
/** 网页各目录由低到高，只能引用排在前面的。 */
const WEB = ["lib", "ui", "common", "team", "project", "issue", "pages", "app"];

test("各层只引用下层，core 只从 index.ts 引用", async () => {
  const wrong: string[] = [];
  for (const [file, targets] of await importsOf("src")) {
    const from = layer(file);
    for (const to of targets) {
      if (layer(to) === from) continue;
      const lower = LOWER[from];
      if (lower && !lower.includes(layer(to))) wrong.push(`${file} → ${to}`);
      if (layer(to) === "src/core" && to !== "src/core/index.ts") wrong.push(`${file} → ${to}`);
    }
  }
  assert.deepEqual(wrong, []);
});

test("网页的共用部分不引用具体对象，具体对象不引用页面", async () => {
  const level = (file: string) => WEB.indexOf(file.split("/")[2] ?? "");
  const wrong = [...(await importsOf("web/src"))].flatMap(([file, targets]) =>
    targets
      .filter((to) => to.startsWith("web/src/") && level(file) >= 0 && level(to) > level(file))
      .map((to) => `${file} → ${to}`),
  );
  assert.deepEqual(wrong, []);
});

test("模块之间没有循环引用", async () => {
  const graph = new Map([...(await importsOf("src")), ...(await importsOf("web/src"))]);
  const done = new Set<string>();
  const visit = (file: string, path: string[]) => {
    assert.ok(!path.includes(file), [...path.slice(path.indexOf(file)), file].join(" → "));
    if (done.has(file)) return;
    for (const to of graph.get(file) ?? []) visit(to, [...path, file]);
    done.add(file);
  };
  for (const file of graph.keys()) visit(file, []);
});
