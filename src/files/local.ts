import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { FileStore } from "./store.ts";

/** 存在本地目录中。目录在首次写入时创建。 */
export function localStore(directory: string): FileStore {
  return {
    name: "local",
    location: directory,
    async put(key, data) {
      const created = await mkdir(directory, { recursive: true });
      if (created) await sync(dirname(created));
      const temporary = join(directory, `${key}.${randomUUID()}.tmp`);
      try {
        const file = await open(temporary, "wx");
        try {
          await file.writeFile(data);
          await file.sync();
        } finally {
          await file.close();
        }
        await rename(temporary, join(directory, key));
      } catch (error) {
        await rm(temporary, { force: true });
        throw error;
      }
      await sync(directory);
    },
    get: (key) => readFile(join(directory, key)),
    remove: (key) => rm(join(directory, key), { force: true }),
  };
}

/** 让目录中的改名在断电后仍然有效。Windows 不能打开目录，也不需要这一步。 */
async function sync(directory: string) {
  if (process.platform === "win32") return;
  const handle = await open(directory, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}
