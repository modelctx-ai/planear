import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { SignalService } from "../src/contract/index.ts";
import { createMember, createService } from "../src/core/index.ts";
import { type Db, openDatabase } from "../src/db/open.ts";
import { createFiles, type FileStore, localStore, withFiles } from "../src/files/index.ts";
import { s3Store } from "../src/files/s3.ts";

/**
 * S3 部分默认对着下面的替身运行。设置 TEST_S3_ENDPOINT、TEST_S3_BUCKET、TEST_S3_KEY、TEST_S3_SECRET
 * 后改用真实服务，桶须为空。
 */
const fakeObjects = new Map<string, Buffer>();
const fake = createServer(async (req, res) => {
  const key = req.url?.split("?", 1)[0] ?? "";
  const fail = (status: number, code: string) =>
    res.writeHead(status).end(`<Error><Code>${code}</Code><Message>${code}</Message></Error>`);
  if (!req.headers.authorization?.includes("Credential=key/")) return fail(403, "AccessDenied");
  if (req.method === "PUT") {
    fakeObjects.set(key, Buffer.concat(await req.toArray()));
    return res.end();
  }
  if (req.method === "DELETE") {
    fakeObjects.delete(key);
    return res.writeHead(204).end();
  }
  const body = fakeObjects.get(key);
  return body ? res.end(body) : fail(404, "NoSuchKey");
});

let directory: string;
let s3: FileStore;
let endpoint: string;
const real = process.env.TEST_S3_ENDPOINT;
const bucket = process.env.TEST_S3_BUCKET ?? "signal";
const cleanup: (() => Promise<unknown>)[] = [];

before(async () => {
  directory = await mkdtemp(join(tmpdir(), "signal-storage-"));
  await new Promise<void>((resolve) => fake.listen(0, "127.0.0.1", resolve));
  endpoint = real ?? `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
  s3 = s3Store({
    bucket,
    endpoint,
    credentials: {
      accessKeyId: process.env.TEST_S3_KEY ?? "key",
      secretAccessKey: process.env.TEST_S3_SECRET ?? "secret",
    },
  });
});
after(async () => {
  fake.close();
  fake.closeAllConnections();
  for (const task of cleanup) await task();
  await rm(directory, { recursive: true });
});

/** 一个新库，附件由指定的存储保管。 */
async function open(name: string) {
  const path = join(directory, `${name}.db`);
  const db = await openDatabase(path);
  cleanup.push(() => db.destroy());
  await createMember(db, { handle: "lead", kind: "human" });
  const { id: memberId } = await db.selectFrom("member").select("id").executeTakeFirstOrThrow();
  const actor = { memberId, session: { key: "web" } };
  const core = createService({ db });
  const upload = async (service: SignalService, data: Buffer) =>
    (
      await service.execute(actor, "file.create", {
        name: "a.bin",
        type: "application/octet-stream",
        data: data.toString("base64"),
      })
    ).data.file.id;
  const load = async (service: SignalService, file: string) =>
    Buffer.from((await service.query(actor, "file.get", { file })).data.data ?? "", "base64");
  const remove = (service: SignalService, file: string) =>
    service.execute(actor, "file.delete", { file });
  return { db, path, core, actor, upload, load, remove, local: localStore(`${path}-files`) };
}

const row = (db: Db, id: string) =>
  db.selectFrom("file").selectAll().where("id", "=", id).executeTakeFirst();

/** 把指定动作换成自己的实现，用来制造故障和并发。 */
const altered = (store: FileStore, changes: Partial<FileStore>): FileStore => ({
  ...store,
  ...changes,
});

test("上传后内容在目录中，数据库不留副本；删除后两边都没有", async () => {
  const { db, path, core, actor, upload, load, remove, local } = await open("local");
  const service = withFiles(createFiles(db, local), core);
  const content = randomBytes(1000);
  const id = await upload(service, content);
  const stored = await row(db, id);
  assert.deepEqual([stored?.store, stored?.data.length, stored?.size], ["local", 0, 1000]);
  assert.deepEqual(await readdir(`${path}-files`), [`${id}.1`]);
  assert.deepEqual(await load(service, id), content);
  const { file, data } = (await service.query(actor, "file.get", { file: id, content: false }))
    .data;
  assert.deepEqual([file.name, data], ["a.bin", null]);
  await remove(service, id);
  assert.deepEqual(await readdir(`${path}-files`), []);
  assert.equal(await row(db, id), undefined);
  await assert.rejects(load(service, id), { code: "not_found" });
});

test("旧附件：中断不丢内容，重跑后全部搬完并让数据库变小", async () => {
  const { db, path, core, upload, load, local } = await open("legacy");
  // 搬走后空闲须超过一半才整理，附件要比空库大得多。
  const contents = Array.from({ length: 3 }, () => randomBytes(600_000));
  const ids: string[] = [];
  for (const content of contents) ids.push(await upload(core, content));
  await db.executeQuery({ sql: "pragma wal_checkpoint(truncate)", parameters: [] } as never);
  const before = (await stat(path)).size;

  // 第二个文件写坏：读回比对不一致，不得清除数据库中的内容。
  const broken = altered(local, {
    put: (key, data) => local.put(key, key.startsWith(ids[1] as string) ? data.subarray(1) : data),
  });
  const first = await createFiles(db, broken).sweep();
  assert.deepEqual([first.done, first.failed], [2, 1]);
  assert.match(first.error ?? "", /读回不一致/);
  assert.equal((await row(db, ids[1] as string))?.data.length, 600_000);

  const files = createFiles(db, local);
  assert.deepEqual(await files.sweep(), { done: 1, failed: 0 });
  assert.deepEqual(await files.sweep(), { done: 0, failed: 0 });
  const service = withFiles(files, core);
  for (const [i, id] of ids.entries()) assert.deepEqual(await load(service, id), contents[i]);
  assert.equal((await readdir(`${path}-files`)).length, 3);
  assert.ok((await stat(path)).size < before / 2);
});

test("换到 S3 再换回本地：文件跟着走，原处不留副本", async () => {
  const { db, path, core, upload, load, remove, local } = await open("switch");
  const content = randomBytes(200_000);
  const id = await upload(withFiles(createFiles(db, local), core), content);

  const remote = createFiles(db, s3, [local]);
  assert.deepEqual(await load(withFiles(remote, core), id), content);
  assert.deepEqual(await remote.sweep(), { done: 1, failed: 0 });
  assert.equal((await row(db, id))?.store, "s3");
  assert.deepEqual(await readdir(`${path}-files`), []);
  assert.deepEqual(await load(withFiles(remote, core), id), content);
  const second = await upload(withFiles(remote, core), content);
  await remove(withFiles(remote, core), second);
  await assert.rejects(s3.get(`${second}.1`), /NoSuchKey/);

  // 没有配置 S3 的进程读不到，但不破坏记录。
  await assert.rejects(load(withFiles(createFiles(db, local), core), id), /没有配置/);
  const back = createFiles(db, local, [s3]);
  assert.deepEqual(await back.sweep(), { done: 1, failed: 0 });
  assert.deepEqual(await load(withFiles(back, core), id), content);
  await assert.rejects(s3.get(`${id}.2`), /NoSuchKey/);
});

test("S3 不可用时上传仍成功，恢复后补上；错误中没有密钥", async () => {
  const { db, core, upload, load, remove } = await open("outage");
  const denied = s3Store({
    bucket,
    endpoint,
    credentials: { accessKeyId: "wrong", secretAccessKey: "top-secret-value" },
  });
  const files = createFiles(db, denied);
  const service = withFiles(files, core);
  const content = randomBytes(100);
  const id = await upload(service, content);
  assert.deepEqual(await load(service, id), content);
  const { failed, error } = await files.sweep();
  assert.equal(failed, 1);
  assert.match(error ?? "", /^S3 PutObject 失败/);
  assert.doesNotMatch(error ?? "", /top-secret-value/);

  assert.deepEqual(await createFiles(db, s3).sweep(), { done: 1, failed: 0 });
  assert.equal((await row(db, id))?.store, "s3");
  // 清除失败时对外已经删除，之后补上。
  await remove(service, id);
  await assert.rejects(load(service, id), { code: "not_found" });
  assert.ok((await row(db, id))?.deleted_at);
  assert.deepEqual(await createFiles(db, s3).sweep(), { done: 1, failed: 0 });
  await assert.rejects(s3.get(`${id}.1`), /NoSuchKey/);
  assert.equal(await row(db, id), undefined);
});

test("搬运途中删除不留内容，途中读取不受影响，两个进程同时搬不丢文件", async () => {
  const { db, path, core, upload, load, remove, local } = await open("race");
  const content = randomBytes(100);

  const doomed = await upload(core, content);
  const deleting = altered(local, {
    async put(key, data) {
      await local.put(key, data);
      await remove(core, doomed);
    },
  });
  await createFiles(db, deleting).settle(doomed);
  assert.deepEqual(await readdir(`${path}-files`), []);

  const id = await upload(core, content);
  const files = createFiles(db, local);
  await Promise.all([files.settle(id), createFiles(db, local).settle(id)]);
  assert.deepEqual(await readdir(`${path}-files`), [`${id}.1`]);
  assert.deepEqual(await load(withFiles(files, core), id), content);

  // 读取者查到旧位置后，文件被搬走。
  let moved = false;
  const moving = altered(local, {
    async get(key) {
      if (!moved) {
        moved = true;
        await createFiles(db, s3, [local]).settle(id);
      }
      return local.get(key);
    },
  });
  assert.deepEqual(await load(withFiles(createFiles(db, s3, [moving]), core), id), content);
  assert.ok(moved);
  await remove(withFiles(createFiles(db, s3), core), id);
});

test("本地对象名可以重复写入，删除不存在的对象不报错", async () => {
  const store = localStore(join(directory, randomUUID(), "nested"));
  await store.put("x.1", Buffer.from("旧"));
  await store.put("x.1", Buffer.from("新"));
  assert.equal((await store.get("x.1")).toString(), "新");
  await store.remove("x.1");
  await store.remove("x.1");
  await assert.rejects(store.get("x.1"));
});
