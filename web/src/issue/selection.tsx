import { Check, Ellipsis, X } from "lucide-react";
import { createPortal } from "react-dom";
import type { Issue } from "../../../src/contract/index.ts";
import { plural, tr } from "../lib/i18n.ts";
import { IconButton } from "../ui/controls.tsx";
import { actionOf } from "./actions.tsx";
import { openIssueMenu, perform } from "./menu.tsx";

/** 行首的复选框，悬停或已选时出现。按住 ⇧ 选到这一行。 */
export const Pick = ({
  issue,
  picked,
  onPick,
}: {
  issue: Issue;
  picked: boolean;
  onPick: (range: boolean) => void;
}) => (
  // biome-ignore lint/a11y/useSemanticElements: 外观随主题，点击时不移走焦点
  <button
    type="button"
    role="checkbox"
    className="pick"
    aria-checked={picked}
    aria-label={tr(`选择 ${issue.identifier}`, `Select ${issue.identifier}`)}
    tabIndex={-1}
    onMouseDown={(event) => event.preventDefault()}
    onClick={(event) => {
      event.stopPropagation();
      onPick(event.shiftKey);
    }}
  >
    <Check />
  </button>
);

/** 选中任务后浮在底部的操作条。 */
export function SelectionBar({ issues, clear }: { issues: Issue[]; clear: () => void }) {
  if (!issues.length) return null;
  const actions = (["status", "priority", "assignee", "labels"] as const).map(
    (id) => [id, actionOf(id)] as const,
  );
  return createPortal(
    <div className="selection" role="toolbar" aria-label={tr("批量操作", "Bulk actions")}>
      <span className="selection-count">
        {tr(`已选 ${issues.length} 条`, `${plural(issues.length, "issue")} selected`)}
      </span>
      {actions.map(([id, { name, icon }]) => (
        <button
          key={id}
          type="button"
          className="quiet"
          aria-label={name}
          onClick={(event) => void perform(id, issues, event.currentTarget)}
        >
          {typeof icon === "function" ? icon(issues) : icon} <span>{name}</span>
        </button>
      ))}
      <IconButton
        label={tr("更多操作", "More actions")}
        onClick={(event) => openIssueMenu(issues, event.currentTarget)}
      >
        <Ellipsis />
      </IconButton>
      <IconButton label={tr("取消选择", "Clear selection")} onClick={clear}>
        <X />
      </IconButton>
    </div>,
    document.body,
  );
}
