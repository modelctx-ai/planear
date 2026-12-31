import assert from "node:assert/strict";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { createService } from "../src/core/index.ts";
import { type Db, openDatabase } from "../src/db/open.ts";
import { readLocalFile } from "../src/mcp/files.ts";
import { serveMcpStdio } from "../src/mcp/index.ts";
import { tools } from "../src/mcp/tools.ts";
import { createMember } from "../src/server/auth.ts";
import { createHttpServer } from "../src/server/http.ts";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

let db: Db;
let server: ReturnType<typeof createHttpServer>;
let base: string;
let human: string;
let agent: string;

before(async () => {
  db = await openDatabase(":memory:");
  human = (await createMember(db, { handle: "lead", kind: "human" })).token;
  agent = (await createMember(db, { handle: "codex", kind: "agent" })).token;
  server = createHttpServer({ db, service: createService({ db }) });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  server.close();
  server.closeAllConnections();
  await db.destroy();
});

const upload = (name: string, type: string, body: Uint8Array | string, headers = {}) =>
  fetch(`${base}/files?name=${encodeURIComponent(name)}`, {
    method: "POST",
    headers: { "content-type": type, cookie: `signal_token=${human}`, origin: base, ...headers },
    body: typeof body === "string" ? body : new Uint8Array(body),
  });
const open = (url: string, headers: Record<string, string> = { cookie: `signal_token=${human}` }) =>
  fetch(base + url, { headers });

test("网页上传后凭 Cookie 打开图片，未登录打不开", async () => {
  const response = await upload("截图.png", "image/png", PNG);
  assert.equal(response.status, 200);
  const { file } = (await response.json()) as { file: { url: string; name: string } };
  assert.equal(file.name, "截图.png");
  // <img> 发出的请求不带 Origin。
  const image = await open(file.url);
  assert.equal(image.status, 200);
  assert.equal(image.headers.get("content-type"), "image/png");
  assert.match(image.headers.get("content-disposition") ?? "", /^inline/);
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), PNG);
  assert.equal((await open(file.url, {})).status, 401);
  assert.equal((await open("/files/fil_missing")).status, 404);
});

test("网页类文件只能下载，且不能执行脚本", async () => {
  const response = await upload("x.html", "text/html; charset=utf-8", "<script>1</script>");
  const { file } = (await response.json()) as { file: { url: string } };
  const page = await open(file.url);
  assert.match(page.headers.get("content-disposition") ?? "", /^attachment/);
  assert.match(page.headers.get("content-security-policy") ?? "", /sandbox/);
  assert.equal(page.headers.get("x-content-type-options"), "nosniff");
});

test("拒绝跨站上传、空文件、缺会话的 Agent 和过大的文件", async () => {
  const foreign = await upload("a.png", "image/png", PNG, { origin: "https://evil.example" });
  assert.equal(foreign.status, 401);
  assert.equal((await upload("a.png", "image/png", "")).status, 400);
  const bearer = { authorization: `Bearer ${agent}`, cookie: "" };
  assert.equal((await upload("a.png", "image/png", PNG, bearer)).status, 400);
  const session = { ...bearer, "signal-session": "a" };
  assert.equal((await upload("a.png", "image/png", PNG, session)).status, 200);
  const large = await upload(
    "a.bin",
    "application/octet-stream",
    new Uint8Array(20 * 1024 * 1024 + 1),
  );
  assert.equal(large.status, 413);
});

test("只有上传者能删除", async () => {
  const service = createService({ db });
  const { id: codex } = await db
    .selectFrom("member")
    .select("id")
    .where("handle", "=", "codex")
    .executeTakeFirstOrThrow();
  const actor = { memberId: codex, session: { key: "a" } };
  const { file } = (await (await upload("a.png", "image/png", PNG)).json()) as {
    file: { id: string };
  };
  await assert.rejects(service.execute(actor, "file.delete", { file: file.id }), {
    code: "not_allowed",
  });
  const { data } = await service.execute(actor, "file.create", {
    name: "b.txt",
    type: "text/plain",
    data: Buffer.from("日志").toString("base64"),
  });
  await service.execute(actor, "file.delete", { file: data.file.id });
  await assert.rejects(service.query(actor, "file.get", { file: data.file.id }), {
    code: "not_found",
  });
});

test("本机路径：只读启动目录和临时目录内的非隐藏文件", async () => {
  const directory = await mkdtemp(join(tmpdir(), "signal-files-"));
  try {
    await writeFile(join(directory, "shot.png"), PNG);
    await writeFile(join(directory, ".env"), "SECRET=1");
    await symlink("/etc/hostname", join(directory, "link.txt"));
    await symlink(join(directory, ".env"), join(directory, "env.txt"));
    const read = await readLocalFile(join(directory, "shot.png"));
    assert.deepEqual([read.name, read.type], ["shot.png", "image/png"]);
    for (const path of [
      "shot.png",
      join(directory, ".env"),
      join(directory, "link.txt"),
      join(directory, "env.txt"),
      join(directory, "none.png"),
      "/etc/hostname",
    ]) {
      await assert.rejects(readLocalFile(path), { code: "invalid_input" }, path);
    }
  } finally {
    await rm(directory, { recursive: true });
  }
});

test("stdio 接入：给路径上传，读取时直接得到图片", async () => {
  const directory = await mkdtemp(join(tmpdir(), "signal-files-"));
  const { id: memberId } = await db
    .selectFrom("member")
    .select("id")
    .where("handle", "=", "codex")
    .executeTakeFirstOrThrow();
  const [near, far] = InMemoryTransport.createLinkedPair();
  const handle = serveMcpStdio({
    service: createService({ db }),
    caller: { memberId, session: { key: "a" }, kind: "agent" },
    localFiles: true,
    transport: far,
  });
  const client = new Client({ name: "test", version: "1" });
  try {
    await writeFile(join(directory, "shot.png"), PNG);
    await client.connect(near);
    const call = async (name: string, args: Record<string, unknown>) =>
      (await client.callTool({ name, arguments: args })) as CallToolResult;
    const created = await call("file_create", { path: join(directory, "shot.png") });
    const { file } = (created.structuredContent as { data: { file: { id: string } } }).data;
    const { content } = await call("file_get", { file: file.id });
    assert.deepEqual(content[1], {
      type: "image",
      data: PNG.toString("base64"),
      mimeType: "image/png",
    });
  } finally {
    await client.close();
    await handle.close();
    await rm(directory, { recursive: true });
  }
});

test("HTTP 接入的 MCP 不接受路径", async () => {
  const tool = tools.get("file_create");
  assert.ok(tool);
  await assert.rejects(
    tool.call(
      createService({ db }),
      { memberId: "x", session: { key: "a" } },
      { path: "/tmp/a.png" },
      { localFiles: false },
    ),
    { code: "invalid_input" },
  );
});
