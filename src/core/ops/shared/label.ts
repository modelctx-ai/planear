import { type LabelRef, SignalError } from "../../../contract/index.ts";
import { tr } from "../../../contract/locale.ts";
import { loadLabels } from "../../read/label.ts";
import type { Tx } from "../../tx.ts";

/** 把标签的 ID 或「组/名称」写法换成 ID，ID 优先。没有重名时可只写名称。 */
export async function labelIds(tx: Tx, refs: string[]): Promise<string[]> {
  if (!refs.length) return [];
  const labels = await loadLabels(tx.db);
  const written = (label: LabelRef) =>
    label.group ? `${label.group.name}/${label.name}` : label.name;
  return refs.map((ref) => {
    const exact = labels.find((l) => l.id === ref) ?? labels.find((l) => written(l) === ref);
    if (exact) return exact.id;
    const named = labels.filter((l) => l.name === ref);
    if (named.length === 1 && named[0]) return named[0].id;
    const hint = named.length
      ? tr(
          `。有多个同名标签：${named.map(written).join("、")}`,
          `. Several labels have this name: ${named.map(written).join(", ")}`,
        )
      : "";
    const message = tr(`标签不存在：${ref}${hint}`, `Label not found: ${ref}${hint}`);
    throw new SignalError("not_found", message, { ref });
  });
}

/** 增减后应有的标签 ID，增减的标签可用 ID 或名称指明，已排序。单选组内新标签替换旧标签。 */
export async function nextLabels(
  tx: Tx,
  before: string[],
  addRefs: string[],
  removeRefs: string[],
): Promise<string[]> {
  const add = await labelIds(tx, addRefs);
  const remove = await labelIds(tx, removeRefs);
  const adding = await loadLabels(tx.db, [...new Set(add)]);
  const conflict = add.find((id) => remove.includes(id));
  if (conflict)
    throw new SignalError(
      "invalid_input",
      tr("同一标签不能既添加又移除", "A label cannot be both added and removed"),
      { refs: [conflict] },
    );
  const kept = await loadLabels(
    tx.db,
    before.filter((id) => !remove.includes(id)),
  );
  const next = new Map(kept.map((l) => [l.id, l]));
  const chosen = new Map<string, string>();
  for (const label of adding) {
    if (label.disabled && !before.includes(label.id)) {
      throw new SignalError(
        "invalid_input",
        tr(`标签「${label.name}」已停用`, `Label “${label.name}” is disabled`),
        { refs: [label.id] },
      );
    }
    if (label.group?.exclusive) {
      const other = chosen.get(label.group.id);
      if (other) {
        throw new SignalError(
          "invalid_input",
          tr(
            `「${label.group.name}」只能选一个标签`,
            `Only one label from “${label.group.name}” can be applied`,
          ),
          {
            refs: [other, label.id],
          },
        );
      }
      chosen.set(label.group.id, label.id);
      for (const l of next.values()) if (l.group?.id === label.group.id) next.delete(l.id);
    }
    next.set(label.id, label);
  }
  return [...next.keys()].toSorted();
}

/** 整体替换后的标签。 */
export async function replacedLabels(tx: Tx, current: string[], refs: string[]): Promise<string[]> {
  const ids = await labelIds(tx, refs);
  const removed = current.filter((id) => !ids.includes(id));
  return nextLabels(tx, current, ids, removed);
}
