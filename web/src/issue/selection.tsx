import type { Issue } from "../../../src/contract/index.ts";
import { plural, tr } from "../lib/i18n.ts";
import { MOST, SelectionBar } from "../ui/selection.tsx";
import { actionOf } from "./actions.tsx";
import { openIssueMenu, perform } from "./menu.tsx";

/** 选中任务后的操作条。 */
export function IssueSelection({ issues, clear }: { issues: Issue[]; clear: () => void }) {
  if (!issues.length) return null;
  return (
    <SelectionBar
      count={
        issues.length === MOST
          ? tr(`已选前 ${MOST} 条`, `First ${MOST} issues selected`)
          : tr(`已选 ${issues.length} 条`, `${plural(issues.length, "issue")} selected`)
      }
      actions={(["status", "priority", "assignee", "labels"] as const).map((id) => {
        const { name, icon } = actionOf(id);
        return {
          key: id,
          name,
          icon: typeof icon === "function" ? icon(issues) : icon,
          run: (anchor) => perform(id, issues, anchor),
        };
      })}
      more={(anchor) => openIssueMenu(issues, anchor)}
      clear={clear}
    />
  );
}
