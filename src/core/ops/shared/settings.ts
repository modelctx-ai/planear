import {
  type Changes,
  type EventPayloads,
  type SettingsObject,
  SignalError,
  type View,
} from "../../../contract/index.ts";
import { tr } from "../../../contract/locale.ts";
import type { Tx } from "../../tx.ts";

/** 记录一次配置改动。编辑没有改变任何字段时不记。 */
export async function emitSettings(
  tx: Tx,
  object: SettingsObject,
  { id, name }: { id: string; name: string },
  action: EventPayloads["settings.updated"]["action"],
  changes: Changes = {},
  projectId: string | null = null,
) {
  if (action === "edited" && !Object.keys(changes).length) return;
  await tx.emit("settings.updated", { projectId }, { object, id, name, action, changes });
}

/** Agent 若能改，就能放宽对自己和其他 Agent 的要求。 */
export const requireGuide = (tx: Tx) =>
  tx.requireHuman(
    tr("只有人能修改给 Agent 的说明", "Only a human can change the guidance for agents"),
  );

/** 名称已被占用。 */
export const duplicate = (what: string, name: string, facts: { refs?: string[] } = {}) =>
  new SignalError(
    "invalid_input",
    tr(`${what}「${name}」已存在`, `${what} “${name}” already exists`),
    facts,
  );

/** 两份字段的差异。 */
export function diff<T extends object>(before: T, after: NoInfer<T>): Changes {
  const changes: Changes = {};
  for (const field of Object.keys(before) as (keyof T & string)[]) {
    if (JSON.stringify(before[field]) !== JSON.stringify(after[field])) {
      changes[field] = [before[field], after[field]];
    }
  }
  return changes;
}

type ViewFields = { name: string; visibility: View["visibility"]; [field: string]: unknown };
/** 视图的改动。他人看不到的内容不能从记录中泄露，因此只记共享视图，改变可见性时只记这一项。 */
export async function emitView(
  tx: Tx,
  object: "view" | "project_view",
  id: string,
  before: ViewFields | null,
  after: ViewFields | null,
) {
  const shared = [before, after].map((view) => view?.visibility === "shared");
  if (!shared.includes(true)) return;
  const name = (shared[1] ? after : before)?.name ?? "";
  if (!before || !after) {
    return emitSettings(tx, object, { id, name }, after ? "created" : "deleted");
  }
  const changes = diff(before, after);
  const visible = shared[0] && shared[1] ? changes : { visibility: changes.visibility ?? [] };
  await emitSettings(tx, object, { id, name }, "edited", visible as Changes);
}
