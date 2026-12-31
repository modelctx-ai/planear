import { X } from "lucide-react";
import { createPortal } from "react-dom";
import { Link } from "wouter";
import { Markdown } from "../common/markdown.tsx";
import { useRead } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { issuePath } from "../lib/paths.ts";
import { sessionName, Time } from "../ui/bits.tsx";
import { IconButton } from "../ui/controls.tsx";
import { PhaseIcon } from "../ui/icons.tsx";
import { Property } from "./row.tsx";
import { Signals } from "./signals.tsx";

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
              {issue.progress && <Time at={issue.progress.at} />}
            </p>
          )}
          {issue.claim && issue.progress && <Markdown text={issue.progress.text} />}
          {issue.description && (
            <Markdown
              text={issue.description}
              checks={{ target: issue.id, field: "description" }}
            />
          )}
          {issue.acceptance && (
            <>
              <h3>{tr("验收标准", "Acceptance criteria")}</h3>
              <Markdown
                text={issue.acceptance}
                checks={{ target: issue.id, field: "acceptance" }}
              />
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
