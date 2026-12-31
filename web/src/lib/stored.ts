import { useSyncExternalStore } from "react";

/** 只存在本浏览器的界面偏好。 */
const PREFIX = "signal.";
const listeners = new Set<() => void>();
addEventListener("storage", () => notify());
const notify = () => {
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** 值为 null 时删去，读到的也是 null。key 为 null 时不读写。 */
export function useStored<T>(key: string | null): [T | null, (value: T | null) => void] {
  const raw = useSyncExternalStore(subscribe, () => key && localStorage.getItem(PREFIX + key));
  const set = (value: T | null) => {
    if (!key) return;
    if (value === null) localStorage.removeItem(PREFIX + key);
    else localStorage.setItem(PREFIX + key, JSON.stringify(value));
    notify();
  };
  return [parse(raw), set];
}

/** 内容相同时返回同一个对象，可作依赖项。 */
const parsed = new Map<string, unknown>();
function parse<T>(raw: string | null): T | null {
  if (!raw) return null;
  if (!parsed.has(raw)) {
    try {
      parsed.set(raw, JSON.parse(raw));
    } catch {
      parsed.set(raw, null);
    }
  }
  return parsed.get(raw) as T | null;
}
