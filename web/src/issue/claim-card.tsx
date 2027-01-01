import {
  ArrowUp,
  ChevronRight,
  Circle,
  CircleHelp,
  Dot,
  Hand,
  Hourglass,
  Undo2,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import type {
  ClaimEndReason,
  HistoryEntry,
  IssueDetail,
  Member,
} from "../../../src/contract/index.ts";
import { describe, nameIn } from "../common/activity.tsx";
import { Markdown } from "../common/markdown.tsx";
import { useRead } from "../lib/api.ts";
import { between } from "../lib/date.ts";
import { plural, tr } from "../lib/i18n.ts";
import { Avatar, sessionName, Time } from "../ui/bits.tsx";
import { PhaseIcon } from "../ui/icons.tsx";

type Started = Extract<HistoryEntry, { type: "claim.created" }>;
type Ended = Extract<HistoryEntry, { type: "claim.ended" }>;
/** 一次领取：同一会话从领取到结束做的事。 */
export interface Stretch {
  start: Started;
  end: Ended | undefined;
  steps: HistoryEntry[];
}

/** 把各次领取期间该会话的事件收在一起，其余原样留下。 */
export function stretchesOf(events: HistoryEntry[]) {
  const stretches: Stretch[] = [];
  const others: HistoryEntry[] = [];
  let current: Stretch | undefined;
  for (const event of events) {
    if (event.type === "claim.created") {
      current = { start: event, end: undefined, steps: [] };
      stretches.push(current);
    } else if (event.type === "claim.ended" && current && !current.end) {
      current.end = event;
    } else if (
      current &&
      event.by?.id === current.start.by?.id &&
      // 交付时领取随即结束，两个事件的先后不定。
      (!current.end || event.commitId === current.end.commitId)
    ) {
      current.steps.push(event);
    } else others.push(event);
  }
  return { stretches, others };
}

const RESULTS: Record<ClaimEndReason, [string, ReactNode]> = {
  delivered: [tr("已交付", "Delivered"), <PhaseIcon key="delivered" phase="in_review" />],
  released: [tr("已释放", "Released"), <Undo2 key="released" />],
  revoked: [tr("已收回", "Revoked"), <Undo2 key="revoked" />],
  taken_over: [tr("被接管", "Taken over"), <Hand key="taken" />],
  reassigned: [tr("已改派", "Reassigned"), <Undo2 key="reassigned" />],
  canceled: [tr("任务已取消", "Issue canceled"), <PhaseIcon key="canceled" phase="canceled" />],
};
function stateOf(stretch: Stretch, issue: IssueDetail): [string, ReactNode] {
  if (stretch.end) return RESULTS[stretch.end.payload.reason];
  if (issue.openQuestions) return [tr("等待答复", "Awaiting answer"), <CircleHelp key="asks" />];
  if (issue.stalled) return [tr("停滞", "Stalled"), <Hourglass key="stalled" />];
  return [tr("进行中", "In progress"), <PhaseIcon key="going" phase="in_progress" />];
}

const iconOf = ({ type }: HistoryEntry) => {
  if (type === "progress.reported") return <Circle className="filled" />;
  if (type.startsWith("question.")) return <CircleHelp />;
  if (type.startsWith("delivery.")) return <ArrowUp />;
  return <Dot />;
};

/** 进行中的先展开最近几步。 */
const RECENT = 3;

export function ClaimCard({
  stretch,
  issue,
  members,
}: {
  stretch: Stretch;
  issue: IssueDetail;
  members: Member[];
}) {
  const [open, setOpen] = useState(false);
  const { start, end, steps } = stretch;
  const { data: me } = useRead("member.me", {});
  const by = start.by;
  if (!by) return null;
  const [state, icon] = stateOf(stretch, issue);
  const warned = !end && (issue.openQuestions > 0 || issue.stalled);
  const lines = steps.flatMap((step) => {
    const text = describe(step, nameIn(members));
    return text ? [{ step, text }] : [];
  });
  const progress = steps.findLast((step) => step.type === "progress.reported");
  const shown = open ? lines : end ? [] : lines.slice(-RECENT);
  const note = end?.payload.note ?? start.payload.blockedReason;
  return (
    <li className="comment claim-card" data-own={by.member.id === me?.id || undefined}>
      <header>
        <Avatar member={by.member} />
        <b className="truncate">{sessionName(by)}</b>
        <span className={warned ? "claim-state warned" : "claim-state"}>
          {icon} {state}
        </span>
        <span className="grow" />
        <span className="when">
          {between(start.at, end?.at)} · <Time at={start.at} />
        </span>
      </header>
      {end && progress && <Markdown text={progress.payload.text} />}
      {note && <Markdown text={note} />}
      {lines.length > (end ? 0 : RECENT) && (
        <button
          type="button"
          className="bare steps"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <ChevronRight className="chevron" />
          {tr(`${lines.length} 步`, plural(lines.length, "step"))}
        </button>
      )}
      {shown.length > 0 && (
        <ol>
          {shown.map(({ step, text }) => (
            <li key={step.id} data-type={step.type}>
              {iconOf(step)}
              <span>{text}</span>
              <Time at={step.at} />
            </li>
          ))}
        </ol>
      )}
    </li>
  );
}
