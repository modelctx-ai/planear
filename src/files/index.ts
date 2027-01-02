import { randomUUID } from "node:crypto";
import { type ReadResult, SignalError, type SignalService } from "../contract/index.ts";
import { tr } from "../contract/locale.ts";
import { compact, type Db } from "../db/open.ts";
import type { FileStore } from "./store.ts";

export { localStore } from "./local.ts";
export type { FileStore } from "./store.ts";

const RETRY_MS = 10 * 60 * 1000;
const EMPTY = Buffer.alloc(0);

export interface Files {
  read(id: string): Promise<Buffer>;
  /** 让一个文件的内容与数据库一致：搬到当前存储，或在删除后清除。可重复执行。 */
  settle(id: string, signal?: AbortSignal): Promise<void>;
  /** 处理所有尚未到位的文件。返回处理成功和失败的数量，全部到位时不访问存储。 */
  sweep(signal?: AbortSignal): Promise<{ done: number; failed: number; error?: string }>;
}

/** target 是新文件的去处；others 是旧文件可能还在的地方。 */
export function createFiles(db: Db, target: FileStore, others: FileStore[] = []): Files {
  const objectName = (id: string, placement: number) => `${id}.${placement}`;

  function storeNamed(name: FileStore["name"]): FileStore {
    const store = [target, ...others].find((s) => s.name === name);
    if (!store) throw new Error(`附件在 ${name} 中，但没有配置它`);
    return store;
  }

  const find = (id: string) =>
    db
      .selectFrom("file")
      .select(["id", "size", "store", "placement", "deleted_at"])
      .where("id", "=", id)
      .executeTakeFirst();

  async function contentInDatabase(id: string) {
    const row = await db
      .selectFrom("file")
      .select("data")
      .where("id", "=", id)
      .where("store", "is", null)
      .executeTakeFirst();
    return row && Buffer.from(row.data);
  }

  async function read(id: string): Promise<Buffer> {
    for (let previous = -1; ; ) {
      const row = await find(id);
      if (!row || row.deleted_at)
        throw new SignalError("not_found", tr(`文件不存在：${id}`, `File not found: ${id}`), {
          ref: id,
        });
      try {
        const data = row.store
          ? await storeNamed(row.store).get(objectName(id, row.placement))
          : await contentInDatabase(id);
        if (data?.length === row.size) return data;
        throw new Error(`附件内容不完整：${id}`);
      } catch (error) {
        // 读取期间可能刚好被搬走，位置变了就再读一次。
        if (row.placement === previous) throw error;
        previous = row.placement;
      }
    }
  }

  async function settle(id: string, signal?: AbortSignal) {
    const row = await find(id);
    if (!row) return;
    const { store, placement } = row;
    if (row.deleted_at) {
      if (store) await storeNamed(store).remove(objectName(id, placement), signal);
      await db
        .deleteFrom("file")
        .where("id", "=", id)
        .where("deleted_at", "is not", null)
        .execute();
      return;
    }
    if (store === target.name) return;

    const data = store
      ? await storeNamed(store).get(objectName(id, placement), signal)
      : await contentInDatabase(id);
    // 刚被别的进程搬走。
    if (!data) return;
    if (data.length !== row.size) throw new Error(`附件内容不完整，没有搬动：${id}`);
    const next = objectName(id, placement + 1);
    await target.put(next, data, signal);
    if (!data.equals(await target.get(next, signal))) {
      throw new Error(`附件写入 ${target.location} 后读回不一致：${id}`);
    }
    const { numUpdatedRows } = await db
      .updateTable("file")
      .set({ store: target.name, placement: placement + 1, data: EMPTY })
      .where("id", "=", id)
      .where("placement", "=", placement)
      .where("deleted_at", "is", null)
      .executeTakeFirst();
    if (numUpdatedRows > 0n) {
      if (store) await storeNamed(store).remove(objectName(id, placement), signal);
      return;
    }
    // 期间被删除或被别的进程搬走。除非正好搬到同一处，否则刚写的对象没有人用。
    const now = await find(id);
    const shared =
      now && !now.deleted_at && now.store === target.name && now.placement === placement + 1;
    if (!shared) await target.remove(next, signal);
  }

  async function sweep(signal?: AbortSignal) {
    const pending = await db
      .selectFrom("file")
      .select("id")
      .where((eb) =>
        eb.or([
          eb("deleted_at", "is not", null),
          eb("store", "is", null),
          eb("store", "!=", target.name),
        ]),
      )
      .orderBy("created_at")
      .execute();
    const result: Awaited<ReturnType<Files["sweep"]>> = { done: 0, failed: 0 };
    if (!pending.length) return result;
    try {
      await probe(target, signal);
    } catch (error) {
      // 当前存储不可用时不必逐个尝试。
      return { done: 0, failed: pending.length, error: messageOf(error) };
    }
    for (const { id } of pending) {
      if (signal?.aborted) break;
      try {
        await settle(id, signal);
        result.done += 1;
      } catch (error) {
        result.failed += 1;
        result.error ??= messageOf(error);
      }
    }
    if (result.done && !signal?.aborted) await compact(db);
    return result;
  }

  return { read, settle, sweep };
}

/** 确认能写、能读、能删。 */
export async function probe(store: FileStore, signal?: AbortSignal) {
  const key = `probe-${randomUUID()}`;
  await store.put(key, Buffer.from(key), signal);
  if ((await store.get(key, signal)).toString() !== key) {
    throw new Error(`${store.location} 读回的内容不一致`);
  }
  await store.remove(key, signal);
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * 给业务服务加上附件存储，其余原样转交。
 * 存储在事务提交后才访问，失败只记日志：内容或删除记录仍在数据库中，由 keepFilesSettled 重试。
 */
export function withFiles(files: Files, service: SignalService): SignalService {
  const settle = (id: string) => files.settle(id).catch((error) => console.error(messageOf(error)));
  return {
    async execute(actor, name, input, options) {
      const result = await service.execute(actor, name, input, options);
      if (name === "file.create") {
        await settle((result.data as { file: { id: string } }).file.id);
      } else if (name === "file.delete") {
        await settle((result.data as { id: string }).id);
      }
      return result;
    },
    async query(actor, name, input) {
      const result = await service.query(actor, name, input);
      if (name !== "file.get" || (input as { content?: boolean }).content === false) return result;
      const { data } = result as ReadResult<{ file: { id: string }; data: string | null }>;
      data.data ??= (await files.read(data.file.id)).toString("base64");
      return result;
    },
  };
}

/** 立即处理一遍未到位的文件，之后定时重试。返回的函数停止处理并等待手头的一个结束。 */
export function keepFilesSettled(files: Files, location: string): () => Promise<void> {
  const stopped = new AbortController();
  let running = Promise.resolve();
  let reported: string | undefined;
  const run = async () => {
    const { done, failed, error } = await files.sweep(stopped.signal);
    if (stopped.signal.aborted) return;
    if (done) {
      console.log(
        tr(
          `已处理 ${done} 个附件，当前存储为 ${location}`,
          `Settled ${done} attachments, stored in ${location}`,
        ),
      );
    }
    // 同样的失败只报一次。
    const problem = failed ? `${failed} ${error}` : undefined;
    if (problem && problem !== reported) {
      console.error(
        tr(
          `${failed} 个附件没有处理完，会定时重试：${error}`,
          `${failed} attachments are not settled and will be retried: ${error}`,
        ),
      );
    }
    reported = problem;
  };
  const start = () => {
    running = running.then(run).catch((error) => {
      if (!stopped.signal.aborted) console.error(messageOf(error));
    });
  };
  start();
  const timer = setInterval(start, RETRY_MS);
  return async () => {
    clearInterval(timer);
    stopped.abort();
    await running;
  };
}
