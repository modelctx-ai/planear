import { Ban, CircleHelp, Hourglass, MessageSquareWarning } from "lucide-react";
import { Link } from "wouter";
import { navigate } from "wouter/use-browser-location";
import type { Blocker, Issue } from "../../../src/contract/index.ts";
import { list, tr } from "../lib/i18n.ts";
import { UNMET } from "../lib/names.ts";
import { issuePath } from "../lib/paths.ts";
import { Avatar, sessionName } from "../ui/bits.tsx";
import { PhaseIcon } from "../ui/icons.tsx";
import { openMenu } from "../ui/overlay.tsx";

/** 需要注意的事实，没有则不占位置。 */
export function Signals({ issue }: { issue: Issue }) {
  const from = issue.awaitingAnswerFrom;
  const waiting = from.length
    ? tr(
        `等待 ${list(from.map((m) => m.name))} 答复`,
        `Waiting for an answer from ${list(from.map((m) => m.name))}`,
      )
    : tr("等待答复", "Awaiting answer");
  return (
    <>
      {issue.openQuestions > 0 && (
        <span className="signal" role="img" aria-label={waiting} title={waiting}>
          <CircleHelp />
          {from.map((member) => (
            <Avatar key={member.id} member={member} />
          ))}
        </span>
      )}
      {issue.reports !== null && issue.reports > 1 && <Reports count={issue.reports} />}
      {issue.blockedBy.length > 0 && <BlockedBy blockers={issue.blockedBy} />}
      {issue.stalled && (
        <span
          className="signal"
          role="img"
          aria-label={tr("停滞", "Stalled")}
          title={tr("停滞", "Stalled")}
        >
          <Hourglass />
        </span>
      )}
    </>
  );
}

function Reports({ count }: { count: number }) {
  const name = tr(`${count} 个会话反馈过`, `Reported by ${count} sessions`);
  return (
    <span className="signal plain" role="img" aria-label={name} title={name}>
      <MessageSquareWarning /> {count}
    </span>
  );
}

/** 卡住它的任务和在做的人。不止一条时点开列出。 */
function BlockedBy({ blockers }: { blockers: Blocker[] }) {
  const [first] = blockers;
  if (!first) return null;
  const who = ({ session, assignee }: Blocker) => session?.member ?? assignee;
  const content = (
    <>
      <Ban /> {first.identifier} {blockers.length > 1 && `+${blockers.length - 1}`}
      <Avatar member={who(first)} />
    </>
  );
  const props = {
    className: "signal urgent",
    "aria-label": tr(
      `被 ${list(blockers.map((b) => b.identifier))} 阻塞`,
      `Blocked by ${list(blockers.map((b) => b.identifier))}`,
    ),
    title: blockers
      .map((b) => {
        const by = b.session ? sessionName(b.session) : b.assignee?.name;
        return [`${b.identifier} ${b.title}`, UNMET[b.reason], by].filter(Boolean).join(" · ");
      })
      .join("\n"),
  };
  if (blockers.length === 1) {
    return (
      <Link href={issuePath(first)} draggable={false} {...props}>
        {content}
      </Link>
    );
  }
  const open = (anchor: Element) =>
    openMenu({
      anchor,
      placeholder: tr("被阻塞", "Blocked"),
      items: blockers.map((b) => ({
        key: b.id,
        label: `${b.identifier} ${b.title}`,
        icon: <PhaseIcon phase={b.phase} />,
        end: <Avatar member={who(b)} />,
        run: () => navigate(issuePath(b)),
      })),
    });
  return (
    <button type="button" onClick={(event) => open(event.currentTarget)} {...props}>
      {content}
    </button>
  );
}
