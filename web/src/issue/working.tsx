import { Hourglass, Undo2 } from "lucide-react";
import { Link } from "wouter";
import type { Claim, Issue } from "../../../src/contract/index.ts";
import { useRead } from "../lib/api.ts";
import { between } from "../lib/date.ts";
import { tr } from "../lib/i18n.ts";
import { issuePath } from "../lib/paths.ts";
import { sessionLabel } from "../ui/bits.tsx";
import { IconButton } from "../ui/controls.tsx";
import { PhaseIcon } from "../ui/icons.tsx";
import { endClaim } from "./status.tsx";

export type Held = Issue & { claim: Claim };

/** 正被会话持有的任务。停滞的在前，其余先开始的在前。 */
export function useHeld(): Held[] | undefined {
  const { data } = useRead("issue.list", {
    filter: { field: "phase", op: "in", values: ["in_progress"] },
    limit: 200,
  });
  return data?.items
    .filter((issue): issue is Held => issue.claim !== null)
    .toSorted(
      (a, b) =>
        Number(b.stalled) - Number(a.stalled) || a.claim.startedAt.localeCompare(b.claim.startedAt),
    );
}

/** 一个会话正在做的任务：会话名、任务、最近一句进展、多久。 */
export function HeldRow({ issue }: { issue: Held }) {
  const { session, startedAt, progress } = issue.claim;
  const quiet = between(progress?.at ?? startedAt);
  return (
    <div className="row held-row" data-issue={issue.identifier}>
      <span className="identifier truncate">{sessionLabel(session)}</span>
      <PhaseIcon phase={issue.phase} />
      <Link href={issuePath(issue)} className="row-title truncate">
        <span className="identifier">{issue.identifier}</span> {issue.title}
      </Link>
      <span className="muted truncate said">{progress?.text}</span>
      {issue.stalled && (
        <span className="signal" title={tr(`${quiet}没有动静`, `Quiet for ${quiet}`)}>
          <Hourglass /> {quiet}
        </span>
      )}
      <IconButton label={tr("收回领取", "Revoke claim")} onClick={() => void endClaim(issue)}>
        <Undo2 />
      </IconButton>
      <span className="when">{between(startedAt)}</span>
    </div>
  );
}
