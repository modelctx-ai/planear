import { Fragment, type ReactNode, useEffect, useState } from "react";
import type { HistoryEntry, IssueDetail } from "../../../src/contract/index.ts";
import { EventLine, LATEST, TIMELINE } from "../common/activity.tsx";
import { Thread, threadsOf } from "../common/comments.tsx";
import { useRead, write } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { issuePath } from "../lib/paths.ts";
import { ClaimCard, stretchesOf } from "./claim-card.tsx";
import { createIssue } from "./create.tsx";

/** 超过这么多条时折起中间的。 */
const FOLD_OVER = 20;
const HEAD = 3;
const TAIL = 12;
/** 同一人连续改属性，间隔不超过这么久的合为一行。 */
const TOGETHER = 5 * 60_000;

interface Entry {
  seq: number;
  /** 最近一次变化的位置，回复算在话题上。 */
  latest: number;
  node: ReactNode;
}

const isChange = ({ type }: HistoryEntry) => type === "issue.updated" || type === "issue.assigned";
function batchesOf(events: HistoryEntry[]): HistoryEntry[][] {
  const batches: HistoryEntry[][] = [];
  for (const event of events) {
    const last = batches.at(-1)?.at(-1);
    const joins =
      last &&
      isChange(last) &&
      isChange(event) &&
      last.by?.id === event.by?.id &&
      Date.parse(event.at) - Date.parse(last.at) <= TOGETHER;
    if (joins) batches.at(-1)?.push(event);
    else batches.push([event]);
  }
  return batches;
}

/** 从列表点开时已知道是哪一条，和详情一起读。 */
export function useTimeline(issue: string) {
  const { data: history } = useRead("event.list", {
    issue,
    before: LATEST,
    types: TIMELINE,
    limit: 200,
  });
  const { data: comments } = useRead("comment.list", { issue });
  return { history, comments };
}

/** 事件与评论按发生顺序合并。 */
export function Timeline({ issue }: { issue: IssueDetail }) {
  const { history, comments } = useTimeline(issue.id);
  const { data: members = [] } = useRead("member.list", {});
  const [open, setOpen] = useState(false);

  const events = (history?.events ?? []).toSorted((a, b) => a.seq - b.seq);
  // 评论把前后的改动隔开。
  const marks = (comments ?? []).map((comment) => comment.seq);
  const between = (from: number, to: number) => marks.some((seq) => seq > from && seq < to);
  const { stretches, others } = stretchesOf(events);
  const batches = batchesOf(others).flatMap((batch) => {
    const parts: HistoryEntry[][] = [];
    for (const event of batch) {
      const last = parts.at(-1)?.at(-1);
      if (last && !between(last.seq, event.seq)) parts.at(-1)?.push(event);
      else parts.push([event]);
    }
    return parts;
  });
  const entries: Entry[] = [
    ...stretches.map((stretch) => ({
      seq: stretch.start.seq,
      latest: Math.max(
        stretch.start.seq,
        stretch.end?.seq ?? 0,
        ...stretch.steps.map((s) => s.seq),
      ),
      node: <ClaimCard stretch={stretch} issue={issue} members={members} />,
    })),
    ...batches.map((batch) => {
      const last = batch.at(-1) as HistoryEntry;
      return {
        seq: last.seq,
        latest: last.seq,
        node: <EventLine event={last} earlier={batch.slice(0, -1)} members={members} />,
      };
    }),
    ...threadsOf(comments ?? []).map(({ root, replies }) => ({
      seq: root.seq,
      latest: Math.max(root.seq, ...replies.map((reply) => reply.seq)),
      node: (
        <Thread
          root={root}
          replies={replies}
          link={issuePath(issue)}
          moreOf={({ body }) => [
            {
              key: "issue",
              label: tr("用它新建任务…", "New issue from comment…"),
              run: () =>
                void createIssue({ project: issue.projectId, content: { description: body } }),
            },
            {
              key: "sub-issue",
              label: tr("用它新建子任务…", "New sub-issue from comment…"),
              run: () =>
                void createIssue({
                  project: issue.projectId,
                  parent: issue.id,
                  content: { description: body },
                }),
            },
          ]}
          reply={(body) => write("comment.create", { issue: issue.id, parent: root.id, body })}
        />
      ),
    })),
  ].toSorted((a, b) => a.seq - b.seq);

  const ready = history && comments;
  const seen = useLastSeen(issue.id, ready ? Math.max(0, ...entries.map((e) => e.latest)) : 0);
  const fresh = seen ? entries.findIndex((entry) => entry.latest > seen) : -1;
  // 新的内容不折起。
  const until = Math.min(entries.length - TAIL, fresh < 0 ? entries.length : fresh);
  const folded = !open && entries.length > FOLD_OVER && until > HEAD ? until - HEAD : 0;
  return (
    <ol className="activity">
      {entries.map((entry, index) => {
        if (folded && index === HEAD)
          return (
            <li key="fold">
              <button type="button" className="quiet" onClick={() => setOpen(true)}>
                {tr(`显示较早的 ${folded} 条`, `Show ${folded} earlier`)}
              </button>
            </li>
          );
        if (folded && index > HEAD && index < until) return null;
        return (
          <Fragment key={entry.seq}>
            {index === fresh && index > 0 && <li className="fresh">{tr("新", "New")}</li>}
            {entry.node}
          </Fragment>
        );
      })}
    </ol>
  );
}

const SEEN = "signal.seen";
/** 上次离开时看到哪里。只存在本浏览器，记最近 200 条任务。 */
function useLastSeen(id: string, latest: number): number {
  const read = (): Record<string, number> => JSON.parse(localStorage.getItem(SEEN) ?? "{}");
  const [last] = useState(() => read()[id] ?? 0);
  useEffect(() => {
    if (!latest) return;
    const { [id]: _, ...others } = read();
    const kept = Object.entries({ ...others, [id]: latest }).slice(-200);
    localStorage.setItem(SEEN, JSON.stringify(Object.fromEntries(kept)));
  }, [id, latest]);
  return last;
}
