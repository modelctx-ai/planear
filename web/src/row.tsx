import { Milestone, RefreshCw } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { Link } from "wouter";
import type { DisplayProperty, Issue } from "../../src/contract/index.ts";
import {
  openAssigneeMenu,
  openCycleMenu,
  openMilestoneMenu,
  openPriorityMenu,
  openStatusMenu,
} from "./actions.tsx";
import {
  Avatar,
  LabelChip,
  PhaseIcon,
  PriorityIcon,
  Ring,
  Signals,
  sessionName,
  Time,
  today,
} from "./bits.tsx";
import { DISPLAY, propertiesOf } from "./display.tsx";
import { tr } from "./i18n.ts";
import { cycleName, PRIORITIES } from "./names.ts";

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

/** 一个显示属性。可改的点击即改。named 时在图标旁写出名称。 */
export function Property({
  name,
  issue,
  named = false,
}: {
  name: DisplayProperty;
  issue: Issue;
  named?: boolean;
}): ReactNode {
  switch (name) {
    case "identifier":
      return <span className="identifier">{issue.identifier}</span>;
    case "status":
      return (
        <button
          type="button"
          className="bare"
          onClick={(event) => void openStatusMenu(issue, event.currentTarget)}
        >
          <PhaseIcon phase={issue.phase} title={issue.status.name} /> {named && issue.status.name}
        </button>
      );
    case "priority":
      return (
        <button
          type="button"
          className="bare"
          onClick={(event) => openPriorityMenu(issue, event.currentTarget)}
        >
          <PriorityIcon priority={issue.priority} />
          {named && issue.priority !== "none" && PRIORITIES[issue.priority]}
        </button>
      );
    case "assignee":
      return (
        <button
          type="button"
          className="bare"
          onClick={(event) => void openAssigneeMenu(issue, event.currentTarget)}
        >
          <Avatar member={issue.assignee} /> {named && issue.assignee?.name}
        </button>
      );
    case "project":
      return (
        <Link href={`/project/${issue.projectKey}`} className="project-key">
          {issue.projectKey}
        </Link>
      );
    case "labels":
      return issue.labels.length ? (
        <span className="row-labels">
          {issue.labels.map((label) => (
            <LabelChip key={label.id} label={label} />
          ))}
        </span>
      ) : null;
    case "subIssues": {
      const { done, total } = issue.subIssues;
      if (!total) return null;
      return (
        <span
          className="chip sub-issues"
          title={tr(`子任务完成 ${done}/${total}`, `${done} of ${total} sub-issues done`)}
        >
          <Ring done={done} total={total} />
          {done}/{total}
        </span>
      );
    }
    case "milestone":
      return (
        issue.milestone && (
          <button
            type="button"
            className="chip"
            onClick={(event) => void openMilestoneMenu(issue, event.currentTarget)}
          >
            <Milestone /> {issue.milestone.name}
          </button>
        )
      );
    case "cycle":
      return (
        issue.cycle && (
          <button
            type="button"
            className="chip"
            onClick={(event) => void openCycleMenu(issue, event.currentTarget)}
          >
            <RefreshCw /> {cycleName(issue.cycle)}
          </button>
        )
      );
    case "dueDate":
      return <Due issue={issue} />;
    case "creator":
      return (
        <>
          <Avatar member={issue.creator} /> {named && issue.creator.name}
        </>
      );
    case "claimant":
      return (
        issue.claim && <span className="muted truncate">{sessionName(issue.claim.session)}</span>
      );
    case "created":
      return (
        <span className="updated">
          <Time at={issue.createdAt} />
        </span>
      );
    case "updated":
      return (
        <span className="updated">
          <Time at={issue.updatedAt} />
        </span>
      );
  }
}

const LEADING = ["priority", "identifier", "status"] as const;
const TRAILING = ["labels", "project", "milestone", "cycle", "dueDate", "claimant"] as const;
const LAST = ["creator", "assignee", "created", "updated"] as const;
const DEFAULT = propertiesOf(DISPLAY);

/** 图标直接改对应属性，其余位置打开详情。 */
export function IssueRow({
  issue,
  active = false,
  onActive,
  trailing,
  shown = DEFAULT,
  depth = 0,
  context = false,
}: {
  issue: Issue;
  active?: boolean;
  onActive?: () => void;
  trailing?: ReactNode;
  shown?: ReadonlySet<string>;
  depth?: number;
  /** 只为说明子任务的归属而显示。 */
  context?: boolean;
}) {
  const properties = (names: readonly DisplayProperty[]) =>
    names
      .filter((name) => shown.has(name))
      .map((name) => <Property key={name} name={name} issue={issue} />);
  return (
    <div
      className={`row${active ? " active" : ""}${context ? " context" : ""}`}
      style={depth ? ({ "--depth": depth } as CSSProperties) : undefined}
      data-issue={context ? undefined : issue.identifier}
      onPointerMove={onActive}
    >
      {properties(LEADING)}
      <Link href={issuePath(issue)} className="row-title truncate">
        {issue.title}
      </Link>
      <Signals issue={issue} />
      {properties(["subIssues"])}
      <span className="grow" />
      {properties(TRAILING)}
      {trailing}
      {properties(LAST)}
    </div>
  );
}
