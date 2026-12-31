import { tr } from "../lib/i18n.ts";
import { attempt, toast } from "./overlay.tsx";

/** 一次可撤销的改动。versions 为各对象改动前后的版本。 */
interface Change {
  versions: Map<string, { before: number; after: number }>;
  /** 撤回改动，返回各对象的新版本。 */
  revert: () => Promise<{ id: string; version: number }[]>;
}
const LIMIT = 30;
/** 本页面做过的操作，最近的在后。一次操作可含多项改动。 */
let done: Change[][] = [];
let batch: Change[] | null = null;

/** 记下一项改动，返回只撤销这次操作的函数。 */
export function remember(change: Change): () => void {
  const group = batch ?? [];
  group.push(change);
  if (!batch) done = [...done.slice(1 - LIMIT), group];
  return () => void undo(group);
}

/** 其中的改动算一次操作，一起撤销。 */
export async function together<T>(run: () => Promise<T>): Promise<T> {
  if (batch) return run();
  const group: Change[] = [];
  batch = group;
  try {
    return await run();
  } finally {
    batch = null;
    if (group.length) done = [...done.slice(1 - LIMIT), group];
  }
}

async function undo(group: Change[]) {
  if (!done.includes(group)) return;
  done = done.filter((other) => other !== group);
  await attempt(async () => {
    for (let change = group.pop(); change; change = group.pop()) {
      const { versions } = change;
      // 撤回后内容与改动前相同，更早的改动据此改认新的版本。
      for (const { id, version } of await change.revert())
        for (const earlier of [...group, ...done.flat()]) {
          const own = earlier.versions.get(id);
          if (own && own.after === versions.get(id)?.before) own.after = version;
        }
    }
    toast(tr("已撤销", "Undone"));
  });
}

/** 撤销最近一次操作。 */
export function undoLast() {
  const last = done.at(-1);
  if (last) void undo(last);
  else toast(tr("没有可撤销的操作", "Nothing to undo"));
}
