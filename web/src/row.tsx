import type { ReactNode } from "react";
import { Link } from "wouter";
import type { Issue } from "../../src/contract/index.ts";
import { openAssigneeMenu, openPriorityMenu, openStatusMenu } from "./actions.tsx";
import { Avatar, LabelChip, PhaseIcon, PriorityIcon, Signals, Time, today } from "./bits.tsx";

export const issuePath = (issue: { identifier: string }) => `/issue/${issue.identifier}`;

export function Due({ issue }: { issue: Issue }) {
  if (!issue.dueDate) return null;
  const late = issue.dueDate < today() && issue.phase !== "done" && issue.phase !== "canceled";
  return (
    <span className={late ? "due late" : "due"}>
      <Time at={issue.dueDate} date />
    </span>
  );
}

/** 图标直接改对应属性，其余位置打开详情。 */
export function IssueRow({
  issue,
  active = false,
  onActive,
  trailing,
}: {
  issue: Issue;
  active?: boolean;
  onActive?: () => void;
  trailing?: ReactNode;
}) {
  return (
    <div
      className={active ? "row active" : "row"}
      data-issue={issue.identifier}
      onPointerMove={onActive}
    >
      <button
        type="button"
        className="bare"
        onClick={(event) => openPriorityMenu(issue, event.currentTarget)}
      >
        <PriorityIcon priority={issue.priority} />
      </button>
      <span className="identifier">{issue.identifier}</span>
      <button
        type="button"
        className="bare"
        onClick={(event) => void openStatusMenu(issue, event.currentTarget)}
      >
        <PhaseIcon phase={issue.phase} title={issue.status.name} />
      </button>
      <Link href={issuePath(issue)} className="row-title truncate">
        {issue.title}
      </Link>
      <Signals issue={issue} />
      <span className="grow" />
      <span className="row-labels">
        {issue.labels.map((label) => (
          <LabelChip key={label.id} label={label} />
        ))}
      </span>
      <Due issue={issue} />
      {trailing}
      <button
        type="button"
        className="bare"
        onClick={(event) => void openAssigneeMenu(issue, event.currentTarget)}
      >
        <Avatar member={issue.assignee} />
      </button>
      <span className="updated">
        <Time at={issue.updatedAt} />
      </span>
    </div>
  );
}
