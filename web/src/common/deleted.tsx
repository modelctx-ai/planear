import { purgeAfter } from "../../../src/contract/cleanup.ts";
import { useRead } from "../lib/api.ts";
import { shortDate } from "../lib/date.ts";
import { tr } from "../lib/i18n.ts";

/** 已删除的标记。开启自动清理时写明哪天之后找不回来，过了那天仍在的是还有人引用。 */
export function Deleted({ at }: { at: string }) {
  const { data: workspace } = useRead("workspace.get", {});
  const after = purgeAfter(at, workspace?.cleanupSince ?? null);
  if (!after || after.getTime() < Date.now()) return tr("已删除", "Deleted");
  const day = shortDate(after);
  return tr(`已删除，${day}后彻底清除`, `Deleted, removed for good after ${day}`);
}
