import { X } from "lucide-react";
import { createPortal } from "react-dom";
import { Link } from "wouter";
import { useRead } from "./api.ts";
import { Markdown, PhaseIcon, Signals, sessionName, Time } from "./bits.tsx";
import { tr } from "./i18n.ts";
import { issuePath, Property } from "./row.tsx";
import { IconButton } from "./ui.tsx";

/** 不离开列表查看任务，随列表中的当前行变化。 */
export function Peek({ id, close }: { id: string; close: () => void }) {
  const { data: issue } = useRead("issue.get", { issue: id });
  return createPortal(
    <aside className="peek" aria-label={tr("预览", "Preview")}>
      {issue && (
        <>
          <header>
            <span className="identifier">{issue.identifier}</span>
            <span className="grow" />
            <IconButton label={tr("关闭预览", "Close preview")} onClick={close}>
              <X />
            </IconButton>
          </header>
          <h2>
            <Link href={issuePath(issue)}>{issue.title}</Link>
          </h2>
          <div className="peek-properties">
            <Property name="status" issue={issue} named />
            <Property name="priority" issue={issue} named />
            <Property name="assignee" issue={issue} named />
            <Property name="labels" issue={issue} />
            <Property name="milestone" issue={issue} />
            <Property name="cycle" issue={issue} />
            <Property name="dueDate" issue={issue} />
            <Signals issue={issue} />
          </div>
          {issue.claim && (
            <p>
              <b>{sessionName(issue.claim.session)}</b>{" "}
              {issue.progress && (
                <>
                  {issue.progress.text} <Time at={issue.progress.at} />
                </>
              )}
            </p>
          )}
          {issue.description && <Markdown text={issue.description} />}
          {issue.acceptance && (
            <>
              <h3>{tr("验收标准", "Acceptance criteria")}</h3>
              <Markdown text={issue.acceptance} />
            </>
          )}
          {issue.children.length > 0 && <h3>{tr("子任务", "Sub-issues")}</h3>}
          {issue.children.map((child) => (
            <Link key={child.id} href={issuePath(child)} className="ref">
              <PhaseIcon phase={child.phase} />
              <span className="identifier">{child.identifier}</span>
              <span className="truncate">{child.title}</span>
            </Link>
          ))}
        </>
      )}
    </aside>,
    document.body,
  );
}
