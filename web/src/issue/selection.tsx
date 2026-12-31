import { Check, CircleDashed, CircleUser, Ellipsis, Tag, X } from "lucide-react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import type { Issue } from "../../../src/contract/index.ts";
import { plural, tr } from "../lib/i18n.ts";
import { IconButton } from "../ui/controls.tsx";
import { PriorityIcon } from "../ui/icons.tsx";
import { openIssueMenu } from "./menu.tsx";
import { openAssigneeMenu, openIssueLabelMenu, openPriorityMenu } from "./property-menus.tsx";
import { openStatusMenu } from "./status.tsx";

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
  const actions: [string, ReactNode, (issues: Issue[], anchor: Element) => unknown][] = [
    [tr("状态", "Status"), <CircleDashed key="status" />, openStatusMenu],
    [tr("经办人", "Assignee"), <CircleUser key="assignee" />, openAssigneeMenu],
    [tr("优先级", "Priority"), <PriorityIcon key="priority" priority="high" />, openPriorityMenu],
    [tr("标签", "Labels"), <Tag key="labels" />, openIssueLabelMenu],
  ];
  return createPortal(
    <div className="selection" role="toolbar" aria-label={tr("批量操作", "Bulk actions")}>
      <span className="selection-count">
        {tr(`已选 ${issues.length} 条`, `${plural(issues.length, "issue")} selected`)}
      </span>
      {actions.map(([label, icon, open]) => (
        <button
          key={label}
          type="button"
          className="quiet"
          aria-label={label}
          onClick={(event) => void open(issues, event.currentTarget)}
        >
          {icon} <span>{label}</span>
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
