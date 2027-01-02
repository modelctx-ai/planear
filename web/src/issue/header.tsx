import {
  ArchiveRestore,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Clipboard,
  Ellipsis,
  Link2,
  SendHorizontal,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useLocation } from "wouter";
import { navigate } from "wouter/use-browser-location";
import type { IssueDetail } from "../../../src/contract/index.ts";
import { Deleted } from "../common/deleted.tsx";
import { FavoriteButton } from "../common/favorites.tsx";
import { useRead } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { issueAt, issuePath } from "../lib/paths.ts";
import { prepare } from "../lib/prepare.ts";
import { goBack } from "../lib/returning.ts";
import { IconButton } from "../ui/controls.tsx";
import { useKeys } from "../ui/keys.ts";
import { showMenu } from "../ui/overlay.tsx";
import { Crumbs, PageHeader } from "../ui/page.tsx";
import { type ActionId, isGone } from "./actions.tsx";
import { copies } from "./copies.ts";
import { groupMenu, openIssueMenu, perform } from "./menu.tsx";
import { usePlace } from "./sequence.ts";
import { copyPrompt, startMenu } from "./start.tsx";

/** 位置、上下条、复制，以及随状态变化的一个主按钮。 */
export function IssueHeader({ issue }: { issue: IssueDetail }) {
  const { data: project } = useRead("project.get", { project: issue.projectId });
  return (
    <PageHeader
      title={
        <>
          <Crumbs>
            <Link href={`/project/${issue.projectKey}/issues`}>
              {project?.name ?? issue.projectKey}
            </Link>
            {issue.ancestors.map((a) => (
              <Link key={a.id} href={issuePath(a)} title={a.title}>
                {a.identifier}
              </Link>
            ))}
            <span>{issue.identifier}</span>
          </Crumbs>
          {!isGone(issue) && <FavoriteButton kind="issue" id={issue.id} />}
          {isGone(issue) && (
            <span className="muted">
              {issue.deletedAt ? <Deleted at={issue.deletedAt} /> : tr("已归档", "Archived")}
            </span>
          )}
          <IconButton
            label={tr("更多操作", "More actions")}
            onClick={(event) => openIssueMenu(issue, event.currentTarget)}
          >
            <Ellipsis />
          </IconButton>
        </>
      }
      actions={
        <>
          <Position issue={issue} />
          <span className="split-button">
            <button
              type="button"
              className="icon"
              aria-label={tr("复制链接", "Copy link")}
              title={tr("复制链接", "Copy link")}
              onClick={() => void copies.link(issue)}
            >
              <Link2 />
            </button>
            <button
              type="button"
              className="icon"
              aria-label={tr("复制其他内容", "Copy something else")}
              title={tr("复制其他内容", "Copy something else")}
              onClick={(event) =>
                void showMenu(
                  groupMenu(tr("复制", "Copy"), COPIES, [issue]),
                  event.currentTarget.parentElement,
                )
              }
            >
              <ChevronDown />
            </button>
          </span>
          <MainAction issue={issue} />
        </>
      }
    />
  );
}
const COPIES: ActionId[] = ["copy-id", "copy-branch", "copy-title", "copy-markdown"];

/** 从列表进入时，显示在其中的第几条。 */
function Position({ issue: { id, projectKey } }: { issue: IssueDetail }) {
  const [path] = useLocation();
  const found = usePlace(id);
  // 收件箱里也显示详情，那里的上下条是消息。
  const place = issueAt(path) ? found : null;
  const go = (issue: { identifier: string } | undefined) => () => {
    // 替换而不是新增，返回时直接回到列表。
    if (issue) navigate(issuePath(issue), { replace: true });
  };
  const next = place?.next && issuePath(place.next);
  useEffect(() => {
    if (next) prepare(next);
  }, [next]);
  useKeys(
    place
      ? {
          j: go(place.next),
          k: go(place.previous),
          Escape: () => goBack(`/project/${projectKey}/issues`),
        }
      : {},
  );
  if (!place || place.total < 2) return null;
  return (
    <span className="position">
      {place.number} / {place.total}
      <button
        type="button"
        className="icon"
        aria-label={tr("上一条", "Previous issue")}
        title={tr("上一条 K", "Previous issue K")}
        disabled={!place.previous}
        onClick={go(place.previous)}
      >
        <ChevronUp />
      </button>
      <button
        type="button"
        className="icon"
        aria-label={tr("下一条", "Next issue")}
        title={tr("下一条 J", "Next issue J")}
        disabled={!place.next}
        onClick={go(place.next)}
      >
        <ChevronDown />
      </button>
    </span>
  );
}

/** 现在最该做的一件事，其余在「更多操作」里。 */
function MainAction({ issue }: { issue: IssueDetail }) {
  const { data: me } = useRead("member.me", {});
  if (isGone(issue)) {
    return (
      <button type="button" className="primary" onClick={() => void perform("restore", [issue])}>
        <ArchiveRestore /> {tr("恢复", "Restore")}
      </button>
    );
  }
  if (issue.phase === "backlog") {
    return (
      <button type="button" className="primary" onClick={() => void perform("to-todo", [issue])}>
        <ArrowRight /> {tr("移到待办", "Move to Todo")}
      </button>
    );
  }
  if (issue.phase === "todo") return <PromptButton issue={issue} />;
  if (issue.phase === "in_progress" && issue.claim?.session.member.id === me?.id) {
    return (
      <button type="button" className="primary" onClick={() => void perform("deliver", [issue])}>
        <SendHorizontal /> {tr("交付", "Deliver")}
      </button>
    );
  }
  return null;
}

function PromptButton({ issue }: { issue: IssueDetail }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  const done = () => setCopied(true);
  return (
    <span className="split-button">
      <button
        type="button"
        className="primary"
        onClick={(event) => copyPrompt(issue, event.currentTarget, done)}
      >
        {copied ? <Check /> : <Clipboard />}
        {copied ? tr("已复制", "Copied") : tr("复制开工指令", "Copy prompt")}
      </button>
      <button
        type="button"
        className="primary icon"
        aria-label={tr("选择开工指令的形式", "Choose a prompt format")}
        title={tr("选择开工指令的形式", "Choose a prompt format")}
        onClick={(event) =>
          void showMenu(startMenu(issue, done), event.currentTarget.parentElement)
        }
      >
        <ChevronDown />
      </button>
    </span>
  );
}
