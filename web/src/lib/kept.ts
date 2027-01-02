import { version } from "virtual:documents";
import { createAsyncStoragePersister } from "@tanstack/query-async-storage-persister";
import type { PersistQueryClientProviderProps } from "@tanstack/react-query-persist-client";
import { del, get, set } from "idb-keyval";
import { locale } from "./i18n.ts";

/**
 * 读过的内容存在本浏览器的 IndexedDB，刷新或重新打开时先显示，同时重读。
 * 存不了时（如无痕窗口）和没有存过一样，不影响使用。
 */
const WAIT = 500;
type Persister = PersistQueryClientProviderProps["persistOptions"]["persister"];
const identity = (value: unknown) => value as never;
export const kept: Persister = createAsyncStoragePersister({
  key: "signal",
  throttleTime: 2000,
  // IndexedDB 能直接存对象。
  serialize: identity,
  deserialize: identity,
  storage: {
    // 数据库被占用时可能一直没有回应。
    getItem: (key) =>
      Promise.race([
        get(key).catch(() => undefined),
        new Promise<undefined>((resolve) => setTimeout(resolve, WAIT)),
      ]),
    setItem: (key, value) => set(key, value).catch(() => {}),
    removeItem: (key) => del(key).catch(() => {}),
  },
});

/** 接口或语言变了，存下的不再能用。 */
export const KEPT_VERSION = `${version} ${locale}`;
export const KEPT_FOR = 7 * 24 * 60 * 60_000;
/** 搜索词太多，成员的邀请与凭据不留在浏览器里。 */
export const SKIPPED = new Set(["search", "invite.list", "credential.list"]);
