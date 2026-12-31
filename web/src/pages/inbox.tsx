import { CheckCheck } from "lucide-react";
import { useState } from "react";
import type { InboxReason, InboxTopic } from "../../../src/contract/index.ts";
import { useRead, write } from "../api.ts";
import { Avatar, PhaseIcon, sessionName, Time } from "../bits.tsx";
import { tr } from "../i18n.ts";
import { attempt, Empty, Failed, IconButton, PageHeader, useKeys } from "../ui.tsx";
import { Thread } from "./discussions.tsx";
import { DocumentPage } from "./documents.tsx";
import { IssuePage } from "./issue.tsx";

const REASONS: Record<InboxReason, string> = {
  mention: tr("提到了你", "mentioned you"),
  reply: tr("回复了你", "replied to you"),
  question: tr("向你提问", "asked you"),
  follow: tr("有更新", "posted an update"),
  assignment: tr("交给你", "assigned you"),
  update: tr("发布了项目动态", "posted a project update"),
};
const keyOf = (topic: InboxTopic) =>
  (topic.issue ?? topic.discussion ?? topic.document ?? topic.projectUpdate)?.id;

/** 打开即标已读。 */
export function InboxPage() {
  const { data, error } = useRead("inbox.list", { unreadOnly: false, limit: 100 });
  const [chosen, setChosen] = useState<string>();
  const topics = data?.topics ?? [];
  const selected = topics.find((t) => keyOf(t) === chosen);
  const open = (topic: InboxTopic | undefined) => {
    if (!topic) return;
    setChosen(keyOf(topic));
    const items = topic.items.filter((i) => !i.read).map((i) => i.id);
    if (items.length) void attempt(() => write("inbox.mark_read", { items }));
  };
  const step = (by: number) => {
    const index = topics.findIndex((t) => keyOf(t) === chosen);
    open(topics[index < 0 ? 0 : Math.max(0, Math.min(topics.length - 1, index + by))]);
  };
  useKeys({
    j: () => step(1),
    k: () => step(-1),
    ArrowDown: () => step(1),
    ArrowUp: () => step(-1),
    Escape: () => setChosen(undefined),
  });
  return (
    <div className={selected ? "split chosen inbox" : "split inbox"}>
      <div className="split-list">
        <PageHeader
          title={<h1>{tr("收件箱", "Inbox")}</h1>}
          actions={
            <IconButton
              label={tr("全部标为已读", "Mark all as read")}
              onClick={() => void attempt(() => write("inbox.mark_read", {}))}
            >
              <CheckCheck />
            </IconButton>
          }
        />
        <Failed error={error} />
        {data && topics.length === 0 && <Empty>{tr("没有消息", "No notifications")}</Empty>}
        {topics.map((topic) => {
          const [latest] = topic.items;
          return (
            <button
              key={keyOf(topic)}
              type="button"
              className={topic.unread ? "topic unread" : "topic"}
              aria-current={topic === selected ? "true" : undefined}
              onClick={() => open(topic)}
            >
              <Avatar member={latest?.by?.member ?? null} />
              <span className="grow">
                <span className="topic-title">
                  <span className="truncate grow">
                    {topic.issue
                      ? `${topic.issue.identifier} ${topic.issue.title}`
                      : (topic.discussion ?? topic.document)?.title}
                  </span>
                  {topic.issue && <PhaseIcon phase={topic.issue.phase} />}
                </span>
                {latest && (
                  <span className="topic-title muted">
                    <span className="truncate grow">
                      {latest.by && sessionName(latest.by)} {REASONS[latest.reason]}
                      {tr("：", ": ")}
                      {latest.excerpt}
                    </span>
                    <Time at={latest.at} />
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>
      {selected && (
        <div className="split-detail">
          {selected.issue && <IssuePage key={selected.issue.id} id={selected.issue.id} />}
          {selected.discussion && <Thread id={selected.discussion.id} />}
          {selected.document && (
            <DocumentPage key={selected.document.id} id={selected.document.id} />
          )}
        </div>
      )}
    </div>
  );
}
