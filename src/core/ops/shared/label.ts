import { SignalError } from "../../../contract/index.ts";
import { tr } from "../../../contract/locale.ts";
import { loadLabels } from "../../read/label.ts";
import type { Tx } from "../../tx.ts";

/** 增减后应有的标签 ID，已排序。单选组内新标签替换旧标签。 */
export async function nextLabels(
  tx: Tx,
  before: string[],
  add: string[],
  remove: string[],
): Promise<string[]> {
  const adding = await loadLabels(tx.db, [...new Set(add)]);
  for (const id of [...add, ...remove]) {
    const known = add.includes(id) ? adding : await loadLabels(tx.db, [id]);
    if (!known.some((l) => l.id === id)) {
      throw new SignalError("not_found", tr("标签不存在", "Label not found"), { ref: id });
    }
  }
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
