import { Milestone, RefreshCw, Triangle } from "lucide-react";
import type { CSSProperties, HTMLAttributes, MouseEvent, ReactNode } from "react";
import { Link } from "wouter";
import { navigate } from "wouter/use-browser-location";
import type { Claim, DisplayProperty, Issue } from "../../../src/contract/index.ts";
import { useRead } from "../lib/api.ts";
import { between, daysUntil } from "../lib/date.ts";
import { tr } from "../lib/i18n.ts";
import { cycleName, PRIORITIES } from "../lib/names.ts";
import { issuePath } from "../lib/paths.ts";
import { isEnded } from "../lib/phase.ts";
import { Avatar, Dot, LabelChip, labelColor, Ring, sessionName, Time } from "../ui/bits.tsx";
import { PhaseIcon, PriorityIcon } from "../ui/icons.tsx";
import { ObjectIcon } from "../ui/object-icon.tsx";
import { pointOf, showMenu } from "../ui/overlay.tsx";
import { Pick } from "../ui/selection.tsx";
import { DISPLAY, propertiesOf } from "./display.tsx";
import { estimateMenu, useEstimated } from "./estimate.tsx";
import { openIssueMenu } from "./menu.tsx";
import {
  assigneeMenu,
  cycleMenu,
  dueMenu,
  labelsMenu,
  milestoneMenu,
  priorityMenu,
} from "./property-menus.tsx";
import { Signals } from "./signals.tsx";
import { statusMenu } from "./status.tsx";

function Due({ issue }: { issue: Issue }) {
  if (!issue.dueDate) return null;
  const days = daysUntil(issue.dueDate);
  const urgency = isEnded(issue.phase) || days > 7 ? "" : days > 0 ? " soon" : " late";
  return (
    <button
      type="button"
      className={`bare due${urgency}`}
      onClick={(event) => void showMenu(dueMenu(issue), event.currentTarget)}
    >
      <Time at={issue.dueDate} date />
    </button>
  );
}

function Points({ issue }: { issue: Issue }) {
  const estimated = useEstimated().has(issue.projectId);
  if (!estimated || issue.estimate === null) return null;
  return (
    <button
      type="button"
      className="chip"
      title={tr("预估", "Estimate")}
      onClick={(event) => void showMenu(estimateMenu(issue), event.currentTarget)}
    >
      <Triangle /> {issue.estimate}
    </button>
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
          onClick={(event) => void showMenu(statusMenu(issue), event.currentTarget)}
        >
          <PhaseIcon phase={issue.phase} title={issue.status.name} /> {named && issue.status.name}
        </button>
      );
    case "priority":
      return (
        <button
          type="button"
          className="bare"
          onClick={(event) => void showMenu(priorityMenu(issue), event.currentTarget)}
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
          onClick={(event) => void showMenu(assigneeMenu(issue), event.currentTarget)}
        >
          <Avatar member={issue.assignee} {...(issue.claim && { working: holding(issue.claim) })} />{" "}
          {named && issue.assignee?.name}
        </button>
      );
    case "project":
      return (
        <Link href={`/project/${issue.projectKey}`} className="chip project">
          <ProjectName issue={issue} />
        </Link>
      );
    case "estimate":
      return <Points issue={issue} />;
    case "labels":
      return issue.labels.length ? (
        <button
          type="button"
          className="bare row-labels"
          onClick={(event) => void showMenu(labelsMenu(issue), event.currentTarget)}
        >
          {issue.labels.map((label) => (
            <LabelChip key={label.id} label={label} />
          ))}
          {issue.labels.length > 1 && (
            <span className="chip merged" title={issue.labels.map(({ name }) => name).join("\n")}>
              {issue.labels.slice(0, 3).map((label) => (
                <Dot key={label.id} color={labelColor(label)} />
              ))}
              {tr(`${issue.labels.length} 个标签`, `${issue.labels.length} labels`)}
            </span>
          )}
        </button>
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
            data-property="milestone"
            onClick={(event) => void showMenu(milestoneMenu(issue), event.currentTarget)}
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
            data-property="cycle"
            onClick={(event) => void showMenu(cycleMenu(issue), event.currentTarget)}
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
const TRAILING = [
  "labels",
  "estimate",
  "project",
  "milestone",
  "cycle",
  "dueDate",
  "claimant",
] as const;
const holding = ({ session, startedAt, progress }: Claim) =>
  [`${sessionName(session)} · ${between(startedAt)}`, progress?.text].filter(Boolean).join("\n");

const LAST = ["creator", "assignee", "created", "updated"] as const;
const DEFAULT = propertiesOf(DISPLAY);

/** 多选与右键菜单。onMenu 决定对哪些任务操作。 */
export interface Picking {
  picked: boolean;
  /** 触屏上已有选中的，点一下即选中或取消，不打开。 */
  tapping: boolean;
  onPick: (range: boolean) => void;
  onMenu: (anchor: ReturnType<typeof pointOf>) => void;
}
/** 右键打开菜单，链接和文字上也一样。按住 ⇧ 仍可用浏览器自己的。 */
export const onContextMenu = (open: (anchor: ReturnType<typeof pointOf>) => void) => ({
  onContextMenu: (event: MouseEvent) => {
    if (event.shiftKey) return;
    event.preventDefault();
    open(pointOf(event));
  },
});
/** 行与卡片共用：右键打开菜单，⇧ 点击选到这一条，点空白处打开详情。 */
export const pointerOf = (issue: Issue, picking: Picking) => ({
  ...onContextMenu(picking.onMenu),
  onClickCapture: (event: MouseEvent) => {
    if (!event.shiftKey && !picking.tapping) return;
    event.preventDefault();
    event.stopPropagation();
    picking.onPick(event.shiftKey);
  },
  onClick: (event: MouseEvent) => {
    const target = event.target as Element;
    if (event.defaultPrevented || target.closest("a, button, input")) return;
    navigate(issuePath(issue));
  },
});

/** 图标直接改对应属性，其余位置打开详情。 */
export function IssueRow({
  issue,
  active = false,
  onActive,
  trailing,
  shown = DEFAULT,
  rails = [],
  context = false,
  picking,
  drag,
}: {
  issue: Issue;
  active?: boolean;
  onActive?: () => void;
  trailing?: ReactNode;
  shown?: ReadonlySet<string>;
  /** 从最外层起，每一级在本行之后是否还有同级。 */
  rails?: boolean[];
  /** 只为说明子任务的归属而显示。 */
  context?: boolean;
  picking?: Picking;
  drag?: HTMLAttributes<HTMLDivElement>;
}) {
  const properties = (names: readonly DisplayProperty[]) =>
    names
      .filter((name) => shown.has(name))
      .map((name) => <Property key={name} name={name} issue={issue} />);
  const pointer = picking
    ? pointerOf(issue, picking)
    : onContextMenu((anchor) => openIssueMenu(issue, anchor));
  const names = ["row"];
  if (active) names.push("active");
  if (context) names.push("context");
  if (picking) names.push("pickable");
  if (picking?.picked) names.push("picked");
  return (
    <div
      className={names.join(" ")}
      style={rails.length ? ({ "--depth": rails.length } as CSSProperties) : undefined}
      data-issue={context ? undefined : issue.identifier}
      onPointerMove={onActive}
      {...pointer}
      {...drag}
    >
      {rails.map((more, level) => {
        const own = level === rails.length - 1;
        if (!own && !more) return null;
        return (
          <span
            key={level}
            className={`branch${own ? " own" : ""}${more ? " going" : ""}`}
            style={{ "--level": level } as CSSProperties}
          />
        );
      })}
      {picking && <Pick name={issue.identifier} picked={picking.picked} onPick={picking.onPick} />}
      {properties(LEADING)}
      <Link href={issuePath(issue)} className="row-title truncate" draggable={false}>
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

function ProjectName({ issue }: { issue: Issue }) {
  const { data: projects } = useRead("project.list", {});
  const project = projects?.find((p) => p.id === issue.projectId);
  return (
    <>
      <ObjectIcon kind="project" of={project} /> {project?.name ?? issue.projectKey}
    </>
  );
}

export const classOf = (
  name: string,
  issue: Issue,
  activeId: string | undefined,
  { picked }: Picking,
) => [name, issue.id === activeId && "active", picked && "picked"].filter(Boolean).join(" ");
